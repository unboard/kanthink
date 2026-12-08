import { NANO_BANANA_3 } from '../models'

/**
 * Nano Banana 3 through Gemini's Interactions API.
 *
 * The studio's ordinary renders go through generateContent (draw.ts), which reaches the
 * model too. Everything new in it — layer decomposition, real alpha, the upscale task,
 * SVG with live type — is documented on the Interactions API, so Layers talks to it
 * directly: POST /v1beta/interactions, images back as `model_output` steps.
 *
 * Verified live on 2026-12-08: a 3-layer split of a 1K flyer took ~54 s with high
 * thinking, SVG layering ~37 s, a 4K upscale ~27 s. At 2K a 5-layer split ran 160 s,
 * which is why Layers asks for at most 4: the route has 300 s.
 */

export const NB3_MODEL = 'gemini-nano-banana-3'
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const API_REVISION = '2026-05-20'

/** Ratios Nano Banana 3 draws at — Gemini's set plus the very tall and very wide. */
export const NB3_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'] as const

export function nearestNb3Ratio(target: number): string {
  let best: string = NB3_RATIOS[0]
  let bestErr = Infinity
  for (const label of NB3_RATIOS) {
    const [w, h] = label.split(':').map(Number)
    const err = Math.abs(Math.log(w / h / target))
    if (err < bestErr) {
      best = label
      bestErr = err
    }
  }
  return best
}

export function ratioOf(label: string): number {
  const [w, h] = label.split(':').map(Number)
  return w / h
}

export type Nb3Part =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string; annotations?: { type: 'image_metadata'; reference_type: 'base_image' | 'mask' }[] }

export interface Nb3Request {
  input: string | Nb3Part[]
  response_format: {
    type: 'image'
    aspect_ratio?: string
    image_size?: '1K' | '2K' | '4K' | '8K'
    mime_type?: 'image/png' | 'image/jpeg'
    background?: 'auto' | 'opaque' | 'transparent'
  }
  generation_config?: {
    thinking_level?: 'minimal' | 'medium' | 'high'
    image_config?: { task: 'upscale' | 'svg_layering' }
  }
  response_modalities?: ('text' | 'image')[]
  /** Continue from an earlier call: the model already has that image and conversation. */
  previous_interaction_id?: string
  tools?: { type: 'google_search' }[]
}

export interface Nb3Result {
  /** Pass as `previous_interaction_id` to continue from this call. */
  id: string | null
  images: { data: Buffer; mime: string }[]
  text: string
  cents: number
}

export class Nb3Error extends Error {
  stalled = false
  constructor(message: string, readonly status = 502) {
    super(message)
  }
}

interface Usage {
  total_input_tokens?: number
  total_output_tokens?: number
  total_thought_tokens?: number
  output_tokens_by_modality?: { modality: string; tokens: number }[]
}

/** What the call cost, from the usage the API reported. Thinking and text bill at $7.50/1M. */
function costCents(usage: Usage | undefined): number {
  if (!usage) return 0
  const imageOut = (usage.output_tokens_by_modality ?? []).filter((m) => m.modality === 'image').reduce((n, m) => n + m.tokens, 0)
  const textOut = Math.max(0, (usage.total_output_tokens ?? 0) - imageOut)
  const usd =
    ((usage.total_input_tokens ?? 0) * NANO_BANANA_3.input) / 1e6 +
    (imageOut * NANO_BANANA_3.output) / 1e6 +
    ((textOut + (usage.total_thought_tokens ?? 0)) * 7.5) / 1e6
  return usd * 100
}

/**
 * One call, within `timeoutMs` in all. A call now and then stalls far past its usual
 * 20–60 seconds, and a fresh attempt usually comes straight back. Pass `stallMs` for
 * single-image calls to abandon a stalled first attempt then and try once more with
 * what's left. Leave it off for decomposition, SVG and upscale, which run long.
 */
export async function nb3(apiKey: string, req: Nb3Request, timeoutMs = 285_000, opts: { stallMs?: number } = {}): Promise<Nb3Result> {
  if (!opts.stallMs) return nb3Once(apiKey, req, timeoutMs)
  const start = Date.now()
  try {
    return await nb3Once(apiKey, req, Math.min(timeoutMs, opts.stallMs))
  } catch (err) {
    const left = timeoutMs - (Date.now() - start)
    if (!(err instanceof Nb3Error && err.stalled) || left < 45_000) throw err
    return nb3Once(apiKey, req, left)
  }
}

async function nb3Once(apiKey: string, req: Nb3Request, timeoutMs: number): Promise<Nb3Result> {
  let res: Response
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json', 'Api-Revision': API_REVISION },
      body: JSON.stringify({ model: NB3_MODEL, ...req }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/timeout|abort/i.test(`${err instanceof Error ? err.name : ''} ${msg}`)) {
      const e = new Nb3Error('Nano Banana 3 took too long. Try again.')
      e.stalled = true
      throw e
    }
    throw new Nb3Error(msg.slice(0, 240))
  }
  const json = (await res.json().catch((err: unknown) => {
    if (/timeout|abort/i.test(err instanceof Error ? `${err.name} ${err.message}` : String(err))) {
      const e = new Nb3Error('Nano Banana 3 took too long. Try again.')
      e.stalled = true
      throw e
    }
    return null
  })) as
    | { id?: string; error?: { message?: string }; usage?: Usage; steps?: { type: string; content?: { type: string; data?: string; mime_type?: string; text?: string }[] }[] }
    | null
  if (!res.ok || !json) {
    const msg = json?.error?.message ?? `Nano Banana 3 returned ${res.status}`
    if (res.status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(msg)) throw new Nb3Error('Nano Banana 3 is busy or out of quota. Try again in a minute.', 429)
    if (/safety|blocked|prohibited/i.test(msg)) throw new Nb3Error('Nano Banana 3 declined this one. Try rewording it.', 422)
    if (res.status === 404) throw new Nb3Error('This Google key can’t reach Nano Banana 3 yet (it needs a paid-tier key).', 400)
    throw new Nb3Error(msg.slice(0, 300), res.status >= 500 ? 502 : 400)
  }
  const images: Nb3Result['images'] = []
  const text: string[] = []
  for (const step of json.steps ?? []) {
    if (step.type !== 'model_output') continue
    for (const c of step.content ?? []) {
      if (c.type === 'image' && c.data) images.push({ data: Buffer.from(c.data, 'base64'), mime: c.mime_type ?? 'image/png' })
      else if (c.type === 'text' && c.text) text.push(c.text)
    }
  }
  return { id: json.id ?? null, images, text: text.join('\n').trim(), cents: costCents(json.usage) }
}

/**
 * An input image. The `base_image` annotation is only accepted alongside a `mask` part
 * (hard-mask editing); sent alone it is a 400, so plain edits leave it off.
 */
export function imagePart(data: Buffer, mime: string): Nb3Part {
  return { type: 'image', mime_type: mime, data: data.toString('base64') }
}
