import sharp from 'sharp'
import { Type, type Schema } from '@google/genai'
import { dimensions, fetchOwnImage, storeImage } from './images'
import { geminiJson } from './understand'
import { Nb3Error, imagePart, nb3, nearestNb3Ratio, type Nb3Part, type Nb3Result } from './nb3'
import { lift, paint, planLayers, retype, type LayerCtx } from './layers'

/**
 * The work behind Canvas (/print/canvas): an infinite board where every Nano Banana 3
 * capability is something you do to an image on it. Every function takes images by
 * URL (our own Cloudinary only, checked by the route) and returns new stored images;
 * the board itself lives in the browser.
 *
 * Prompts go to the model as the person wrote them. Wrapping them in rules was tested
 * and pulled every result toward the same template (see the comment above `ideas()` in
 * layers.ts); references — up to 14 images, labeled by position — are the strongest
 * lever there is, and on a canvas they're just the images you select.
 */

export interface CanvasImage {
  url: string
  width: number
  height: number
  /** The interaction this image came from, so the next edit can continue it. */
  interactionId: string | null
  alpha: boolean
}

const MAX_REFS = 14

async function store(ctx: LayerCtx, data: Buffer, alpha: boolean): Promise<Omit<CanvasImage, 'interactionId'>> {
  const out = alpha ? await sharp(data).png().toBuffer() : await sharp(data).flatten({ background: '#ffffff' }).jpeg({ quality: 93 }).toBuffer()
  const s = await storeImage(out, ctx.userId, 'assets')
  return { url: s.url, width: s.width, height: s.height, alpha }
}

async function forModel(url: string, max = 2048): Promise<{ data: Buffer; mime: string; width: number; height: number }> {
  const raw = await fetchOwnImage(url)
  const meta = await sharp(raw).metadata()
  const alpha = !!meta.hasAlpha
  const s = sharp(raw).resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
  const data = alpha ? await s.png().toBuffer() : await s.jpeg({ quality: 92 }).toBuffer()
  const d = await dimensions(raw)
  return { data, mime: alpha ? 'image/png' : 'image/jpeg', width: d.width, height: d.height }
}

/** Text + labeled images, the documented way to refer to several images by position. */
async function withRefs(prompt: string, refs: string[]): Promise<Nb3Part[] | string> {
  if (!refs.length) return prompt
  const parts: Nb3Part[] = []
  const imgs = await Promise.all(refs.slice(0, MAX_REFS).map((u) => forModel(u, 1600)))
  imgs.forEach((img, i) => {
    parts.push({ type: 'text', text: `Image ${i + 1}:` })
    parts.push(imagePart(img.data, img.mime))
  })
  parts.push({ type: 'text', text: prompt })
  return parts
}

// ---------------------------------------------------------------------------
// Make
// ---------------------------------------------------------------------------

export async function generate(
  ctx: LayerCtx,
  args: { prompt: string; refs: string[]; aspect: string; size: '1K' | '2K'; count: number; transparent: boolean; thinking: 'minimal' | 'medium' | 'high' },
): Promise<{ images: CanvasImage[]; text: string; cents: number }> {
  const input = await withRefs(args.prompt, args.refs)
  const runs = await Promise.all(
    Array.from({ length: Math.max(1, Math.min(4, args.count)) }, () =>
      nb3(ctx.apiKey, {
        input,
        generation_config: { thinking_level: args.thinking },
        response_format: {
          type: 'image',
          aspect_ratio: args.aspect,
          image_size: args.size,
          mime_type: args.transparent ? 'image/png' : 'image/jpeg',
          ...(args.transparent ? { background: 'transparent' as const } : {}),
        },
      }, undefined, { stallMs: 120_000 }).catch((e: unknown) => e as Error),
    ),
  )
  const ok = runs.filter((r): r is Nb3Result => !(r instanceof Error) && r.images.length > 0)
  if (!ok.length) {
    const err = runs.find((r) => r instanceof Error) as Error | undefined
    const said = runs.find((r): r is Nb3Result => !(r instanceof Error) && !!r.text) as Nb3Result | undefined
    throw err ?? new Nb3Error(said ? `Nano Banana 3 said: ${said.text.slice(0, 200)}` : 'Nano Banana 3 drew nothing. Try again.')
  }
  const images = await Promise.all(ok.map(async (r) => ({ ...(await store(ctx, r.images[0].data, args.transparent)), interactionId: r.id })))
  return { images, text: ok.map((r) => r.text).filter(Boolean).join('\n').slice(0, 600), cents: ok.reduce((n, r) => n + r.cents, 0) }
}

/**
 * Change an image by asking. Continues the image's own interaction when it has one, so
 * the model keeps the conversation and the picture, and falls back to sending the image
 * fresh if that chain is gone. Other selected images come along as references.
 */
export async function edit(
  ctx: LayerCtx,
  args: { url: string; instruction: string; previousId: string | null; refs: string[]; alpha: boolean },
): Promise<{ image: CanvasImage; continued: boolean; cents: number }> {
  const src = await forModel(args.url)
  const aspect = nearestNb3Ratio(src.width / src.height)
  const fmt = {
    type: 'image' as const,
    aspect_ratio: aspect,
    image_size: '2K' as const,
    mime_type: args.alpha ? ('image/png' as const) : ('image/jpeg' as const),
    ...(args.alpha ? { background: 'transparent' as const } : {}),
  }
  const text = `${args.instruction}\n\nChange only what this asks for; keep everything else exactly as it is.`
  let r: Nb3Result | null = null
  let continued = false
  if (args.previousId && !args.refs.length) {
    r = await nb3(ctx.apiKey, { input: text, previous_interaction_id: args.previousId, response_format: fmt }, undefined, { stallMs: 120_000 }).catch(() => null)
    continued = !!r?.images[0]
  }
  if (!continued) {
    const refs = await Promise.all(args.refs.slice(0, MAX_REFS - 1).map((u) => forModel(u, 1600)))
    const parts: Nb3Part[] = [{ type: 'text', text: 'Image 1 (the one to change):' }, imagePart(src.data, src.mime)]
    refs.forEach((img, i) => parts.push({ type: 'text', text: `Image ${i + 2}:` }, imagePart(img.data, img.mime)))
    parts.push({ type: 'text', text: refs.length ? `Change Image 1. ${text}` : text })
    r = await nb3(ctx.apiKey, { input: parts, response_format: fmt }, undefined, { stallMs: 120_000 })
  }
  const img = r?.images[0]
  if (!r || !img) throw new Nb3Error(r?.text ? `Nano Banana 3 said: ${r.text.slice(0, 200)}` : 'Nano Banana 3 returned nothing. Try again.')
  return { image: { ...(await store(ctx, img.data, args.alpha)), interactionId: r.id }, continued, cents: r.cents }
}

/** The main subject on a real transparent background, where it stands. */
export async function cutout(ctx: LayerCtx, url: string, what: string): Promise<{ image: CanvasImage; cents: number }> {
  const src = await forModel(url)
  const r = await nb3(ctx.apiKey, {
    input: [
      imagePart(src.data, src.mime),
      { type: 'text', text: `Return only ${what || 'the main subject'} from this image, on a fully transparent background, at its exact original position and size. Do not re-center, enlarge, or crop it.` },
    ],
    generation_config: { thinking_level: 'minimal' },
    response_format: { type: 'image', aspect_ratio: nearestNb3Ratio(src.width / src.height), image_size: '2K', mime_type: 'image/png', background: 'transparent' },
  }, undefined, { stallMs: 120_000 })
  if (!r.images[0]) throw new Nb3Error('Nano Banana 3 couldn’t cut that out. Try again.')
  return { image: { ...(await store(ctx, r.images[0].data, true)), interactionId: r.id }, cents: r.cents }
}

/** Lift whatever is at a point onto its own image, and the image without it. */
export async function liftAt(ctx: LayerCtx, url: string, point: { x: number; y: number }) {
  const { width, height } = await dimensions(await fetchOwnImage(url))
  const r = await lift(ctx, url, point, { width, height })
  return { piece: { url: r.layer.url, box: r.layer.box, name: r.layer.name }, backgroundUrl: r.backgroundUrl, width, height, cents: r.cents }
}

/** Hard-mask edit: only the painted part may change. */
export async function paintAt(ctx: LayerCtx, url: string, mask: Buffer, instruction: string) {
  const { width, height } = await dimensions(await fetchOwnImage(url))
  const r = await paint(ctx, url, mask, instruction, { width, height })
  return { image: { url: r.url, width, height, alpha: false, interactionId: null } as CanvasImage, cents: r.cents }
}

/**
 * Split into layers. Each comes back full-canvas (transparent around it), so they
 * stack back into the original exactly where they lie on the board.
 */
export async function split(ctx: LayerCtx, url: string): Promise<{ layers: (CanvasImage & { name: string })[]; cents: number }> {
  const src = await forModel(url)
  const plan = await planLayers(ctx.apiKey, src.data)
  const prompt = [
    `Decompose this image into ${plan.length + 1} full-canvas layers. Keep every element at its exact original position, size and appearance; do not re-center, enlarge, or crop anything.`,
    'Layer 0 — Background: everything except the elements below, with them removed and the space behind them filled in naturally.',
    ...plan.map((l, i) => `Layer ${i + 1} — ${l.name}: ${l.describe}`),
    'Return the layers in this order, one image per layer. Each layer after layer 0 holds only its element, on a transparent background.',
  ].join('\n')
  const r = await nb3(ctx.apiKey, {
    input: [imagePart(src.data, src.mime), { type: 'text', text: prompt }],
    generation_config: { thinking_level: 'medium' },
    response_format: { type: 'image', aspect_ratio: nearestNb3Ratio(src.width / src.height), image_size: '2K', mime_type: 'image/png' },
  })
  if (r.images.length < 2) throw new Nb3Error('Nano Banana 3 couldn’t pull this apart. Try again.')
  const names = ['Background', ...plan.map((l) => l.name)]
  const layers = await Promise.all(
    r.images.map(async (img, i) => {
      const fitted = await sharp(img.data).resize(src.width, src.height, { fit: 'fill' }).png().toBuffer()
      return { ...(await store(ctx, fitted, i > 0)), interactionId: null, name: names[i] ?? `Layer ${i}` }
    }),
  )
  return { layers, cents: r.cents }
}

export async function upscale(ctx: LayerCtx, url: string, size: '4K' | '8K'): Promise<{ image: CanvasImage; cents: number }> {
  const raw = await fetchOwnImage(url)
  const meta = await sharp(raw).metadata()
  const alpha = !!meta.hasAlpha
  // 8K needs a 2K-class input; anything bigger than the model takes is brought down to it.
  const input = await sharp(raw).resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true })[alpha ? 'png' : 'jpeg']().toBuffer()
  const r = await nb3(ctx.apiKey, {
    input: [imagePart(input, alpha ? 'image/png' : 'image/jpeg')],
    generation_config: { image_config: { task: 'upscale' } },
    response_format: { type: 'image', image_size: size, mime_type: alpha ? 'image/png' : 'image/jpeg' },
  })
  if (!r.images[0]) throw new Nb3Error('Upscale returned nothing. Try again.')
  return { image: { ...(await store(ctx, r.images[0].data, alpha)), interactionId: null }, cents: r.cents }
}

export async function toSvg(ctx: LayerCtx, url: string) {
  const { width, height } = await dimensions(await fetchOwnImage(url))
  const r = await retype(ctx, [{ id: 'x', name: 'Image', kind: 'background', url, box: { x: 0, y: 0, w: 1, h: 1 }, edits: 0 }], { width, height })
  return r
}

const SPEC_SCHEMA: Schema = { type: Type.OBJECT, properties: { prompt: { type: Type.STRING } }, required: ['prompt'] }

/**
 * Turn a loose ask into a precise one, the way an art director would write it for the
 * image model: the thing tested to matter most (named typefaces, an exact crop, one
 * dominant element, named colors, the words quoted). Nothing is drawn here.
 */
export async function sharpen(ctx: LayerCtx, prompt: string, refCount: number): Promise<{ prompt: string; cents: number }> {
  const r = await geminiJson<{ prompt: string }>(
    ctx.apiKey,
    [
      {
        text: `Rewrite this request for an image model as one precise paragraph, the way a top art director briefs a production designer: the single dominant element, exact composition and crop (what bleeds off which edge), the medium and texture, the light, 2–3 named colors, and — if there are words — each line quoted exactly, with a real named typeface, size relative to the canvas, weight, case and placement. Be specific and bold; no clichés (no ribbons, badges, frames, ornaments). Keep every fact and every word the person gave; add no new words to the image.${refCount ? ` They attached ${refCount} reference image${refCount > 1 ? 's' : ''} called Image 1…${refCount}; keep any mention of them.` : ''}

Request: ${prompt}`,
      },
    ],
    SPEC_SCHEMA,
    0.9,
  )
  return { prompt: (r.prompt ?? '').trim().slice(0, 3000) || prompt, cents: 0.2 }
}
