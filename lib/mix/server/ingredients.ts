import sharp from 'sharp'
import { nanoid } from 'nanoid'
import { fetchOwnImage, storeImage } from '@/lib/print/server/images'
import { sanitizeSvg } from '@/lib/print/server/layers'
import { Nb3Error, imagePart, nb3, type Nb3Part } from '@/lib/print/server/nb3'
import type { Edge, Piece, Plan, Role } from '../types'
import { A, E, FAST, O, S, ask, type Ctx } from './ask'
import { look } from './plan'

/**
 * Where ingredients come from.
 *
 * Tested on 2026-12-12, one brief, Nano Banana 3:
 *   - A 4K transparent sheet of 16 pieces in a 4×4 grid: 12¢, 30 s, all 16 separate and
 *     in one hand. Cut apart here by connected alpha, so one call is sixteen cutouts.
 *   - `svg_layering` asked for the same sheet "each in its own <g id>": 20¢, 97 s, all
 *     sixteen as pure named vector groups. Plainer drawing, but recolorable and sharp
 *     at any size: right for badges, patterns and marks.
 *   - `svg_layering` asked for a whole scene: 16–52¢, 130–160 s, and a coin toss. Once it
 *     came back as a dozen painted layers, once as bare geometry (a triangle for a lawn).
 *     So scenes are drawn flat instead, three for about 15¢, to fill a canvas behind type.
 * The documented raster split (3–6 layers per image) gives far fewer pieces per dollar.
 */

/** Pixels below this alpha are the model's noise, not paint (Google's own guidance). */
const EMPTY = 16

type Item = { name: string; describe: string; role: Role }

// ---------------------------------------------------------------------------
// Pixels
// ---------------------------------------------------------------------------

/**
 * Edges a cutout was sliced along: a straight run of solid pixels down the side of its
 * own box. Those can't float in the open, so the layout is told to run them off a side.
 */
async function cutEdges(png: Buffer): Promise<Edge[]> {
  const size = 200
  const a = await sharp(png).resize(size, size, { fit: 'fill' }).ensureAlpha().extractChannel(3).raw().toBuffer()
  const solid = (at: (i: number, d: number) => number) => {
    let n = 0
    for (let i = 0; i < size; i++) if (a[at(i, 1)] > 150 && a[at(i, 3)] > 150) n++
    return n / size > 0.3
  }
  const out: Edge[] = []
  if (solid((i, d) => i * size + d)) out.push('left')
  if (solid((i, d) => i * size + size - 1 - d)) out.push('right')
  if (solid((i, d) => d * size + i)) out.push('top')
  if (solid((i, d) => (size - 1 - d) * size + i)) out.push('bottom')
  return out
}

export async function keep(ctx: Ctx, png: Buffer, piece: { name: string; role: Role; svg?: string }): Promise<Piece> {
  const s = await storeImage(png, ctx.userId, 'assets')
  return {
    id: nanoid(6),
    name: piece.name,
    role: piece.role,
    url: s.url,
    w: s.width,
    h: s.height,
    cut: piece.role === 'texture' || piece.svg ? [] : await cutEdges(png),
    ...(piece.svg ? { svg: piece.svg } : {}),
  }
}

async function inkBox(png: Buffer): Promise<{ left: number; top: number; width: number; height: number } | null> {
  const { data, info } = await sharp(png).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true })
  let x0 = info.width
  let y0 = info.height
  let x1 = -1
  let y1 = -1
  for (let i = 0; i < data.length; i++) {
    if (data[i] < EMPTY) continue
    const x = i % info.width
    const y = (i - x) / info.width
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return x1 < x0 ? null : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
}

/**
 * The model's soft edge pixels carry a little of the white they were drawn on, which
 * shows as a pale hairline on a dark canvas. Each takes the color of the solid paint
 * beside it instead. Smoke and dust, with nothing solid beside them, stay as they are.
 */
export function cleanEdges(data: Buffer, width: number, height: number) {
  const solid = (i: number) => data[i + 3] >= 250
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 1 || solid(i)) continue
      let n = 0
      const sum = [0, 0, 0]
      for (let r = 1; r <= 3 && !n; r++)
        for (let yy = Math.max(0, y - r); yy <= Math.min(height - 1, y + r); yy++)
          for (let xx = Math.max(0, x - r); xx <= Math.min(width - 1, x + r); xx++) {
            const j = (yy * width + xx) * 4
            if (!solid(j)) continue
            n++
            for (let c = 0; c < 3; c++) sum[c] += data[j + c]
          }
      if (n) for (let c = 0; c < 3; c++) data[i + c] = Math.round(sum[c] / n)
    }
}

/**
 * Cut a sheet apart. Pieces are found as connected islands of alpha on a small copy
 * (grown a little so a splash keeps its drops), then each island goes to the grid cell
 * it sits in, which is also how it gets its name.
 */
export async function cutSheet(png: Buffer, grid: number): Promise<{ cell: number; png: Buffer }[]> {
  const meta = await sharp(png).metadata()
  const W = meta.width!
  const H = meta.height!
  const n = 768
  const small = await sharp(png).ensureAlpha().extractChannel(3).resize(n, n, { fit: 'fill' }).raw().toBuffer()
  const on = new Uint8Array(n * n)
  const g = 3
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (small[y * n + x] < EMPTY) continue
      for (let yy = Math.max(0, y - g); yy <= Math.min(n - 1, y + g); yy++) on.fill(1, yy * n + Math.max(0, x - g), yy * n + Math.min(n - 1, x + g) + 1)
    }
  const label = new Int32Array(n * n)
  const cellOf: number[] = [-1]
  const stack: number[] = []
  for (let i = 0; i < n * n; i++) {
    if (!on[i] || label[i]) continue
    const id = cellOf.length
    let count = 0
    let sx = 0
    let sy = 0
    stack.push(i)
    label[i] = id
    while (stack.length) {
      const p = stack.pop()!
      const x = p % n
      const y = (p - x) / n
      if (small[p] >= EMPTY) {
        count++
        sx += x
        sy += y
      }
      const next = [x > 0 ? p - 1 : -1, x < n - 1 ? p + 1 : -1, y > 0 ? p - n : -1, y < n - 1 ? p + n : -1]
      for (const q of next) {
        if (q >= 0 && on[q] && !label[q]) {
          label[q] = id
          stack.push(q)
        }
      }
    }
    const at = (v: number) => Math.min(grid - 1, Math.floor((v / count / n) * grid))
    cellOf.push(count < 6 ? -1 : at(sy) * grid + at(sx))
  }
  const out: { cell: number; png: Buffer }[] = []
  for (let cell = 0; cell < grid * grid; cell++) {
    let x0 = n
    let y0 = n
    let x1 = -1
    let y1 = -1
    for (let p = 0; p < n * n; p++) {
      if (!label[p] || cellOf[label[p]] !== cell || small[p] < EMPTY) continue
      const x = p % n
      const y = (p - x) / n
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    if (x1 < x0 || (x1 - x0) * (y1 - y0) < 120) continue
    const left = Math.max(0, Math.floor(((x0 - 1) / n) * W))
    const top = Math.max(0, Math.floor(((y0 - 1) / n) * H))
    const width = Math.min(W, Math.ceil(((x1 + 2) / n) * W)) - left
    const height = Math.min(H, Math.ceil(((y1 + 2) / n) * H)) - top
    const data = await sharp(png).ensureAlpha().extract({ left, top, width, height }).raw().toBuffer()
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4 + 3
        const p = Math.min(n - 1, Math.floor(((y + top) / H) * n)) * n + Math.min(n - 1, Math.floor(((x + left) / W) * n))
        if (data[i] < EMPTY || !label[p] || cellOf[label[p]] !== cell) data[i] = 0
      }
    cleanEdges(data, width, height)
    const whole = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
    const b = await inkBox(whole)
    if (b) out.push({ cell, png: await sharp(whole).extract(b).png().toBuffer() })
  }
  return out
}

// ---------------------------------------------------------------------------
// Cutouts
// ---------------------------------------------------------------------------

async function refs(urls: string[]): Promise<Nb3Part[]> {
  return Promise.all(
    urls.slice(0, 4).map(async (u) =>
      imagePart(await sharp(await fetchOwnImage(u)).resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true }).png().toBuffer(), 'image/png'),
    ),
  )
}

/**
 * Up to sixteen matching cutouts from one call. With `real`, they are the actual things in
 * the attached photos, lifted out looking as they do there, rather than drawn in the look.
 */
export async function makeCutouts(ctx: Ctx, plan: Pick<Plan, 'style' | 'palette'>, items: Item[], refUrls: string[] = [], real = false): Promise<{ pieces: Piece[]; cents: number }> {
  const grid = items.length > 9 ? 4 : items.length > 4 ? 3 : items.length > 1 ? 2 : 1
  const text = `A sheet of ${items.length} separate design pieces isolated on a transparent background, in a ${grid} by ${grid} grid, left to right, top to bottom, one piece centered in each cell. Wide empty space around every piece: nothing touches, overlaps or reaches the edge of its cell. Every piece is whole, with its own complete silhouette: never cropped by a straight edge. No shadows on the ground, no frames, no panels, no captions, no words or letters anywhere.
${real ? 'Every piece is a real thing in the attached photographs, lifted out of them: the same individual object, with its true shape, colors, material, wear and the angle it was shot from, still a photograph and not a drawing. Where something in front hid part of it, finish it naturally. Clean edges, nothing of its old background left around or inside it.' : look(plan)}
${real ? '' : refUrls.length ? 'The attached pictures are the client’s own. Where a piece shows the same thing, match it.\n' : ''}The pieces, in order:
${items.map((it, i) => `${i + 1}. ${it.describe || it.name}`).join('\n')}`
  const r = await nb3(
    ctx.apiKey,
    {
      input: refUrls.length ? [...(await refs(refUrls)), { type: 'text', text }] : text,
      generation_config: { thinking_level: 'medium' },
      response_format: { type: 'image', aspect_ratio: '1:1', image_size: items.length > 4 ? '4K' : '2K', mime_type: 'image/png', background: 'transparent' },
    },
    undefined,
    { stallMs: 130_000 },
  )
  if (!r.images[0]) throw new Nb3Error('That batch of ingredients didn’t come out. Try again.')
  const cut = await cutSheet(r.images[0].data, grid)
  const pieces = await Promise.all(cut.filter((c) => items[c.cell]).map((c) => keep(ctx, c.png, items[c.cell])))
  if (!pieces.length) throw new Nb3Error('That batch of ingredients didn’t come out. Try again.')
  return { pieces, cents: r.cents }
}

/** "More splashes", "a golden retriever": a few new pieces in the same hand. */
export async function addPieces(ctx: Ctx, plan: Plan, request: string, likeUrl?: string): Promise<{ pieces: Piece[]; cents: number }> {
  const { value, cents } = await ask<{ items: Item[] }>(
    ctx,
    FAST,
    [
      {
        text: `A designer's table holds cutout ingredients for this job: "${plan.title}". They ask for: "${request}". List the separate cutouts to draw: one if they named one specific thing, four varied ones if they asked for more or several. Describe each in one line, only the thing itself: whole, no words.`,
      },
    ],
    O({ items: A(O({ name: S('1–3 words.'), describe: S(), role: E('hero', 'object') })) }),
    0.9,
  )
  const items = (value.items ?? []).slice(0, 4)
  const made = await makeCutouts(ctx, plan, items.length ? items : [{ name: request.slice(0, 40), describe: request, role: 'object' }], likeUrl ? [likeUrl] : [])
  return { pieces: made.pieces, cents: made.cents + cents }
}

// ---------------------------------------------------------------------------
// Vector
// ---------------------------------------------------------------------------

/** Top-level groups of an SVG, and the opening tag plus definitions they draw with. */
export function groupsOf(svg: string): { head: string; groups: { id: string; body: string }[] } {
  const open = /<svg\b[^>]*>/i.exec(svg)
  if (!open) return { head: '', groups: [] }
  const inner = svg.slice(open.index + open[0].length, svg.lastIndexOf('</svg>')).replace(/<!--[\s\S]*?-->/g, '')
  let depth = 0
  let start = -1
  let name = ''
  let attrs = ''
  const defs: string[] = []
  const groups: { id: string; body: string }[] = []
  const take = (end: number) => {
    const body = inner.slice(start, end)
    if (name === 'defs' || name === 'style') defs.push(body)
    else if (name === 'g') groups.push({ id: /\bid="([^"]+)"/.exec(attrs)?.[1] ?? '', body })
    start = -1
  }
  // Scanned by hand: attributes here hold megabytes of base64, which a regex chokes on.
  let i = 0
  while ((i = inner.indexOf('<', i)) >= 0) {
    const end = inner.indexOf('>', i)
    if (end < 0) break
    const closing = inner[i + 1] === '/'
    if (closing) {
      depth--
      if (depth === 0 && start >= 0) take(end + 1)
    } else {
      const self = inner[end - 1] === '/'
      if (depth === 0) {
        start = i
        const tag = inner.slice(i + 1, Math.min(end, i + 400))
        name = (/^[a-z][\w:]*/i.exec(tag)?.[0] ?? '').toLowerCase()
        attrs = tag
      }
      if (!self) depth++
      else if (depth === 0) start = -1
    }
    i = end + 1
  }
  return { head: `${open[0]}${defs.join('')}`, groups }
}

async function vectorSheet(ctx: Ctx, input: string | Nb3Part[], aspect: string) {
  const r = await nb3(ctx.apiKey, {
    input,
    response_modalities: ['text', 'image'],
    generation_config: { image_config: { task: 'svg_layering' }, thinking_level: 'medium' },
    response_format: { type: 'image', aspect_ratio: aspect, image_size: '2K' },
  })
  const svg = r.images.find((i) => i.mime.includes('svg'))
  if (!svg) throw new Nb3Error('That batch of ingredients didn’t come out. Try again.')
  return { svg: svg.data.toString('utf8'), preview: r.images.find((i) => !i.mime.includes('svg'))?.data, cents: r.cents }
}

const viewBox = (svg: string) => {
  const m = /viewBox="\s*([\d.-]+)[\s,]+([\d.-]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg.slice(0, 2000))
  return m ? { x: +m[1], y: +m[2], w: +m[3], h: +m[4] } : { x: 0, y: 0, w: 1000, h: 1000 }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const openSvg = (view: string, w: number, h: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${view}" width="${w}" height="${h}">`

/** Sixteen vector parts, each its own small SVG plus a raster to show. */
export async function makeGraphics(ctx: Ctx, plan: Pick<Plan, 'style' | 'palette'>, items: Item[]): Promise<{ pieces: Piece[]; cents: number }> {
  const ids = items.map((it, i) => `p${i + 1}-${slug(it.name)}`)
  const r = await vectorSheet(
    ctx,
    `A layered SVG sheet of ${items.length} separate design parts that a designer will lift out and reuse. 4 by 4 grid, clear empty space around each, nothing overlapping, no frames, no captions, no words. Draw every part purely as vector shapes, bold and confident, flat fills: no embedded images.
Each part is one top-level <g> with exactly this id:
${items.map((it, i) => `${ids[i]}: ${it.describe || it.name}${it.role === 'texture' ? ' (a square tile filled edge to edge, pattern clipped to the square)' : ''}`).join('\n')}
Use only these colors: ${plan.palette.map((c) => `${c.name} ${c.hex}`).join(', ')}. The mood: ${plan.style.slice(0, 500)}`,
    '1:1',
  )
  const svg = sanitizeSvg(r.svg)
  const vb = viewBox(svg)
  const R = 2
  const { head, groups } = groupsOf(svg)
  const defs = head.replace(/<svg\b[^>]*>/i, '')
  const pieces = await Promise.all(
    groups.map(async (g, i): Promise<Piece | null> => {
      const item =
        items[ids.indexOf(g.id)] ??
        (/^(background|bg|page|canvas)/i.test(g.id) ? null : { name: g.id.replace(/^p\d+-/, '').replace(/-/g, ' ') || `Part ${i + 1}`, role: 'accent' as Role, describe: '' })
      if (!item || /<image\b|<text\b/i.test(g.body)) return null
      const all = await sharp(Buffer.from(`${openSvg(`${vb.x} ${vb.y} ${vb.w} ${vb.h}`, vb.w * R, vb.h * R)}${defs}${g.body}</svg>`)).png().toBuffer().catch(() => null)
      const b = all && (await inkBox(all))
      if (!b || b.width * b.height > vb.w * vb.h * R * R * 0.6 || b.width < 8 || b.height < 8) return null
      const view = `${vb.x + b.left / R} ${vb.y + b.top / R} ${b.width / R} ${b.height / R}`
      const k = 900 / Math.max(b.width, b.height)
      const at = (w: number, h: number) => `${openSvg(view, w, h)}${defs}${g.body}</svg>`
      const png = await sharp(Buffer.from(at(Math.round(b.width * k), Math.round(b.height * k)))).png().toBuffer()
      const own = at(b.width / R, b.height / R)
      return keep(ctx, png, { name: item.name, role: item.role, svg: own.length < 200_000 ? own : undefined })
    }),
  )
  const ok = pieces.filter((p): p is Piece => !!p)
  if (!ok.length) throw new Nb3Error('That batch of ingredients didn’t come out. Try again.')
  return { pieces: ok, cents: r.cents }
}

/** A screenprint look sometimes comes with its paper margin. An even border on all sides is cut away. */
async function withoutBorder(img: Buffer): Promise<Buffer> {
  const { width: W = 0, height: H = 0 } = await sharp(img).metadata()
  const t = await sharp(img).trim({ threshold: 24 }).toBuffer({ resolveWithObject: true }).catch(() => null)
  if (!t) return img
  const left = -(t.info.trimOffsetLeft ?? 0)
  const top = -(t.info.trimOffsetTop ?? 0)
  const sides = [left / W, top / H, (W - left - t.info.width) / W, (H - top - t.info.height) / H]
  if (!sides.every((s) => s > 0.008 && s < 0.1)) return img
  const inset = Math.round(W * 0.006)
  return sharp(img).extract({ left: left + inset, top: top + inset, width: t.info.width - 2 * inset, height: t.info.height - 2 * inset }).toBuffer()
}

const FRAMES = ['4:3', '2:3', '1:1'] as const

/** Full pictures to fill a canvas with: wide, tall and close. */
export async function makeScenes(ctx: Ctx, plan: Pick<Plan, 'style' | 'palette' | 'scenes'>, refUrls: string[] = []): Promise<{ pieces: Piece[]; cents: number }> {
  const shown = refUrls.length ? await refs(refUrls) : []
  const runs = await Promise.allSettled(
    plan.scenes.slice(0, 3).map(async (scene, i): Promise<{ piece: Piece; cents: number }> => {
      const text = `${scene}
${look(plan)}
It fills the whole canvas edge to edge: no border, no frame, no margin, no words or letters anywhere.${shown.length ? ' The attached pictures are the client’s own: where the scene shows the same thing, match it.' : ''}`
      const r = await nb3(
        ctx.apiKey,
        { input: [...shown, { type: 'text', text }], response_format: { type: 'image', aspect_ratio: FRAMES[i], image_size: '2K', mime_type: 'image/jpeg' } },
        undefined,
        { stallMs: 120_000 },
      )
      if (!r.images[0]) throw new Nb3Error('That scene didn’t come out.')
      const s = await storeImage(await sharp(await withoutBorder(r.images[0].data)).jpeg({ quality: 93 }).toBuffer(), ctx.userId, 'assets')
      return { piece: { id: nanoid(6), name: ['Wide scene', 'Tall scene', 'Close-up'][i], role: 'scene', url: s.url, w: s.width, h: s.height, opaque: true }, cents: r.cents }
    }),
  )
  const ok = runs.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  if (!ok.length) throw new Nb3Error('The scenes didn’t come out. Try again.')
  return { pieces: ok.map((o) => o.piece), cents: ok.reduce((n, o) => n + o.cents, 0) }
}
