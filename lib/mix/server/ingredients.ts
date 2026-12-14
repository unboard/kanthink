import sharp from 'sharp'
import { nanoid } from 'nanoid'
import { fetchOwnImage, storeImage } from '@/lib/print/server/images'
import { Nb3Error, imagePart, nb3, type Nb3Part } from '@/lib/print/server/nb3'
import type { Edge, Piece, Plan, Role } from '../types'
import { A, E, FAST, N, O, S, ask, type Ctx } from './ask'
import { look, SHEET } from './plan'

/**
 * Where ingredients come from.
 *
 * Tested on 2026-12-12, one brief, Nano Banana 3:
 *   - A 4K transparent sheet of 16 pieces in a 4×4 grid: 12¢, 30 s, all 16 separate and
 *     in one hand. Cut apart here by connected alpha, so one call is sixteen cutouts.
 *   - Flat marks, badges and simple patterns aren't bought at all. They're in the shape
 *     drawer (lib/mix/shapes.ts), drawn by code and free.
 *   - `svg_layering` asked for a whole scene is a coin toss, so scenes are drawn flat,
 *     three for about 15¢, to fill a canvas behind type.
 * The documented raster split (3–6 layers per image) gives far fewer pieces per dollar.
 */

/** Pixels below this alpha are the model's noise, not paint (Google's own guidance). */
const EMPTY = 16

type Item = { name: string; describe: string; role: Role; how?: number }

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

export async function keep(ctx: Ctx, png: Buffer, piece: { name: string; role: Role; how?: string }): Promise<Piece> {
  const s = await storeImage(png, ctx.userId, 'assets')
  return {
    id: nanoid(6),
    name: piece.name,
    role: piece.role,
    url: s.url,
    w: s.width,
    h: s.height,
    cut: piece.role === 'texture' ? [] : await cutEdges(png),
    ...(piece.how ? { how: piece.how } : {}),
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
export async function makeCutouts(ctx: Ctx, plan: Pick<Plan, 'style' | 'palette' | 'hows'>, items: Item[], refUrls: string[] = [], real = false): Promise<{ pieces: Piece[]; cents: number }> {
  // One way of making for the whole sheet; a few odd ones added later each say their own.
  const ways = new Set(items.map((i) => i.how))
  const way = ways.size === 1 && items[0].how != null ? plan.hows?.[items[0].how] : undefined
  const own = (it: Item) => (!way && it.how != null && plan.hows?.[it.how] ? ` Made this way: ${plan.hows[it.how].how}` : '')
  const grid = items.length > 9 ? 4 : items.length > 4 ? 3 : items.length > 1 ? 2 : 1
  const text = `A sheet of ${items.length} separate design pieces isolated on a transparent background, in a ${grid} by ${grid} grid, left to right, top to bottom, one piece centered in each cell. Wide empty space around every piece: nothing touches, overlaps or reaches the edge of its cell. Every piece is whole, with its own complete silhouette: never cropped by a straight edge. No shadow on the ground, nothing under or behind a piece that isn't part of it, no frames, no panels, no captions, no words or letters anywhere.
${real ? 'Every piece is a real thing in the attached photographs, lifted out of them: the same individual object, with its true shape, colors, material, wear and the angle it was shot from, still a photograph and not a drawing. Where something in front hid part of it, finish it naturally. Clean edges, nothing of its old background left around or inside it.' : look(plan, way?.how ?? (ways.size > 1 ? 'each piece in its own way, as its line says.' : ''))}
${real ? '' : refUrls.length ? 'The attached pictures are the client’s own. Where a piece shows the same thing, match it.\n' : ''}The pieces, in order:
${items.map((it, i) => `${i + 1}. ${it.describe || it.name}${real ? '' : own(it)}`).join('\n')}`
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
  const pieces = await Promise.all(cut.filter((c) => items[c.cell]).map((c) => keep(ctx, c.png, { ...items[c.cell], how: real ? 'their photo' : items[c.cell].how != null ? plan.hows?.[items[c.cell].how!]?.name : undefined })))
  if (!pieces.length) throw new Nb3Error('That batch of ingredients didn’t come out. Try again.')
  return { pieces, cents: r.cents }
}

/** "More splashes", "a golden retriever": a few new pieces in the same hand. */
export async function addPieces(ctx: Ctx, plan: Plan, request: string, likeUrl?: string): Promise<{ pieces: Piece[]; cents: number }> {
  const { value, cents } = await ask<{ items: (Item & { how: number })[] }>(
    ctx,
    FAST,
    [
      {
        text: `A designer's table holds cutout ingredients for this job: "${plan.title}". They ask for: "${request}". List the separate cutouts to draw: one if they named one specific thing, four varied ones if they asked for more or several. Describe each in one line, only the thing itself: whole, no words.${
          plan.hows?.length ? `\nThings on this table are made in these ways:\n${plan.hows.map((h, i) => `${i + 1}. ${h.name}: ${h.how}`).join('\n')}\nhow: the number of the one that suits each best${likeUrl ? ', or 0 to match the attached piece' : ''}.` : ' how: 0.'
        }`,
      },
    ],
    O({ items: A(O({ name: S('1–3 words.'), describe: S(), role: E('hero', 'object'), how: N() })) }),
    0.9,
  )
  const items = (value.items ?? []).slice(0, 4).map(({ how, ...i }): Item => ({ ...i, ...(plan.hows?.[Math.round(how) - 1] ? { how: Math.round(how) - 1 } : {}) }))
  const made = await makeCutouts(ctx, plan, items.length ? items : [{ name: request.slice(0, 40), describe: request, role: 'object' }], likeUrl ? [likeUrl] : [])
  return { pieces: made.pieces, cents: made.cents + cents }
}

/** One of a mix's sheets: sixteen cutouts made one way. Mixes from before there were several have two. */
export const sheetOf = (plan: Plan, n: number): Item[] => (plan.hows?.length ? plan.objects.filter((o) => o.how === n) : plan.objects.slice(n * SHEET, (n + 1) * SHEET)).slice(0, SHEET)

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

/**
 * Four surfaces from one picture, cut along its middle. Each repeats mirrored inside any
 * shape (`fillPattern` in render.ts), so it only has to be even, not seamless.
 */
export async function makeSurfaces(ctx: Ctx, plan: Plan): Promise<{ pieces: Piece[]; cents: number }> {
  const items = (plan.surfaces ?? []).slice(0, 4)
  if (items.length < 4) return { pieces: [], cents: 0 }
  const r = await nb3(
    ctx.apiKey,
    {
      input: `Four different square surface swatches in a 2 by 2 grid that fills the whole picture: each one exactly a quarter of it, meeting along two perfectly straight lines through the middle, with no gap, border or margin anywhere. Each is seen flat on and fills its quarter edge to edge, evenly lit, the same all over, with no single subject, no shadow at its edges and no words or letters.
Top left: ${items[0].describe}
Top right: ${items[1].describe}
Bottom left: ${items[2].describe}
Bottom right: ${items[3].describe}
Each is made however it says; they don't need to look alike. Colors: ${plan.palette.map((c) => `${c.name} ${c.hex}`).join(', ')}, and natural materials keep their own.`,
      response_format: { type: 'image', aspect_ratio: '1:1', image_size: '2K', mime_type: 'image/jpeg' },
    },
    undefined,
    { stallMs: 120_000 },
  )
  if (!r.images[0]) throw new Nb3Error('That batch of ingredients didn’t come out. Try again.')
  const { width: W = 0, height: H = 0 } = await sharp(r.images[0].data).metadata()
  // Trimmed well inside its quarter, as the lines are never quite where they should be.
  const m = Math.round(W * 0.018)
  const pieces = await Promise.all(
    items.map(async (it, i): Promise<Piece> => {
      const jpeg = await sharp(r.images[0].data)
        .extract({ left: (i % 2) * (W >> 1) + m, top: (i >> 1) * (H >> 1) + m, width: (W >> 1) - 2 * m, height: (H >> 1) - 2 * m })
        .jpeg({ quality: 92 })
        .toBuffer()
      const s = await storeImage(jpeg, ctx.userId, 'assets')
      return { id: nanoid(6), name: it.name, role: 'texture', url: s.url, w: s.width, h: s.height, opaque: true }
    }),
  )
  return { pieces, cents: r.cents }
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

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
export async function makeScenes(ctx: Ctx, plan: Pick<Plan, 'style' | 'palette' | 'scenes' | 'hows'>, refUrls: string[] = []): Promise<{ pieces: Piece[]; cents: number }> {
  const shown = refUrls.length ? await refs(refUrls) : []
  const runs = await Promise.allSettled(
    plan.scenes.slice(0, 3).map(async (scene, i): Promise<{ piece: Piece; cents: number }> => {
      const text = `${scene}
${look(plan, plan.hows ? 'as described above.' : '')}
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
