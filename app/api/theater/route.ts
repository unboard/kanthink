import { NextRequest, NextResponse } from 'next/server'
import { nanoid } from 'nanoid'
import { and, desc, eq, sql } from 'drizzle-orm'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { theaterVideos } from '@/lib/db/schema'
import { ensureSchema } from '@/lib/db/ensure-schema'
import { getLLMClientForUser } from '@/lib/ai/llm'
import { resolveProviderKeys } from '@/lib/ai/keys'
import { generateVideo, VIDEO_MODELS, VIDEO_TOKENS_PER_SECOND, videoCostUsd } from '@/lib/ai/videoGeneration'
import { MODEL_CATALOG, type ModelProvider } from '@/lib/ai/modelCatalog'
import { uploadVideoToCloudinary, signVideoUpload, isCloudinaryConfigured } from '@/lib/cloudinary'

/**
 * The Theater: one model writes the shot, a video model films it. Both are theirs to pick:
 * any chat model in the catalog writes (or none, and their words are filmed as they are),
 * and any Gemini Omni model films. Only Omni makes video on the keys we take — the GPT
 * models can't — so writing is the role a text model can play.
 *
 * Or a model builds it: it writes the animation as code (canvas or three.js, with a
 * WebAudio soundtrack), their browser plays and records it, and the file goes straight
 * to Cloudinary. That's how GPT-6.3 Astra makes its own videos, and it costs only the
 * tokens the code takes.
 *
 * Every step reports what it cost from the models' own token counts, and each video
 * keeps its total, so they can see what a video costs before and after.
 *
 *   GET                      → their videos, the choices, prices, and what they've spent
 *   POST {step:'write'}      → the shot the writer writes from their idea
 *   POST {step:'film'}       → films a shot (theirs to edit first), saves it
 *   POST {step:'build'}      → the animation code (or a revision of it, from a note)
 *   POST {step:'save'}       → saves a build their browser recorded and uploaded
 *   POST {step:'sign'}       → a signature for that upload
 *   DELETE ?id=              → gone
 */

export const maxDuration = 300

const DEFAULT_WRITER = 'openai:gpt-6.3-astra'
const WRITERS = MODEL_CATALOG.flatMap((g) => g.models.map((m) => ({ id: `${g.provider}:${m.model}`, provider: g.provider as ModelProvider, model: m.model, label: m.label, group: g.label, pricing: m.pricing ?? null })))

function writerFor(id: unknown) {
  return WRITERS.find((w) => w.id === id) ?? WRITERS.find((w) => w.id === DEFAULT_WRITER)!
}
function filmerFor(id: unknown) {
  return VIDEO_MODELS.find((m) => m.id === id) ?? VIDEO_MODELS[0]
}

/** Dollars for a text call, from the catalog's per-million prices. Null when it has none. */
function textCost(w: ReturnType<typeof writerFor>, usage?: { inputTokens: number; outputTokens: number }) {
  if (!w.pricing || !usage) return null
  return (usage.inputTokens * w.pricing.input + usage.outputTokens * w.pricing.output) / 1_000_000
}

/**
 * What a typical call takes, for the estimate shown before they make anything. Output
 * includes reasoning, which is most of it. Measured on real runs; actual cost replaces
 * these the moment a step comes back.
 */
const TYPICAL = {
  write: { inputTokens: 700, outputTokens: 1500 },
  // GPT-6.3 Astra at low reasoning, the Kan City parachute brief, Dec 2026: 17¢ / 70s and 45¢ / 160s.
  quick: { inputTokens: 600, outputTokens: 4200 },
  full: { inputTokens: 600, outputTokens: 11500 },
}

const WRITE_PROMPT = (idea: string, seconds: number, aspect: string) => `You write the prompt a text-to-video model (Google's Gemini Omni) films from. It makes one ${seconds}-second clip, ${aspect === '9:16' ? 'tall for a phone (9:16)' : 'wide (16:9)'}, with sound.

What they want:
${idea}

Write the prompt as one tight paragraph a cinematographer could shoot:
- Open on the strongest image. Every second earns its place; ${seconds} seconds holds 1–${seconds <= 6 ? 2 : 4} shots at most, so say where each cut lands.
- Name the camera (lens feel, move, speed), the light, the palette, the texture.
- Sound: the music (genre, tempo, the drop if there is one) and the effects. A spoken line goes in quotes, short, with who says it and how.
- On-screen text only if it matters, at most a few words, quoted exactly.
- Concrete and visual. No camera jargon you can't see, no clichés, no "epic" or "stunning".

Reply with the prompt only.`

const REWRITE_PROMPT = (shot: string) => `Gemini Omni's safety filter refused to film this shot. Nothing in it is meant to be harmful, so rewrite it to film cleanly: keep the idea, the beats, the look and the sound, but make it plainer. Drop anything the filter could read as a real person or celebrity, a person in bed or asleep, a brand, game or film franchise, or a real logo; keep any on-screen words they asked for.

The shot:
${shot}

Reply with the rewritten prompt only.`

/** The contract the Theater's stage runs (app/theater/stage.ts). Keep the two in step. */
const BUILD_PROMPT = (idea: string, seconds: number, aspect: string, size: 'quick' | 'full' = 'full') => {
  const [w, h] = aspect === '9:16' ? [720, 1280] : [1280, 720]
  return `You are a motion designer who works in code. Build a ${seconds}-second animated video, ${w}×${h}, with a soundtrack, as one JavaScript module that a browser plays and records.

What they want:
${idea}

The contract (the stage supplies everything; break it and nothing records):
- Define \`async function setup({ canvas, width, height, duration, audio, out })\` at the top level. No \`export\`. It returns \`{ draw(t), play(at) }\`.
  - \`canvas\` is a ${w}×${h} <canvas> already on the page. Use its 2D context, or three.js on it.
  - \`draw(t)\` renders the frame at t seconds (0 → ${seconds}). It's called every animation frame while recording, so it must be a pure function of t: no state that drifts, no Math.random() per frame (seed your own PRNG once in setup).
  - \`audio\` is a running AudioContext and \`out\` the node to connect to. \`play(at)\` schedules the whole soundtrack once, starting at audio time \`at\`, with oscillators, noise buffers, filters and envelopes — synthesized music and effects that hit on the same beats as the picture. No audio files, no speech.
- Imports: only \`import * as THREE from 'three'\` (r183) if you use 3D; put it on the first line. Nothing else loads: no fonts, images or fetch. Use system fonts ("system-ui", Georgia, "Arial Black").
- Must run smoothly at 30fps on a laptop: modest geometry, no per-frame allocation in draw.

${size === 'quick' ? `Keep the module under 12,000 characters (about 300 lines): pick the three or four moments that sell it and draw those well, with shared helpers instead of repeated code. Short is part of the brief; it decides the cost.\n\n` : ''}Make it look designed, not generated: a clear story in beats with cuts or transitions on the music, a deliberate palette, real typography with tracking and hierarchy, easing on everything (no linear motion), depth and light. Hold the final frame for the last half second.

Reply with the module only, in one \`\`\`js block.`
}

const REVISE_PROMPT = (code: string, note: string) => `Here is a JavaScript module that renders an animated video to the contract in its own setup() (draw(t), play(at)). Change it as asked and keep the contract exactly.

What to change:
${note}

The module:
\`\`\`js
${code}
\`\`\`

Reply with the whole new module only, in one \`\`\`js block.`

function codeFrom(text: string) {
  const m = text.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/)
  return (m ? m[1] : text).trim()
}

async function owner() {
  const session = await auth()
  return session?.user?.id ?? null
}

const money = (n: number) => Math.round(n * 10000) / 10000

export async function GET() {
  const userId = await owner()
  if (!userId) return NextResponse.json({ error: 'Sign in' }, { status: 401 })
  await ensureSchema()
  const videos = await db.select().from(theaterVideos).where(eq(theaterVideos.ownerId, userId)).orderBy(desc(theaterVideos.createdAt)).limit(60)
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  const [spent] = await db.select({
    month: sql<number>`coalesce(sum(case when ${theaterVideos.createdAt} >= ${Math.floor(monthStart.getTime() / 1000)} then ${theaterVideos.costUsd} end), 0)`,
    all: sql<number>`coalesce(sum(${theaterVideos.costUsd}), 0)`,
  }).from(theaterVideos).where(eq(theaterVideos.ownerId, userId))
  const { keys } = await resolveProviderKeys(userId)
  return NextResponse.json({
    videos: videos.map(({ code, ...v }) => ({ ...v, hasCode: Boolean(code) })),
    writers: WRITERS.map((w) => ({
      id: w.id, label: w.label, group: w.group, ready: Boolean(keys[w.provider]),
      write: money(textCost(w, TYPICAL.write) ?? 0) || null,
      quick: money(textCost(w, TYPICAL.quick) ?? 0) || null,
      full: money(textCost(w, TYPICAL.full) ?? 0) || null,
    })),
    filmers: VIDEO_MODELS.map((m) => ({ id: m.id, label: m.label, ready: Boolean(keys.google), perSecond: money(videoCostUsd(m.id, VIDEO_TOKENS_PER_SECOND['720p'])) })),
    defaults: { writer: DEFAULT_WRITER, filmer: VIDEO_MODELS[0].id },
    spent: { month: money(spent?.month ?? 0), all: money(spent?.all ?? 0) },
    byo: { openai: keys.openai?.source ?? null, google: keys.google?.source ?? null, anthropic: keys.anthropic?.source ?? null },
  })
}

export async function POST(req: NextRequest) {
  const userId = await owner()
  if (!userId) return NextResponse.json({ error: 'Sign in' }, { status: 401 })
  const body = await req.json().catch(() => ({})) as { step?: string; idea?: string; script?: string; seconds?: number; aspect?: string; writer?: string; filmer?: string; code?: string; note?: string; url?: string; cost?: number; size?: string }
  const idea = String(body.idea ?? '').trim().slice(0, 4000)
  const seconds = Math.min(15, Math.max(3, Math.round(Number(body.seconds) || 10)))
  const aspect = body.aspect === '9:16' ? '9:16' : '16:9'
  // 'none': nobody writes; their words go to the camera as they are.
  const noWriter = body.writer === 'none'
  const WRITER = writerFor(body.writer)
  const FILMER = filmerFor(body.filmer)
  /** What earlier steps of this video cost, as the browser carried it here. Their own spend, so only sanity-clamped. */
  const carried = Math.min(20, Math.max(0, Number(body.cost) || 0))
  const { keys } = await resolveProviderKeys(userId)

  const size = body.size === 'full' ? 'full' : 'quick'

  async function ask(prompt: string, maxTokens: number, reasoningEffort?: 'low') {
    if (!keys[WRITER.provider]) throw new Error(`${WRITER.label} needs a ${WRITER.group} key. Add one in Settings.`)
    const { client, error } = await getLLMClientForUser(userId!, { provider: WRITER.provider, model: WRITER.model })
    if (!client) throw new Error(error ?? `Couldn't reach ${WRITER.label}.`)
    const r = await client.complete([{ role: 'user', content: prompt }], { maxTokens, reasoningEffort })
    return { text: r.content.trim(), cost: textCost(WRITER, r.usage), truncated: r.truncated }
  }

  if (body.step === 'write') {
    if (noWriter) return NextResponse.json({ error: 'No writer is picked.' }, { status: 400 })
    if (!idea) return NextResponse.json({ error: 'Say what the video is about.' }, { status: 400 })
    try {
      const r = await ask(WRITE_PROMPT(idea, seconds, aspect), 1500)
      const script = r.text.replace(/^["“]|["”]$/g, '')
      if (!script) throw new Error('It came back empty.')
      return NextResponse.json({ script, writer: WRITER.label, cost: r.cost })
    } catch (err) {
      return NextResponse.json({ error: `${WRITER.label} couldn't write it: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 502 })
    }
  }

  if (body.step === 'build') {
    const prior = String(body.code ?? '').slice(0, 60000)
    const note = String(body.note ?? '').trim().slice(0, 2000)
    if (!prior && !idea) return NextResponse.json({ error: 'Say what the video is about.' }, { status: 400 })
    try {
      // Low reasoning: on long code, thinking is most of the bill and adds little the brief doesn't.
      const r = await ask(prior ? REVISE_PROMPT(prior, note || 'Fix whatever stops it from running, and nothing else.') : BUILD_PROMPT(idea, seconds, aspect, size), 32000, 'low')
      const code = codeFrom(r.text)
      if (!/function\s+setup\s*\(/.test(code)) throw new Error(r.truncated ? 'it ran out of room before finishing.' : 'it didn’t follow the setup() contract.')
      return NextResponse.json({ code, builder: WRITER.label, cost: r.cost })
    } catch (err) {
      return NextResponse.json({ error: `${WRITER.label} couldn't build it: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 502 })
    }
  }

  if (body.step === 'sign') {
    if (!isCloudinaryConfigured()) return NextResponse.json({ error: 'File storage isn’t configured.' }, { status: 500 })
    return NextResponse.json(signVideoUpload({ folder: `kanthink/videos/${userId}` }))
  }

  if (body.step === 'save') {
    const url = String(body.url ?? '')
    // Only what their own signed upload produced.
    if (!/^https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\//.test(url) || !url.includes(`/kanthink/videos/${userId}/`)) return NextResponse.json({ error: 'That isn’t a Theater upload.' }, { status: 400 })
    const code = String(body.code ?? '').slice(0, 60000)
    await ensureSchema()
    const row = {
      id: nanoid(), ownerId: userId, idea: idea || 'Untitled', script: idea || 'Built as animation', writer: WRITER.label, filmer: 'Your browser', kind: 'build',
      code, costUsd: money(carried), url: url.replace(/\.(webm|mkv|mov)$/i, '.mp4'), seconds, aspect, createdAt: new Date(),
    }
    await db.insert(theaterVideos).values(row)
    return NextResponse.json({ video: { ...row, code: undefined, hasCode: true } })
  }

  if (body.step === 'film') {
    const script = String(body.script ?? '').trim().slice(0, 6000)
    if (!script) return NextResponse.json({ error: 'There’s no shot to film yet.' }, { status: 400 })
    if (!keys.google) return NextResponse.json({ error: `${FILMER.label} needs a Gemini key. Add one in Settings.` }, { status: 400 })
    const deadline = Date.now() + 285_000
    const film = (prompt: string) => generateVideo(keys.google!.apiKey, { prompt, seconds, aspect, model: FILMER.id }, AbortSignal.timeout(Math.max(20_000, deadline - Date.now())))
    let cost = carried
    try {
      let shot = script
      let v
      try {
        v = await film(shot)
      } catch (err) {
        // Omni's filter is jumpy: a long shot can be refused when each of its parts passes.
        // The writer rewrites it once, plainer, and it's filmed again.
        if (!/prohibited|blocked|safety|policy/i.test(err instanceof Error ? err.message : '') || noWriter || !keys[WRITER.provider]) throw err
        const r = await ask(REWRITE_PROMPT(shot), 1500)
        cost += r.cost ?? 0
        shot = r.text.replace(/^["“]|["”]$/g, '') || shot
        v = await film(shot)
      }
      cost += videoCostUsd(v.model, v.videoTokens)
      const { url } = await uploadVideoToCloudinary(v.data, `kanthink/videos/${userId}`)
      await ensureSchema()
      const row = { id: nanoid(), ownerId: userId, idea: idea || shot.slice(0, 200), script: shot, writer: noWriter ? null : WRITER.label, filmer: FILMER.label, kind: 'film', costUsd: money(cost), url, seconds, aspect, createdAt: new Date() }
      await db.insert(theaterVideos).values(row)
      return NextResponse.json({ video: { ...row, hasCode: false } })
    } catch (err) {
      return NextResponse.json({ error: `${FILMER.label} couldn't film it: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 502 })
    }
  }

  return NextResponse.json({ error: 'Unknown step' }, { status: 400 })
}

export async function DELETE(req: NextRequest) {
  const userId = await owner()
  if (!userId) return NextResponse.json({ error: 'Sign in' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id') ?? ''
  await db.delete(theaterVideos).where(and(eq(theaterVideos.id, id), eq(theaterVideos.ownerId, userId)))
  return NextResponse.json({ ok: true })
}

/** A build's code, fetched only when they revise it (it stays out of the list). */
export async function PUT(req: NextRequest) {
  const userId = await owner()
  if (!userId) return NextResponse.json({ error: 'Sign in' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const [row] = await db.select({ code: theaterVideos.code }).from(theaterVideos).where(and(eq(theaterVideos.id, id), eq(theaterVideos.ownerId, userId))).limit(1)
  return NextResponse.json({ code: row?.code ?? '' })
}
