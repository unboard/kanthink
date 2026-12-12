/**
 * Video from a prompt, with Gemini Omni 1.2 Flash on the Interactions API.
 *
 * Veo isn't on the Gemini API any more (its preview ids shut down 2026-10-22, and the
 * owner's key lists none); Omni is Google's video model there now. One synchronous
 * call: POST /v1beta/interactions, and the finished MP4 comes back base64 in a
 * `model_output` step. Clips run 3–15 seconds with sound, 16:9 or 9:16.
 *
 * GPT models (Astra included) can watch video but not make it, so this is the only
 * way Kanthink makes one. Callers that were asked for a specific text model should
 * use it for the prompt, not the video.
 */

export const VIDEO_MODEL = 'gemini-omni-1.2-flash'
export const VIDEO_MODEL_LABEL = 'Gemini Omni 1.2 Flash'
/** Every video model the Gemini API offers (what a key lists). Newest first. */
export const VIDEO_MODELS = [
  { id: 'gemini-omni-1.2-flash', label: 'Gemini Omni 1.2 Flash', perMillion: 12 },
  { id: 'gemini-omni-1.1-flash', label: 'Gemini Omni 1.1 Flash', perMillion: 17.5 },
  // Google doesn't list the preview separately; priced as 1.1, which it came before.
  { id: 'gemini-omni-flash-preview', label: 'Gemini Omni Flash (preview)', perMillion: 17.5 },
] as const

/**
 * Omni bills video as output tokens: 720p runs 5,792 a second (measured, and what
 * Google's ~7¢/s for 1.2 Flash works out from). 360p is a third of that, 1080p 1.5×.
 */
export const VIDEO_TOKENS_PER_SECOND = { '360p': 1931, '720p': 5792, '1080p': 8667 } as const

export function videoCostUsd(modelId: string, videoTokens: number): number {
  const m = VIDEO_MODELS.find((x) => x.id === modelId) ?? VIDEO_MODELS[0]
  return (videoTokens * m.perMillion) / 1_000_000
}
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const API_REVISION = '2026-05-20'

export interface VideoRequest {
  prompt: string
  /** 3–15. */
  seconds?: number
  aspect?: '16:9' | '9:16'
  resolution?: '360p' | '720p' | '1080p'
  /** One of VIDEO_MODELS; Omni 1.2 Flash when left out. */
  model?: string
}

export async function generateVideo(apiKey: string, req: VideoRequest, signal?: AbortSignal): Promise<{ data: Buffer; mime: string; videoTokens: number; model: string }> {
  const seconds = Math.min(15, Math.max(3, Math.round(req.seconds ?? 10)))
  const model = VIDEO_MODELS.some((m) => m.id === req.model) ? req.model! : VIDEO_MODEL
  const resolution = req.resolution ?? '720p'
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json', 'Api-Revision': API_REVISION },
    body: JSON.stringify({
      model,
      input: req.prompt.slice(0, 6000),
      response_format: { type: 'video', duration: `${seconds}s`, aspect_ratio: req.aspect ?? '16:9', resolution },
      // Google's advice for one-off generation: synchronous, nothing stored service-side.
      background: false,
      store: false,
      stream: false,
    }),
    signal: signal ?? AbortSignal.timeout(280_000),
  })
  const body = await res.json().catch(() => null) as {
    error?: { message?: string }
    status?: string
    usage?: { output_tokens_by_modality?: { modality?: string; tokens?: number }[]; total_output_tokens?: number }
    steps?: { type?: string; content?: { type?: string; data?: string; mime_type?: string; text?: string }[] }[]
  } | null
  if (!res.ok) throw new Error(body?.error?.message?.slice(0, 300) || `Video request failed (${res.status})`)
  for (const step of body?.steps ?? []) {
    if (step.type !== 'model_output') continue
    const video = step.content?.find((c) => c.type === 'video' && c.data)
    if (!video?.data) continue
    const videoTokens = body?.usage?.output_tokens_by_modality?.find((x) => x.modality === 'video')?.tokens
      ?? seconds * VIDEO_TOKENS_PER_SECOND[resolution]
    return { data: Buffer.from(video.data, 'base64'), mime: video.mime_type || 'video/mp4', videoTokens, model }
  }
  const said = body?.steps?.flatMap((s) => s.content ?? []).find((c) => c.type === 'text' && c.text)?.text
  throw new Error(said ? `No video came back: ${said.slice(0, 200)}` : `No video came back (${body?.status ?? 'unknown status'})`)
}
