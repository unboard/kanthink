import sharp from 'sharp'
import { nanoid } from 'nanoid'
import { Type, type Schema } from '@google/genai'
import { bleedSize, centerCrop, formatSize, safeMarginsInFrame, sheetRatio } from '../spec'
import type { PrintSpec } from '../types'
import type { FracBox, Idea, Layer, LayerKind } from '../layers'
import { cropToSheet, dimensions, fetchOwnImage, printJpeg, storeImage } from './images'
import { prepareEdit, restoreEdit } from './draw'
import { geminiJson } from './understand'
import { Nb3Error, imagePart, nb3, nearestNb3Ratio, ratioOf, type Nb3Part, type Nb3Result } from './nb3'

/**
 * The work behind Layers (see lib/print/layers.ts). Every operation is one Nano Banana 3
 * call at most, plus sharp for the pixels around it. Nothing here redraws a layer that
 * wasn't asked about: that is the whole point.
 */

export interface LayerCtx {
  userId: string
  apiKey: string
}

const ALPHA_EMPTY = 16

// ---------------------------------------------------------------------------
// Pixels
// ---------------------------------------------------------------------------

/**
 * Bounding box of the pixels a layer actually covers, or null when it covers nothing.
 * Rows and columns at the edges with only a stray speck or two are ignored: a split
 * sometimes leaves a few faint pixels far from the element, and they'd make its box
 * (and its drag handle) cover half the page.
 */
async function alphaBounds(png: Buffer): Promise<{ left: number; top: number; width: number; height: number } | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  const rows = new Uint32Array(height)
  const cols = new Uint32Array(width)
  for (let y = 0; y < height; y++) {
    const row = y * width * channels
    for (let x = 0; x < width; x++) {
      if (data[row + x * channels + 3] >= ALPHA_EMPTY) {
        rows[y]++
        cols[x]++
      }
    }
  }
  const rowMin = Math.max(3, Math.round(width * 0.002))
  const colMin = Math.max(3, Math.round(height * 0.002))
  let top = 0
  let bottom = height - 1
  let minX = 0
  let maxX = width - 1
  while (top <= bottom && rows[top] < rowMin) top++
  while (bottom >= top && rows[bottom] < rowMin) bottom--
  while (minX <= maxX && cols[minX] < colMin) minX++
  while (maxX >= minX && cols[maxX] < colMin) maxX--
  if (top > bottom || minX > maxX) return null
  const pad = 2
  const left = Math.max(0, minX - pad)
  const t = Math.max(0, top - pad)
  return { left, top: t, width: Math.min(width, maxX + pad + 1) - left, height: Math.min(height, bottom + pad + 1) - t }
}

/** Below ALPHA_EMPTY is noise from the model, not paint: zero it so it never prints as a haze. */
async function cleanAlpha(png: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let i = 3; i < data.length; i += 4) if (data[i] < ALPHA_EMPTY) data[i] = 0
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
}

async function storePng(png: Buffer, userId: string): Promise<string> {
  return (await storeImage(png, userId, 'assets')).url
}

/** A full-sheet layer cut down to what it covers, stored, with its box on the sheet. */
async function trimToLayer(full: Buffer, sheetW: number, sheetH: number, userId: string): Promise<{ url: string; box: FracBox } | null> {
  const clean = await cleanAlpha(full)
  const b = await alphaBounds(clean)
  if (!b || b.width * b.height < 64) return null
  const piece = await sharp(clean).extract(b).png().toBuffer()
  return {
    url: await storePng(piece, userId),
    box: { x: b.left / sheetW, y: b.top / sheetH, w: b.width / sheetW, h: b.height / sheetH },
  }
}

// ---------------------------------------------------------------------------
// Design
// ---------------------------------------------------------------------------

function productLine(spec: PrintSpec): string {
  const orientation = spec.widthIn === spec.heightIn ? 'square' : spec.widthIn > spec.heightIn ? 'landscape' : 'portrait'
  return `${spec.name.toLowerCase()} (${formatSize(spec)}, ${orientation})`
}

function marginLine(spec: PrintSpec, aspect: string): string {
  const m = safeMarginsInFrame(spec, { sheet: centerCrop(ratioOf(aspect), sheetRatio(spec)) })
  const edge = Math.max(m.left, m.right, m.top, m.bottom, 5)
  return `The edges get trimmed: keep every word and logo at least ${edge}% in from each edge of the canvas.`
}

const FLAT =
  'Flat print artwork filling the entire canvas edge to edge, exactly as it will be printed. Not a mockup: no table, no hands, no paper lying on a surface, no shadow around the piece.'

// ---------------------------------------------------------------------------
// Ideas
// ---------------------------------------------------------------------------

/**
 * Why ideas are written as production specs.
 *
 * Tested to the extremes on one brief: Nano Banana 3 at high thinking, at
 * temperature 2, through generateContent, Nano Banana Pro and GPT Image all drew the
 * same cozy-bakery template — cream paper, ribbon banner, wheat sprigs — from a plain
 * request. Award framing and "total creative freedom" only made louder templates. The
 * model isn't short of taste; it renders exactly what it is told, and an unspecific
 * prompt is told "the average flyer". Scene prose ("a hyper-detailed macro photograph
 * with prismatic light") fails the same way.
 *
 * What worked was a designer's spec: named typefaces with size, weight, case and
 * placement; one dominant element; an exact crop that bleeds; two or three named
 * colors; clichés banned by name. So a text model, at a creative temperature, writes
 * four such specs that go in different directions, and each is drawn as written.
 */

const IDEAS_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    words: { type: Type.STRING, description: 'Every line of copy that appears, separated by " · ". Only facts from the request.' },
    concepts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: '2–4 words.' },
          pitch: { type: Type.STRING, description: 'One short sentence a client would read, in plain words, no jargon.' },
          image: { type: Type.STRING, description: 'The production spec: one dense paragraph.' },
        },
        required: ['name', 'pitch', 'image'],
      },
    },
  },
  required: ['words', 'concepts'],
}

function shapeLine(spec: PrintSpec): string {
  const s = bleedSize(spec)
  const orientation = spec.widthIn === spec.heightIn ? 'square' : spec.widthIn > spec.heightIn ? 'landscape' : 'portrait'
  return `a ${orientation} ${spec.name.toLowerCase()}, ${s.w.toFixed(2)} × ${s.h.toFixed(2)} in`
}

const SPEC_EXAMPLE = `Poster. A single cinnamon roll photographed from directly above, cropped so it bleeds off the right and bottom edges, filling 80% of the sheet, on raw unbleached butcher paper. Headline "Hearth & Crumb" in huge, tight, black Druk Condensed Super, all caps, stacked on three lines flush left, overlapping the roll; the letters print in multiply so the roll shows through. Tiny 9pt Söhne Mono details in the top-right corner: "Grand opening — Free cinnamon roll with every coffee — Saturday 7am–noon — 412 Elm Street". Palette: butcher-paper tan, ink black, cinnamon. Swiss-grid precision, nothing else on the page.`

/** Something of the client's to build the ideas from: their logo, their product, their place. */
export interface Reference {
  kind: 'logo' | 'product' | 'photo'
  data: Buffer
  mime: string
}

const REF_LABEL = { logo: 'their logo', product: 'their product', photo: 'a photo of theirs' }
const REF_RULE = {
  logo: 'use this exact logo as given — place it, never redraw or restyle it',
  product: 'show this exact product, true to its shape, color and label',
  photo: 'feature this real photo of theirs (it may be cropped, toned or cut out, but it is their real place or people)',
}

export async function ideas(ctx: LayerCtx, spec: PrintSpec, brief: string, avoid: string[] = [], refs: Reference[] = []): Promise<{ ideas: Idea[]; cents: number }> {
  const refsForWriter = refs.flatMap((r, i) => [{ text: `Image ${i + 1} (${REF_LABEL[r.kind]}):` }, { inlineData: { mimeType: r.mime, data: r.data.toString('base64') } }])
  const refsForDrawing: Nb3Part[] = refs.flatMap((r, i): Nb3Part[] => [{ type: 'text', text: `Image ${i + 1} (${REF_LABEL[r.kind]}):` }, imagePart(r.data, r.mime)])
  const refBrief = refs.length
    ? `

The client attached ${refs.length} image${refs.length > 1 ? 's' : ''}, shown above. Every spec must use ${refs.map((r, i) => `Image ${i + 1} (${REF_RULE[r.kind]})`).join('; ')}. Refer to them as "Image 1", "Image 2"… and design around them.`
    : ''
  const r = await geminiJson<{ words: string; concepts: { name: string; pitch: string; image: string }[] }>(
    ctx.apiKey,
    [
      ...refsForWriter,
      {
        text: `You are a senior designer at Pentagram writing production specs for ${shapeLine(spec)}.

The client's request: ${brief}

First decide the words: only facts from the request, as short lines (name, the offer, when, where, how to reach them), quoted exactly as they'll print. No slogans or taglines that weren't asked for.

Then write 4 specs for 4 radically different directions. Each spec is one dense paragraph like this example, which shows the precision expected (don't reuse its idea):
"""${SPEC_EXAMPLE}"""

Every spec:
- Typography leads. Name real typefaces; give size relative to the sheet, weight, case, tracking, alignment, and exactly where each line sits. Quote every word.
- Ruthless hierarchy: one dominant element (the headline or the image); everything else small and quiet.
- Specify the image precisely: subject, camera angle, light, crop and bleed — or the exact illustration or print technique. Never just "beautiful".
- 2–3 colors, named.
- No banners, ribbons, badges, seals, frames, borders, ornaments, sprigs, icons, scattered props, chalkboards, or vintage and rustic clichés.
- Across the four: one led by photography, one by type alone, one by illustration or a print technique (risograph, screen print, cut paper, linocut…), and one a cautious client would find too bold. Each should still feel right for this business and the people it serves.
${avoid.length ? `
These directions were already shown; go somewhere else entirely: ${avoid.join('; ')}.
` : ''}${refBrief}`,
      },
    ],
    IDEAS_SCHEMA,
    1,
  )
  const words = (r.words ?? '').trim().slice(0, 400)
  const concepts = (r.concepts ?? []).filter((c) => c?.image).slice(0, 4)
  if (!concepts.length || !words) throw new Nb3Error('Couldn’t come up with ideas for that. Try saying a little more about it.')
  const aspect = nearestNb3Ratio(sheetRatio(spec))
  const drawn = await Promise.all(
    concepts.map(async (c): Promise<(Idea & { cents: number }) | null> => {
      try {
        const out = await nb3(ctx.apiKey, {
          input: [
            ...refsForDrawing,
            { type: 'text', text: `${c.image}\n\nSpell every word exactly as quoted; no other text.\n${marginLine(spec, aspect)}` },
          ],
          response_format: { type: 'image', aspect_ratio: aspect, image_size: '2K', mime_type: 'image/jpeg' },
        })
        const img = out.images[0]
        if (!img) return null
        const stored = await storeImage(img.data, ctx.userId, 'pages')
        return { id: nanoid(8), name: c.name.slice(0, 40), pitch: String(c.pitch ?? '').slice(0, 200), concept: c.image.slice(0, 3000), words, url: stored.url, width: stored.width, height: stored.height, cents: out.cents }
      } catch {
        return null
      }
    }),
  )
  const ok = drawn.filter((d): d is Idea & { cents: number } => !!d)
  if (!ok.length) throw new Nb3Error('Nano Banana 3 couldn’t draw these. Try again.')
  return { ideas: ok.map(({ cents, ...i }) => (void cents, i)), cents: ok.reduce((n, d) => n + d.cents, 0) }
}

// ---------------------------------------------------------------------------
// Develop: the chosen idea, at 2K, in layers
// ---------------------------------------------------------------------------

interface PlannedLayer {
  name: string
  kind: Exclude<LayerKind, 'background'>
  describe: string
}

const PLAN_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    layers: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: '1–3 words a person would use: "Headline", "Bread photo", "Address".' },
          kind: { type: Type.STRING, enum: ['image', 'words', 'mark'] },
          describe: { type: Type.STRING, description: 'Exactly what the element contains, quoting its words, and where it sits.' },
        },
        required: ['name', 'kind', 'describe'],
      },
    },
  },
  required: ['layers'],
}

const PLAN_PROMPT = `You are preparing a finished print design so a person can edit it one piece at a time.
List the foreground elements they'd want to change or move on their own, from bottom to top, at most 4.
- Text goes in at most 2 "words" elements: the headline on its own; everything else together, unless it sits far away from the rest.
- Words that are part of the picture itself — mown into grass, written in flour, painted on a wall — belong to the picture: don't list them as words.
- A logo or brand mark drawn as a graphic is "mark". A brand name set in plain type is words.
- A photo or illustration that sits on the page as an object is "image". A scene that fills the whole page is the background: don't list it. Frames, panels, textures and ornaments are background too.`

export async function planLayers(apiKey: string, design: Buffer): Promise<PlannedLayer[]> {
  const small = await sharp(design).resize({ width: 1024, height: 1024, fit: 'inside' }).jpeg({ quality: 88 }).toBuffer()
  try {
    const r = await geminiJson<{ layers: PlannedLayer[] }>(
      apiKey,
      [{ inlineData: { mimeType: 'image/jpeg', data: small.toString('base64') } }, { text: PLAN_PROMPT }],
      PLAN_SCHEMA,
    )
    const layers = (r.layers ?? [])
      .filter((l) => l && typeof l.name === 'string' && ['image', 'words', 'mark'].includes(l.kind))
      .slice(0, 4)
      .map((l) => ({ name: l.name.slice(0, 40), kind: l.kind, describe: String(l.describe ?? '').slice(0, 400) }))
    if (layers.length) return layers
  } catch {
    // A plan is an aid: without one the split still has a sensible default.
  }
  return [{ name: 'Words', kind: 'words', describe: 'All the text on the design.' }]
}

/**
 * The chosen idea, made real: split into layers (and, for a 1K idea, upscaled to 2K in parallel).
 *
 * The split runs on the 1K original with minimal thinking (about 30 s; a 2K split
 * with high thinking took 2–3 minutes). It is used for *where* each piece is — its
 * alpha — while every visible pixel comes from the 2K upscale of the same image. The
 * background is the upscale wherever nothing was lifted off it and the model's
 * filled-in background only under the pieces, blended, so the layers rebuild the
 * design almost exactly.
 */
export async function develop(ctx: LayerCtx, ideaUrl: string, spec: PrintSpec) {
  const lo = await fetchOwnImage(ideaUrl)
  const loJpeg = await sharp(lo).jpeg({ quality: 94 }).toBuffer()
  const { width: lw, height: lh } = await dimensions(lo)
  const aspect = nearestNb3Ratio(lw / lh)

  // Ideas are drawn at 2K now; older ones at 1K still get sharpened first.
  const upscaleCall: Promise<{ images: { data: Buffer }[]; cents: number }> =
    Math.max(lw, lh) >= 1500
      ? Promise.resolve({ images: [], cents: 0 })
      : nb3(ctx.apiKey, {
          input: [imagePart(loJpeg, 'image/jpeg')],
          generation_config: { image_config: { task: 'upscale' } },
          response_format: { type: 'image', image_size: '2K', mime_type: 'image/png' },
        })
  // The split only has to say where each piece is, so it works from a 1K copy.
  const splitIn = await sharp(lo).resize({ width: 1100, height: 1100, fit: 'inside' }).jpeg({ quality: 92 }).toBuffer()
  const splitCall = (async () => {
    const plan = await planLayers(ctx.apiKey, lo)
    const prompt = [
      `Decompose this print design into ${plan.length + 1} full-canvas layers. Keep every element at its exact original position, size and appearance.`,
      'Layer 0 — Background: everything except the elements below, with them removed and the space behind them filled in naturally, continuing colors, textures, panels and the scene. No loose text on this layer.',
      ...plan.map((l, i) => `Layer ${i + 1} — ${l.name}: ${l.describe}`),
      'Return the layers in this order, one image per layer. Each layer after layer 0 holds only its element, on a transparent background.',
    ].join('\n')
    const r = await nb3(ctx.apiKey, {
      input: [imagePart(splitIn, 'image/jpeg'), { type: 'text', text: prompt }],
      generation_config: { thinking_level: 'minimal' },
      response_format: { type: 'image', aspect_ratio: aspect, image_size: '1K', mime_type: 'image/png' },
    })
    return { plan, r }
  })()
  const [up, { plan, r: split }] = await Promise.all([upscaleCall, splitCall])
  if (split.images.length < 2) throw new Nb3Error('Nano Banana 3 couldn’t pull this design apart. Try again.')

  const hi = up.images[0]?.data ?? lo
  const { width: W, height: H } = await dimensions(hi)
  const N = W * H
  const HI = new Uint8Array(await sharp(hi).removeAlpha().raw().toBuffer())
  const alphaOf = async (img: Buffer) => {
    const a = await sharp(img).resize(W, H, { fit: 'fill' }).ensureAlpha().extractChannel(3).raw().toBuffer()
    const out = new Uint8Array(a.buffer, a.byteOffset, N)
    for (let i = 0; i < N; i++) if (out[i] < ALPHA_EMPTY) out[i] = 0
    return out
  }
  const fgAlpha = await Promise.all(split.images.slice(1).map((im) => alphaOf(im.data)))
  const BG = new Uint8Array(await sharp(split.images[0].data).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer())

  const union = new Uint8Array(N)
  for (const a of fgAlpha) for (let i = 0; i < N; i++) if (a[i] > union[i]) union[i] = a[i]
  const soft = await sharp(Buffer.from(union.buffer), { raw: { width: W, height: H, channels: 1 } }).blur(3).extractChannel(0).raw().toBuffer()
  const bgOut = Buffer.alloc(N * 3)
  for (let i = 0, j = 0; i < N; i++, j += 3) {
    const w = Math.min(1, Math.max(soft[i], union[i]) / 96)
    bgOut[j] = HI[j] + (BG[j] - HI[j]) * w
    bgOut[j + 1] = HI[j + 1] + (BG[j + 1] - HI[j + 1]) * w
    bgOut[j + 2] = HI[j + 2] + (BG[j + 2] - HI[j + 2]) * w
  }

  const crop = centerCrop(W / H, sheetRatio(spec))
  const sw = Math.round(crop.w * W)
  const sh = Math.round(crop.h * H)
  const region = { left: Math.round(crop.x * W), top: Math.round(crop.y * H), width: sw, height: sh }

  const hiJpeg = await printJpeg(await sharp(HI, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer())
  const [rawStored, flatStored, bgStored] = await Promise.all([
    storeImage(hiJpeg, ctx.userId, 'pages'),
    storeImage(await printJpeg(await sharp(hiJpeg).extract(region).toBuffer()), ctx.userId, 'pages'),
    storeImage(await printJpeg(await sharp(bgOut, { raw: { width: W, height: H, channels: 3 } }).extract(region).png().toBuffer()), ctx.userId, 'assets'),
  ])
  const background: Layer = { id: nanoid(8), name: 'Background', kind: 'background', url: bgStored.url, box: { x: 0, y: 0, w: 1, h: 1 }, edits: 0 }

  const pieces = await Promise.all(
    fgAlpha.map(async (a, k): Promise<Layer | null> => {
      const rgba = Buffer.alloc(N * 4)
      for (let i = 0, j = 0, q = 0; i < N; i++, j += 3, q += 4) {
        if (!a[i]) continue
        rgba[q] = HI[j]
        rgba[q + 1] = HI[j + 1]
        rgba[q + 2] = HI[j + 2]
        rgba[q + 3] = a[i]
      }
      const full = await sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).extract(region).png().toBuffer()
      const piece = await trimToLayer(full, sw, sh, ctx.userId)
      const planned = plan[k]
      return piece ? { id: nanoid(8), name: planned?.name ?? `Piece ${k + 1}`, kind: planned?.kind ?? 'image', url: piece.url, box: piece.box, edits: 0 } : null
    }),
  )
  return {
    layers: [background, ...pieces.filter((l): l is Layer => !!l)],
    width: sw,
    height: sh,
    rawUrl: rawStored.url,
    flatUrl: flatStored.url,
    cents: up.cents + split.cents,
  }
}

// ---------------------------------------------------------------------------
// Editing one layer
// ---------------------------------------------------------------------------

function editPrompt(kind: LayerKind, instruction: string, brief: string): string {
  const about = brief ? ` (the design: ${brief.slice(0, 300)})` : ''
  switch (kind) {
    case 'words':
      return `This is the words layer of a print design, on a transparent background. Change it: ${instruction}
Keep the exact typefaces, weights, colors, sizes, letter spacing, alignment and any curve or effect. Change only the letters that need to change; every other letter stays identical. If the new words are longer, fit them in the same style. Keep the background fully transparent.`
    case 'mark':
      return `This is the logo from a print design${about}, on a transparent background. ${instruction}
Keep its position and scale. Keep the background fully transparent.`
    default:
      return `This is one picture from a print design${about}, isolated on a transparent background. ${instruction}
Keep the same position, scale, outline shape, lighting and photographic style, so it sits in the design exactly as the old one did. Keep the background fully transparent.`
  }
}

/** Redraw one foreground layer. Returns the new image and where it now sits on the sheet. */
export async function editLayer(
  ctx: LayerCtx,
  layer: Pick<Layer, 'url' | 'box' | 'kind'>,
  sheet: { width: number; height: number },
  instruction: string,
  brief: string,
): Promise<{ url: string; box: FracBox; cents: number }> {
  const img = await fetchOwnImage(layer.url)
  const { width: w, height: h } = await dimensions(img)
  // Room to grow: longer words need width; a new picture may need a little of both.
  let pw = w * (layer.kind === 'words' ? 1.5 : 1.3)
  let ph = h * (layer.kind === 'words' ? 1.4 : 1.3)
  const aspect = nearestNb3Ratio(pw / ph)
  const r0 = ratioOf(aspect)
  if (pw / ph < r0) pw = ph * r0
  else ph = pw / r0
  const PW = Math.round(pw)
  const PH = Math.round(ph)
  const padL = Math.round((PW - w) / 2)
  const padT = Math.round((PH - h) / 2)
  const padded = await sharp(img)
    .ensureAlpha()
    .extend({ left: padL, right: PW - w - padL, top: padT, bottom: PH - h - padT, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()

  const r = await nb3(ctx.apiKey, {
    input: [imagePart(padded, 'image/png'), { type: 'text', text: editPrompt(layer.kind, instruction, brief) }],
    response_format: { type: 'image', aspect_ratio: aspect, image_size: PW * PH > 1.2e6 ? '2K' : '1K', mime_type: 'image/png', background: 'transparent' },
  })
  const out = r.images[0]
  if (!out) throw new Nb3Error(r.text ? `Nano Banana 3 didn’t redraw it: ${r.text.slice(0, 200)}` : 'Nano Banana 3 returned nothing. Try again.')
  const full = await cleanAlpha(await sharp(out.data).resize(PW, PH, { fit: 'fill' }).png().toBuffer())
  const b = await alphaBounds(full)
  if (!b) throw new Nb3Error('That came back empty. Try saying it another way.')
  const piece = await sharp(full).extract(b).png().toBuffer()

  // The stored image may have been scaled on the sheet since the split; map through that.
  const sx = (layer.box.w * sheet.width) / w
  const sy = (layer.box.h * sheet.height) / h
  const box: FracBox = {
    x: layer.box.x + ((b.left - padL) * sx) / sheet.width,
    y: layer.box.y + ((b.top - padT) * sy) / sheet.height,
    w: (b.width * sx) / sheet.width,
    h: (b.height * sy) / sheet.height,
  }
  return { url: await storePng(piece, ctx.userId), box, cents: r.cents }
}

/** Repaint the background only. The open areas stay open, because the layers above need them. */
/**
 * Repaint the background only. The open areas stay open, because the layers above need
 * them. The model also sees the finished design, because the words above can't change
 * with it: a navy background under dark brown type has to keep a light panel behind
 * the type, and only the full picture shows that.
 */
export async function restyleBackground(
  ctx: LayerCtx,
  url: string,
  instruction: string,
  brief: string,
  reference?: { layers: Layer[]; sheet: { width: number; height: number } },
): Promise<{ url: string; cents: number }> {
  const img = await fetchOwnImage(url)
  const { width, height } = await dimensions(img)
  const prep = await prepareEdit(img, 'google', 'print')
  const fg = reference?.layers.filter((l) => l.kind !== 'background' && !l.hidden) ?? []
  const prompt = `Image 1 is the background layer of a print design${brief ? ` (${brief.slice(0, 300)})` : ''}. Its words, pictures and logo live on separate layers above it, so the open areas must stay open. ${instruction}
Keep the overall composition and the open areas where they are. No text, letters, numbers, logos or main subjects anywhere.${
    fg.length
      ? `
Image 2 is the finished design with every layer in place, for reference only. Those words and pictures will sit on your new background unchanged, in their current colors, so they must stay easy to read: where the type is dark, keep the area behind it light (a panel, a band, a softer tone), and where it is light, keep it dark.`
      : ''
  }`
  const input: Parameters<typeof imagePart>[0][] = [await sharp(prep.input).jpeg({ quality: 92 }).toBuffer()]
  if (fg.length && reference) {
    const flat = await flattenLayers(reference.layers, reference.sheet.width, reference.sheet.height)
    input.push(await sharp(flat).resize({ width: 1200, height: 1200, fit: 'inside' }).flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer())
  }
  const r = await nb3(ctx.apiKey, {
    input: [...input.map((b, i) => [{ type: 'text' as const, text: `Image ${i + 1}:` }, imagePart(b, 'image/jpeg')]).flat(), { type: 'text', text: prompt }],
    response_format: { type: 'image', aspect_ratio: prep.frame.aspect, image_size: prep.frame.tier === '1K' ? '1K' : '2K', mime_type: 'image/jpeg', background: 'opaque' },
  })
  const out = r.images[0]
  if (!out) throw new Nb3Error('Nano Banana 3 returned nothing. Try again.')
  const restored = await restoreEdit(out.data, prep, { width, height })
  return { url: (await storeImage(await printJpeg(restored), ctx.userId, 'assets')).url, cents: r.cents }
}

/** A new element, drawn on its own with real transparency, placed in the middle of the sheet. */
export async function addElement(ctx: LayerCtx, prompt: string, sheet: { width: number; height: number }): Promise<{ layer: Layer; cents: number }> {
  const r = await nb3(ctx.apiKey, {
    input: `${prompt}\n\nA single isolated element for a print design, centered on the canvas, nothing else.`,
    response_format: { type: 'image', aspect_ratio: '1:1', image_size: '1K', mime_type: 'image/png', background: 'transparent' },
  })
  const out = r.images[0]
  if (!out) throw new Nb3Error('Nano Banana 3 returned nothing. Try again.')
  const clean = await cleanAlpha(out.data)
  const b = await alphaBounds(clean)
  if (!b) throw new Nb3Error('That came back empty. Try describing it another way.')
  const piece = await sharp(clean).extract(b).png().toBuffer()
  let wPx = sheet.width * 0.4
  let hPx = (wPx * b.height) / b.width
  if (hPx > sheet.height * 0.5) {
    hPx = sheet.height * 0.5
    wPx = (hPx * b.width) / b.height
  }
  const box = { w: wPx / sheet.width, h: hPx / sheet.height, x: 0, y: 0 }
  box.x = (1 - box.w) / 2
  box.y = (1 - box.h) / 2
  const name = prompt.replace(/^(an?|the)\s+/i, '').split(/\s+/).slice(0, 3).join(' ')
  return {
    layer: { id: nanoid(8), name: name.charAt(0).toUpperCase() + name.slice(1), kind: 'image', url: await storePng(piece, ctx.userId), box, edits: 0 },
    cents: r.cents,
  }
}

// ---------------------------------------------------------------------------
// The set: same pieces, another product
// ---------------------------------------------------------------------------

type Px = { x: number; y: number; w: number; h: number }

/** Stack pieces top to bottom inside a column, in their original order, as big as fits. */
function stack(pieces: { l: Layer; a: number }[], col: Px, from: { width: number }): Map<string, Px> {
  const out = new Map<string, Px>()
  if (!pieces.length) return out
  const widest = Math.max(...pieces.map((p) => p.l.box.w * from.width))
  const sized = pieces.map((p) => {
    const w = col.w * ((p.l.box.w * from.width) / widest)
    return { ...p, w, h: w / p.a }
  })
  const gap = col.h * 0.035
  const gaps = gap * (sized.length - 1)
  const total = sized.reduce((n, p) => n + p.h, 0)
  const k = Math.min(1, (col.h - gaps) / total)
  let y = col.y + (col.h - (total * k + gaps)) / 2
  for (const p of sized) {
    const w = p.w * k
    const h = p.h * k
    out.set(p.l.id, { x: col.x + (col.w - w) / 2, y, w, h })
    y += h + gap
  }
  return out
}

/**
 * The same pieces, laid out for another sheet. Close in shape: every piece keeps its
 * place. A real change of shape (portrait flyer → landscape postcard): the main picture
 * takes one side and the rest stack on the other, or everything stacks in one column.
 * Deterministic on purpose — nothing overlaps, and the person drags from there.
 */
function layoutFor(layers: Layer[], from: { width: number; height: number }, to: { width: number; height: number }): Map<string, FracBox> {
  const fg = layers.filter((l) => l.kind !== 'background')
  const result = new Map<string, FracBox>()
  const frac = (p: Px): FracBox => ({ x: p.x / to.width, y: p.y / to.height, w: p.w / to.width, h: p.h / to.height })
  const fromRatio = from.width / from.height
  const toRatio = to.width / to.height

  if (Math.abs(Math.log(toRatio / fromRatio)) < 0.2) {
    const scale = Math.min(to.width / from.width, to.height / from.height)
    for (const l of fg) {
      const w = l.box.w * from.width * scale
      const h = l.box.h * from.height * scale
      const cx = (l.box.x + l.box.w / 2) * to.width
      const cy = (l.box.y + l.box.h / 2) * to.height
      result.set(l.id, frac({ x: cx - w / 2, y: cy - h / 2, w, h }))
    }
    return result
  }

  const m = Math.min(to.width, to.height) * 0.08
  const pieces = fg
    .map((l) => ({ l, a: (l.box.w * from.width) / (l.box.h * from.height) }))
    .sort((p, q) => p.l.box.y + p.l.box.h / 2 - (q.l.box.y + q.l.box.h / 2))
  const pictures = pieces.filter((p) => p.l.kind === 'image').sort((p, q) => q.l.box.w * q.l.box.h - p.l.box.w * p.l.box.h)
  const main = pictures[0] && pictures[0].l.box.w * pictures[0].l.box.h > 0.12 ? pictures[0] : null

  if (main && toRatio > 1.2) {
    const half = to.width / 2
    const left: Px = { x: m, y: m, w: half - m * 1.5, h: to.height - 2 * m }
    let w = left.w
    let h = w / main.a
    if (h > left.h) {
      h = left.h
      w = h * main.a
    }
    result.set(main.l.id, frac({ x: left.x + (left.w - w) / 2, y: left.y + (left.h - h) / 2, w, h }))
    const right: Px = { x: half + m * 0.5, y: m, w: half - m * 1.5, h: to.height - 2 * m }
    for (const [id, p] of stack(pieces.filter((p) => p !== main), right, from)) result.set(id, frac(p))
    return result
  }

  for (const [id, p] of stack(pieces, { x: m, y: m, w: to.width - 2 * m, h: to.height - 2 * m }, from)) result.set(id, frac(p))
  return result
}

/**
 * The set: the same pieces on another product. The layout is decided first, then
 * Nano Banana 3 paints a background *around* it — it sees the old background for
 * style and the pieces in their new places, so panels and bands land behind the words
 * instead of in empty space.
 */
export async function refitToProduct(
  ctx: LayerCtx,
  layers: Layer[],
  from: { width: number; height: number },
  toSpec: PrintSpec,
  brief: string,
): Promise<{ layers: Layer[]; width: number; height: number; cents: number }> {
  const bg = layers.find((l) => l.kind === 'background')
  if (!bg) throw new Nb3Error('This design has no background layer to refit.', 400)
  const ratio = sheetRatio(toSpec)
  const aspect = nearestNb3Ratio(ratio)
  // Boxes are fractions, so only the shape matters until the real background arrives.
  const planW = Math.round(Math.sqrt(2.4e6 * ratio))
  const plan = { width: planW, height: Math.round(planW / ratio) }
  const boxes = layoutFor(layers, from, plan)
  const placed = layers.map((l) => (l.kind === 'background' ? l : { ...l, box: boxes.get(l.id) ?? l.box }))

  // The pieces in their new places, on flat gray, centered in the model's frame.
  const pieces = await flattenLayers(placed.filter((l) => l.kind !== 'background'), plan.width, plan.height, '#8a8a8a')
  const frameRatio = ratioOf(aspect)
  const fw = frameRatio >= ratio ? Math.round(plan.height * frameRatio) : plan.width
  const fh = frameRatio >= ratio ? plan.height : Math.round(plan.width / frameRatio)
  const guide = await sharp(pieces)
    .extend({
      left: Math.floor((fw - plan.width) / 2),
      right: Math.ceil((fw - plan.width) / 2),
      top: Math.floor((fh - plan.height) / 2),
      bottom: Math.ceil((fh - plan.height) / 2),
      background: '#8a8a8a',
    })
    .resize({ width: 1400, height: 1400, fit: 'inside' })
    .jpeg({ quality: 86 })
    .toBuffer()
  const oldBg = await sharp(await fetchOwnImage(bg.url)).resize({ width: 1400, height: 1400, fit: 'inside' }).jpeg({ quality: 88 }).toBuffer()

  const prompt = `Paint the background for a ${productLine(toSpec)}${brief ? ` (${brief.slice(0, 300)})` : ''}.
Image 1 is the background from the same design on another product: match its style, colors, textures, materials and decorative framing exactly.
Image 2 shows where the words and pictures will sit on the new product, on flat gray. They are added afterwards, unchanged, so paint only what goes behind and around them: wherever there is dark type, keep a light area behind it, and the reverse; put any panels, bands or frames behind those pieces, never in empty space.
Do not draw the pieces themselves, and no text, letters, logos or photos anywhere. The gray is not part of the design.`
  const r = await nb3(ctx.apiKey, {
    input: [
      { type: 'text', text: 'Image 1:' },
      imagePart(oldBg, 'image/jpeg'),
      { type: 'text', text: 'Image 2:' },
      imagePart(guide, 'image/jpeg'),
      { type: 'text', text: prompt },
    ],
    response_format: { type: 'image', aspect_ratio: aspect, image_size: '2K', mime_type: 'image/jpeg', background: 'opaque' },
  })
  const out = r.images[0]
  if (!out) throw new Nb3Error('Nano Banana 3 returned nothing. Try again.')
  const sheet = await cropToSheet(out.data, toSpec)
  const stored = await storeImage(await printJpeg(sheet.buffer), ctx.userId, 'assets')
  const next = placed.map((l) => (l.kind === 'background' ? { ...l, id: nanoid(8), url: stored.url, box: { x: 0, y: 0, w: 1, h: 1 }, edits: 0 } : l))
  return { layers: next, width: sheet.width, height: sheet.height, cents: r.cents }
}

// ---------------------------------------------------------------------------
// Print file
// ---------------------------------------------------------------------------

/** Flatten the visible layers at sheet size. Pieces dragged past the edge are clipped. */
export async function flattenLayers(layers: Layer[], width: number, height: number, base = '#ffffff'): Promise<Buffer> {
  const overlays: sharp.OverlayOptions[] = []
  for (const l of layers) {
    if (l.hidden) continue
    const left = Math.round(l.box.x * width)
    const top = Math.round(l.box.y * height)
    const w = Math.max(1, Math.round(l.box.w * width))
    const h = Math.max(1, Math.round(l.box.h * height))
    const x0 = Math.max(0, left)
    const y0 = Math.max(0, top)
    const x1 = Math.min(width, left + w)
    const y1 = Math.min(height, top + h)
    if (x1 <= x0 || y1 <= y0) continue
    const resized = await sharp(await fetchOwnImage(l.url)).ensureAlpha().resize(w, h, { fit: 'fill' }).png().toBuffer()
    const visible = await sharp(resized).extract({ left: x0 - left, top: y0 - top, width: x1 - x0, height: y1 - y0 }).png().toBuffer()
    overlays.push({ input: visible, left: x0, top: y0 })
  }
  return sharp({ create: { width, height, channels: 4, background: base } }).composite(overlays).png().toBuffer()
}

/**
 * The print file: layers flattened, then Nano Banana 3's upscale task (no prompt — it
 * only adds resolution) to reach 300 DPI. 4K covers cards and flyers; posters and signs
 * go to 8K, which needs a 2K-class input, which a split always is.
 */
export async function printFile(ctx: LayerCtx, layers: Layer[], sheet: { width: number; height: number }, spec: PrintSpec) {
  const flat = await flattenLayers(layers, sheet.width, sheet.height)
  const inches = bleedSize(spec)
  const targetW = Math.round(inches.w * 300)
  let image = flat
  let cents = 0
  let upscaled: '4K' | '8K' | null = null
  if (sheet.width < targetW * 0.97) {
    const longSide = Math.max(sheet.width, sheet.height)
    const factor4k = 4096 / longSide
    upscaled = sheet.width * factor4k >= targetW * 0.97 ? '4K' : '8K'
    const r = await nb3(ctx.apiKey, {
      input: [imagePart(await sharp(flat).flatten({ background: '#ffffff' }).jpeg({ quality: 95 }).toBuffer(), 'image/jpeg')],
      generation_config: { image_config: { task: 'upscale' } },
      response_format: { type: 'image', image_size: upscaled, mime_type: 'image/jpeg' },
    })
    if (r.images[0]) {
      image = r.images[0].data
      cents = r.cents
    } else upscaled = null
  }
  // Exactly the sheet's ratio, and no more than 300 DPI: more only makes the file heavier.
  const meta = await dimensions(image)
  const outW = Math.min(meta.width, targetW)
  const outH = Math.round((outW * sheet.height) / sheet.width)
  const final = await printJpeg(sharp(image).resize(outW, outH, { fit: 'fill' }))
  const stored = await storeImage(final, ctx.userId, 'pages')
  return { url: stored.url, width: stored.width, height: stored.height, dpi: Math.round(stored.width / inches.w), upscaled, cents }
}

// ---------------------------------------------------------------------------
// Live type: SVG with real <text>
// ---------------------------------------------------------------------------

/**
 * The SVG is shown through <img> (inert) and parsed with DOMParser (inert), but a
 * downloaded file opened on its own is a live document, so it is cleaned here first.
 */
export function sanitizeSvg(svg: string): string {
  let s = svg
    .replace(/<\?xml[^>]*>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<(iframe|embed|object)[\s\S]*?(<\/\1\s*>|\/>)/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/@import[^;]*;/gi, '')
  // Links may only point inside the document or at embedded images.
  s = s.replace(/((?:xlink:)?href\s*=\s*)("|')(?!data:image\/(?:png|jpeg|webp|gif);|#)[^"']*\2/gi, '$1$2#$2')
  return s.trim()
}

const GENERIC_FONTS = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|georgia|arial|helvetica|times|times new roman|courier|courier new|verdana|inherit)$/i

function fontFamilies(svg: string): Map<string, Set<string>> {
  const fams = new Map<string, Set<string>>()
  const re = /<(?:text|tspan)\b[^>]*>/gi
  for (const m of svg.match(re) ?? []) {
    const fam = /font-family\s*=\s*"([^"]+)"/i.exec(m)?.[1] ?? /font-family\s*=\s*'([^']+)'/i.exec(m)?.[1]
    if (!fam) continue
    const first = fam.replace(/&apos;|&quot;|['"]/g, '').split(',')[0].trim()
    if (!first || GENERIC_FONTS.test(first)) continue
    const weight = /font-weight\s*=\s*"(\d+)"/i.exec(m)?.[1] ?? (/font-weight\s*=\s*"bold"/i.test(m) ? '700' : '400')
    const italic = /font-style\s*=\s*"italic"/i.test(m) ? '1' : '0'
    if (!fams.has(first)) fams.set(first, new Set())
    fams.get(first)!.add(`${italic},${weight}`)
  }
  return fams
}

/**
 * An SVG shown as an image can't load web fonts, so the faces it names are fetched from
 * Google Fonts and embedded (Latin subset only). Only font names leave the server.
 */
async function inlineFonts(svg: string): Promise<string> {
  const fams = fontFamilies(svg)
  if (!fams.size) return svg
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
  const faces: string[] = []
  await Promise.all(
    [...fams.entries()].slice(0, 4).map(async ([family, variants]) => {
      const combos = [...variants].sort().join(';')
      const urls = [
        `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:ital,wght@${combos}&display=block`,
        `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}&display=block`,
      ]
      for (const url of urls) {
        const css = await fetch(url, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(8000) })
          .then((r) => (r.ok ? r.text() : null))
          .catch(() => null)
        if (!css) continue
        const blocks = css.split(/(?=\/\*\s*[a-z-]+\s*\*\/)/i).filter((b) => /\/\*\s*latin\s*\*\//i.test(b))
        for (const block of blocks.length ? blocks : [css]) {
          const face = /@font-face\s*{[^}]*}/i.exec(block)?.[0]
          const src = face && /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/i.exec(face)?.[1]
          if (!face || !src) continue
          const font = await fetch(src, { signal: AbortSignal.timeout(8000) })
            .then((r) => (r.ok ? r.arrayBuffer() : null))
            .catch(() => null)
          if (!font) continue
          faces.push(face.replace(/src:[^;]+;/i, `src: url(data:font/woff2;base64,${Buffer.from(font).toString('base64')}) format('woff2');`).replace(/unicode-range:[^;]+;/i, ''))
        }
        break
      }
    }),
  )
  if (!faces.length) return svg
  return svg.replace(/<svg\b[^>]*>/i, (open) => `${open}<style>${faces.join('\n')}</style>`)
}

/**
 * Embedded rasters shrunk to what a print needs at the SVG's size: the SVG is kept in
 * the browser, and Nano Banana 3 embeds its photos as full-size PNG (one was 12 MB).
 * Opaque images become JPEG; ones with real transparency stay PNG, only smaller —
 * not WebP, which Illustrator can't open, and that's where a printer takes an SVG.
 */
async function slimRasters(svg: string): Promise<string> {
  const re = /data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)/g
  const found = [...svg.matchAll(re)].filter((m) => m[1].length > 400_000)
  let out = svg
  for (const m of found) {
    const buf = Buffer.from(m[1], 'base64')
    const img = sharp(buf).resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
    const stats = await sharp(buf).stats().catch(() => null)
    if (!stats) continue
    const opaque = stats.channels.length < 4 || stats.channels[3].min === 255
    const slim = opaque
      ? `data:image/jpeg;base64,${(await img.flatten({ background: '#ffffff' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer()).toString('base64')}`
      : `data:image/png;base64,${(await img.png({ compressionLevel: 9, palette: false }).toBuffer()).toString('base64')}`
    if (slim.length < m[0].length) out = out.replace(m[0], slim)
  }
  return out
}

export async function liveType(ctx: LayerCtx, spec: PrintSpec, idea: Pick<Idea, 'concept' | 'words'>): Promise<{ svg: string; width: number; height: number; cents: number }> {
  const aspect = nearestNb3Ratio(sheetRatio(spec))
  const prompt = [
    `As layered SVG: ${idea.concept}`,
    `The only words on it: ${idea.words}. Spell them exactly.`,
    FLAT,
    marginLine(spec, aspect),
    'Every word must be live SVG <text> in a named Google Font. Photos and illustrations may be embedded images; the background, frames and ornaments should be vector where you can.',
  ].join('\n\n')
  const r = await nb3(ctx.apiKey, {
    input: prompt,
    response_modalities: ['text', 'image'],
    generation_config: { image_config: { task: 'svg_layering' }, thinking_level: 'medium' },
    response_format: { type: 'image', aspect_ratio: aspect, image_size: '2K' },
  })
  return { ...(await finishSvg(r)), cents: r.cents }
}

async function finishSvg(r: { images: { data: Buffer; mime: string }[] }): Promise<{ svg: string; width: number; height: number }> {
  const svgPart = r.images.find((i) => i.mime.includes('svg'))
  if (!svgPart) throw new Nb3Error('Nano Banana 3 didn’t return an SVG this time. Try again.')
  let svg = sanitizeSvg(svgPart.data.toString('utf8'))
  if (!/viewBox=/i.test(svg)) {
    const w = /<svg\b[^>]*\swidth="([\d.]+)/i.exec(svg)?.[1]
    const h = /<svg\b[^>]*\sheight="([\d.]+)/i.exec(svg)?.[1]
    if (w && h) svg = svg.replace(/<svg\b/i, `<svg viewBox="0 0 ${w} ${h}"`)
  }
  svg = await slimRasters(await inlineFonts(svg))
  const vb = /viewBox="\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg)
  return { svg, width: vb ? Number(vb[1]) : 1000, height: vb ? Number(vb[2]) : 1000 }
}

// ---------------------------------------------------------------------------
// Modes: lift, paint, talk, live type
//
// Each is one documented Nano Banana 3 capability, used on a design that stays whole
// until you point at part of it — the opposite of splitting everything up front.
// ---------------------------------------------------------------------------

/** The chosen idea cropped to the sheet, as a single background layer. Nothing is split yet. */
export async function begin(ctx: LayerCtx, ideaUrl: string, spec: PrintSpec) {
  const raw = await fetchOwnImage(ideaUrl)
  const sheet = await cropToSheet(raw, spec)
  const stored = sheet.cropped ? await storeImage(await printJpeg(sheet.buffer), ctx.userId, 'pages') : { url: ideaUrl }
  const background: Layer = { id: nanoid(8), name: 'Design', kind: 'background', url: stored.url, box: { x: 0, y: 0, w: 1, h: 1 }, edits: 0 }
  return { layers: [background], width: sheet.width, height: sheet.height, flatUrl: stored.url, cents: 0 }
}

const NAME_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    nothing: { type: Type.BOOLEAN, description: 'True if the circle is on plain background — a surface, sky, a flat color, empty space — with no distinct thing to pick up.' },
    name: { type: Type.STRING },
    kind: { type: Type.STRING, enum: ['image', 'words', 'mark'] },
    whole: { type: Type.STRING },
    box_2d: { type: Type.ARRAY, items: { type: Type.INTEGER }, description: '[ymin, xmin, ymax, xmax] of that whole thing, 0–1000, including its shadow.' },
  },
  required: ['nothing', 'name', 'kind', 'whole', 'box_2d'],
}

/**
 * Tap to lift. The model is shown the design twice — clean, and with a red ring where
 * the person tapped, the documented way to point at something — and asked for the
 * design with that whole thing removed and the space filled in. The piece is then
 * whatever changed around the tap: its outline is measured, not drawn, so it lines up
 * exactly, keeps its own pixels, and brings its shadow along. (Asking for a cut-out as
 * well was tried: the two calls disagreed about what the thing was, and the cut-out
 * sat a few pixels off, leaving ghosts.)
 */
export async function lift(ctx: LayerCtx, backgroundUrl: string, point: { x: number; y: number }, sheet: { width: number; height: number }) {
  const src = await fetchOwnImage(backgroundUrl)
  const W = sheet.width
  const H = sheet.height
  const design = await sharp(src).resize(W, H, { fit: 'fill' }).removeAlpha().png().toBuffer()
  const ringR = Math.round(Math.min(W, H) * 0.045)
  const ring = Buffer.from(
    `<svg width="${W}" height="${H}"><circle cx="${Math.round(point.x * W)}" cy="${Math.round(point.y * H)}" r="${ringR}" fill="none" stroke="#ff0000" stroke-width="${Math.max(4, Math.round(W / 160))}"/></svg>`,
  )
  const clean = await sharp(design).jpeg({ quality: 92 }).toBuffer()
  const marked = await sharp(design).composite([{ input: ring }]).jpeg({ quality: 92 }).toBuffer()

  // Name it first: the whole thing the tap is on, as a person would pick it up.
  const named = await geminiJson<{ nothing: boolean; name: string; kind: 'image' | 'words' | 'mark'; whole: string; box_2d?: number[] }>(
    ctx.apiKey,
    [
      { inlineData: { mimeType: 'image/jpeg', data: (await sharp(marked).resize({ width: 900 }).jpeg().toBuffer()).toString('base64') } },
      {
        text: 'Someone tapped inside the red circle to pick up one thing in this design. What whole thing did they mean — the complete object as a person would pick it up (a cup with its saucer and contents, not the coffee; a whole line or block of text, not one word)? name: 1–3 plain words. whole: one sentence describing exactly that thing and where it is. kind: words for text, mark for a logo, image for anything else. Never the whole photo or the whole page: if the circle sits on plain background with no distinct thing, set nothing to true.',
      },
    ],
    NAME_SCHEMA,
  ).catch(() => ({ nothing: false, name: 'Piece', kind: 'image' as const, whole: 'the thing circled in red', box_2d: undefined as number[] | undefined }))
  if (named.nothing) throw new Nb3Error('That’s the page itself. Tap right on a thing — a picture, a word, the logo.', 422)
  const what = named.whole || named.name

  const filled = await nb3(ctx.apiKey, {
    input: [
      { type: 'text', text: 'Image 1 (clean):' },
      imagePart(clean, 'image/jpeg'),
      { type: 'text', text: 'Image 2 (one thing circled in red):' },
      imagePart(marked, 'image/jpeg'),
      {
        type: 'text',
        text: `Return Image 1 with this removed: ${what} (circled in Image 2) — the whole thing, with its shadow. Fill the space it leaves naturally, continuing what is around and behind it. Leave no trace: no outline, no faint copy, no pale patch. Everything else stays exactly as it is, pixel for pixel. No red circle.`,
      },
    ],
    generation_config: { thinking_level: 'medium' },
    response_format: { type: 'image', aspect_ratio: nearestNb3Ratio(W / H), image_size: '2K', mime_type: 'image/png', background: 'opaque' },
  }, undefined, { stallMs: 120_000 })
  const fillImg = filled.images[0]
  if (!fillImg) throw new Nb3Error('Couldn’t lift that. Try again.')

  const N = W * H
  const D = new Uint8Array(await sharp(design).raw().toBuffer())
  const F = new Uint8Array(await sharp(fillImg.data).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer())
  const diff = new Uint8Array(N)
  for (let i = 0, j = 0; i < N; i++, j += 3) diff[i] = Math.max(Math.abs(D[j] - F[j]), Math.abs(D[j + 1] - F[j + 1]), Math.abs(D[j + 2] - F[j + 2]))

  // Group what changed into regions — letters of a line merge, specks don't — at a
  // quarter size, and keep the region under the tap.
  const q = 4
  const w4 = Math.ceil(W / q)
  const h4 = Math.ceil(H / q)
  const changed = new Uint8Array(N)
  for (let i = 0; i < N; i++) changed[i] = diff[i] > 28 ? 255 : 0
  const merged = new Uint8Array(
    await sharp(Buffer.from(changed.buffer), { raw: { width: W, height: H, channels: 1 } })
      .resize(w4, h4, { fit: 'fill' })
      // Words merge across the gaps between them; pictures only across hairlines.
      .blur(Math.max(1, w4 * (named.kind === 'words' ? 0.018 : 0.006)))
      .threshold(named.kind === 'words' ? 20 : 36)
      .extractChannel(0)
      .raw()
      .toBuffer(),
  )
  if (merged.length !== w4 * h4) throw new Nb3Error('Couldn’t measure that piece. Try again.')
  const tx = Math.min(w4 - 1, Math.round((point.x * W) / q))
  const ty = Math.min(h4 - 1, Math.round((point.y * H) / q))
  const reach = Math.round((ringR * 1.6) / q)
  let seed = -1
  let best = Infinity
  for (let y = Math.max(0, ty - reach); y <= Math.min(h4 - 1, ty + reach); y++) {
    for (let x = Math.max(0, tx - reach); x <= Math.min(w4 - 1, tx + reach); x++) {
      const dd = (x - tx) ** 2 + (y - ty) ** 2
      if (merged[y * w4 + x] && dd < best && dd <= reach * reach) {
        best = dd
        seed = y * w4 + x
      }
    }
  }
  if (seed < 0) throw new Nb3Error('Nano Banana 3 didn’t take anything off there. Try again, or tap right in the middle of it.')
  // The fill sometimes nudges things it wasn't asked about; only changes inside the
  // named thing's box (with a margin) count as the piece.
  const b = named.box_2d && named.box_2d.length === 4 ? named.box_2d.map((v) => Math.max(0, Math.min(1000, Number(v) || 0)) / 1000) : null
  const m = 0.012
  const inBox = b && b[2] > b[0] && b[3] > b[1]
    ? (k: number) => {
        const x = (k % w4) / w4
        const y = Math.floor(k / w4) / h4
        return x >= b[1] - m && x <= b[3] + m && y >= b[0] - m && y <= b[2] + m
      }
    : () => true
  const region = new Uint8Array(w4 * h4)
  const stack = [seed]
  region[seed] = 255
  while (stack.length) {
    const k = stack.pop()!
    const x = k % w4
    const y = (k - x) / w4
    for (const n of [x > 0 ? k - 1 : -1, x < w4 - 1 ? k + 1 : -1, y > 0 ? k - w4 : -1, y < h4 - 1 ? k + w4 : -1]) {
      if (n >= 0 && merged[n] && !region[n] && inBox(n)) {
        region[n] = 255
        stack.push(n)
      }
    }
  }
  const near = await sharp(Buffer.from(region.buffer), { raw: { width: w4, height: h4, channels: 1 } }).resize(W, H, { fit: 'fill' }).blur(2).extractChannel(0).raw().toBuffer()

  // A texture the fill redrew (marble, paper grain) differs in scattered specks; the
  // piece itself differs solidly. Keep only the solid part, with a hair of soft edge.
  const solid = new Uint8Array(
    await sharp(Buffer.from(changed.buffer), { raw: { width: W, height: H, channels: 1 } }).blur(1.5).threshold(150).blur(1).threshold(25).extractChannel(0).raw().toBuffer(),
  )
  const alpha = new Uint8Array(N)
  let count = 0
  for (let i = 0; i < N; i++) {
    if (near[i] < 40 || !solid[i]) continue
    alpha[i] = Math.min(255, Math.max(0, (diff[i] - 12) * 8))
    if (alpha[i] >= ALPHA_EMPTY) count++
  }
  // Close the holes where the piece matched what's behind it (a white saucer on pale
  // marble barely differs from the fill), so it lifts solid.
  const holes = new Uint8Array(N)
  for (let i = 0; i < N; i++) holes[i] = alpha[i] >= ALPHA_EMPTY ? 255 : 0
  const closed = await sharp(Buffer.from(holes.buffer), { raw: { width: W, height: H, channels: 1 } }).blur(Math.max(2, W / 300)).threshold(110).extractChannel(0).raw().toBuffer()
  for (let i = 0; i < N; i++) if (closed[i] && near[i] >= 40 && alpha[i] < 255) alpha[i] = Math.max(alpha[i], holes[i] ? alpha[i] : 255)
  count = 0
  for (let i = 0; i < N; i++) if (alpha[i] >= ALPHA_EMPTY) count++
  if (count < 400) throw new Nb3Error('Couldn’t find a separate thing there. Tap right on it.')
  if (count > N * 0.6) throw new Nb3Error('That came off as nearly the whole page. Tap right on one thing.')
  const rgba = Buffer.alloc(N * 4)
  for (let i = 0, j = 0, p = 0; i < N; i++, j += 3, p += 4) {
    if (alpha[i] < ALPHA_EMPTY) continue
    rgba[p] = D[j]
    rgba[p + 1] = D[j + 1]
    rgba[p + 2] = D[j + 2]
    rgba[p + 3] = alpha[i]
  }
  const piece = await trimToLayer(await sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer(), W, H, ctx.userId)
  if (!piece) throw new Nb3Error('Couldn’t find a separate thing there. Tap right on it.')

  // New background: the filled-in page over the lifted region, the design itself
  // everywhere else — so nothing away from the tap can change.
  const bg = Buffer.alloc(N * 3)
  for (let i = 0, j = 0; i < N; i++, j += 3) {
    const w = near[i] / 255
    bg[j] = D[j] + (F[j] - D[j]) * w
    bg[j + 1] = D[j + 1] + (F[j + 1] - D[j + 1]) * w
    bg[j + 2] = D[j + 2] + (F[j + 2] - D[j + 2]) * w
  }
  const bgUrl = (await storeImage(await printJpeg(await sharp(bg, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()), ctx.userId, 'assets')).url
  const layer: Layer = { id: nanoid(8), name: named.name.slice(0, 40) || 'Piece', kind: named.kind, url: piece.url, box: piece.box, edits: 0 }
  return { layer, backgroundUrl: bgUrl, cents: filled.cents }
}

/**
 * Paint to change: Nano Banana 3's hard mask. White in the mask may change, black may
 * not. The model honors it, and the result is composited through the same mask again
 * anyway, so outside the painted area the design is the same pixels, guaranteed.
 */
export async function paint(ctx: LayerCtx, backgroundUrl: string, mask: Buffer, instruction: string, sheet: { width: number; height: number }) {
  const src = await fetchOwnImage(backgroundUrl)
  // The model's base image must sit between 512 px and its 2K budget.
  const scale = Math.min(1, 2048 / Math.max(sheet.width, sheet.height))
  const w = Math.round(sheet.width * scale)
  const h = Math.round(sheet.height * scale)
  const base = await sharp(src).resize(w, h, { fit: 'fill' }).removeAlpha().png().toBuffer()
  const m = await sharp(mask).resize(w, h, { fit: 'fill' }).greyscale().threshold(128).png().toBuffer()
  const r = await nb3(ctx.apiKey, {
    input: [
      { type: 'image', mime_type: 'image/png', data: base.toString('base64'), annotations: [{ type: 'image_metadata', reference_type: 'base_image' }] },
      { type: 'image', mime_type: 'image/png', data: m.toString('base64'), annotations: [{ type: 'image_metadata', reference_type: 'mask' }] },
      { type: 'text', text: `${instruction}\n\nChange only the masked area; make it sit naturally in the rest of the design, matching its light, color and style.` },
    ],
    response_modalities: ['text', 'image'],
    generation_config: { thinking_level: 'medium' },
    response_format: { type: 'image', image_size: '2K', mime_type: 'image/png' },
  }, undefined, { stallMs: 120_000 })
  const out = r.images[0]
  if (!out) throw new Nb3Error(r.text ? `Nano Banana 3 didn’t paint: ${r.text.slice(0, 160)}` : 'Nano Banana 3 returned nothing. Try again.')
  const W = sheet.width
  const H = sheet.height
  const original = await sharp(src).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const painted = await sharp(out.data).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const feather = await sharp(mask).resize(W, H, { fit: 'fill' }).greyscale().threshold(128).blur(2).extractChannel(0).raw().toBuffer()
  const res = Buffer.alloc(W * H * 3)
  for (let i = 0, j = 0; i < W * H; i++, j += 3) {
    const a = feather[i] / 255
    res[j] = original[j] + (painted[j] - original[j]) * a
    res[j + 1] = original[j + 1] + (painted[j + 1] - original[j + 1]) * a
    res[j + 2] = original[j + 2] + (painted[j + 2] - original[j + 2]) * a
  }
  const url = (await storeImage(await printJpeg(await sharp(res, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()), ctx.userId, 'assets')).url
  return { url, cents: r.cents }
}

/**
 * Talk: a conversation with the design. Each turn continues the last through
 * `previous_interaction_id`, so the model still has the image and every earlier
 * request and the design doesn't drift turn by turn. If the chain can't be continued
 * (it expired, or the design was changed some other way), the current design is sent
 * fresh and a new chain starts.
 */
export async function talk(
  ctx: LayerCtx,
  args: { layers: Layer[]; sheet: { width: number; height: number }; previousId: string | null; instruction: string },
) {
  const { sheet } = args
  const aspect = nearestNb3Ratio(sheet.width / sheet.height)
  const text = `${args.instruction}\n\nChange only what this asks for. Keep every other element of the design exactly as it is.`
  const fmt = { type: 'image' as const, aspect_ratio: aspect, image_size: '2K' as const, mime_type: 'image/jpeg' as const }
  let r: Nb3Result | null = null
  let continued = false
  if (args.previousId) {
    r = await nb3(ctx.apiKey, { input: text, previous_interaction_id: args.previousId, response_format: fmt }).catch(() => null)
    continued = !!r?.images[0]
  }
  if (!continued) {
    const flat = await flattenLayers(args.layers, sheet.width, sheet.height)
    const input = await sharp(flat).resize({ width: 2048, height: 2048, fit: 'inside' }).jpeg({ quality: 93 }).toBuffer()
    r = await nb3(ctx.apiKey, { input: [imagePart(input, 'image/jpeg'), { type: 'text', text }], response_format: fmt })
  }
  const img = r?.images[0]
  if (!r || !img) throw new Nb3Error(r?.text ? `Nano Banana 3 said: ${r.text.slice(0, 200)}` : 'Nano Banana 3 returned nothing. Try again.')
  const fitted = await sharp(img.data).resize(sheet.width, sheet.height, { fit: 'cover' }).png().toBuffer()
  const url = (await storeImage(await printJpeg(fitted), ctx.userId, 'pages')).url
  return { url, id: r.id, continued, cents: r.cents }
}

/** Live type from a finished design: Nano Banana 3 rebuilds it as SVG with every word as real text. */
export async function retype(ctx: LayerCtx, layers: Layer[], sheet: { width: number; height: number }) {
  const flat = await flattenLayers(layers, sheet.width, sheet.height)
  const input = await sharp(flat).resize({ width: 2048, height: 2048, fit: 'inside' }).jpeg({ quality: 93 }).toBuffer()
  const r = await nb3(ctx.apiKey, {
    input: [
      imagePart(input, 'image/jpeg'),
      {
        type: 'text',
        text: 'Recreate this design exactly as layered SVG. Photos and illustrations as embedded images, shapes as vector, and every line of text as live <text> in the closest Google Font, same size, weight, color and position.',
      },
    ],
    response_modalities: ['text', 'image'],
    generation_config: { image_config: { task: 'svg_layering' }, thinking_level: 'medium' },
    response_format: { type: 'image', aspect_ratio: nearestNb3Ratio(sheet.width / sheet.height), image_size: '2K' },
  })
  return { ...(await finishSvg(r)), cents: r.cents }
}
