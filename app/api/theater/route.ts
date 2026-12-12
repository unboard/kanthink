import { NextRequest, NextResponse } from 'next/server'
import { nanoid } from 'nanoid'
import { and, desc, eq } from 'drizzle-orm'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { theaterVideos } from '@/lib/db/schema'
import { ensureSchema } from '@/lib/db/ensure-schema'
import { getLLMClientForUser } from '@/lib/ai/llm'
import { resolveProviderKeys } from '@/lib/ai/keys'
import { generateVideo, VIDEO_MODEL_LABEL } from '@/lib/ai/videoGeneration'
import { uploadVideoToCloudinary } from '@/lib/cloudinary'

/**
 * The Theater: GPT-6.3 Astra writes the shot, Gemini Omni films it.
 * Astra can't make video itself, so the split is the honest version of "make it with Astra".
 *
 *   GET                      → their videos, newest first
 *   POST {step:'write'}      → the shot Astra writes from their idea
 *   POST {step:'film'}       → films a shot (theirs to edit first), saves it
 *   DELETE ?id=              → gone
 */

export const maxDuration = 300

const WRITER = { provider: 'openai' as const, model: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' }

const WRITE_PROMPT = (idea: string, seconds: number, aspect: string) => `You write the prompt a text-to-video model (Gemini Omni) films from. It makes one ${seconds}-second clip, ${aspect === '9:16' ? 'tall for a phone (9:16)' : 'wide (16:9)'}, with sound.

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

async function owner() {
  const session = await auth()
  return session?.user?.id ?? null
}

export async function GET() {
  const userId = await owner()
  if (!userId) return NextResponse.json({ error: 'Sign in' }, { status: 401 })
  await ensureSchema()
  const videos = await db.select().from(theaterVideos).where(eq(theaterVideos.ownerId, userId)).orderBy(desc(theaterVideos.createdAt)).limit(60)
  return NextResponse.json({ videos, writer: WRITER.label, filmer: VIDEO_MODEL_LABEL })
}

export async function POST(req: NextRequest) {
  const userId = await owner()
  if (!userId) return NextResponse.json({ error: 'Sign in' }, { status: 401 })
  const body = await req.json().catch(() => ({})) as { step?: string; idea?: string; script?: string; seconds?: number; aspect?: string }
  const idea = String(body.idea ?? '').trim().slice(0, 4000)
  const seconds = Math.min(15, Math.max(3, Math.round(Number(body.seconds) || 10)))
  const aspect = body.aspect === '9:16' ? '9:16' : '16:9'
  const { keys } = await resolveProviderKeys(userId)

  if (body.step === 'write') {
    if (!idea) return NextResponse.json({ error: 'Say what the video is about.' }, { status: 400 })
    if (!keys.openai) return NextResponse.json({ error: `${WRITER.label} needs an OpenAI key. Add one in Settings.` }, { status: 400 })
    const { client, error } = await getLLMClientForUser(userId, { provider: WRITER.provider, model: WRITER.model })
    if (!client) return NextResponse.json({ error: error ?? `Couldn't reach ${WRITER.label}.` }, { status: 502 })
    try {
      const r = await client.complete([{ role: 'user', content: WRITE_PROMPT(idea, seconds, aspect) }], { maxTokens: 1500 })
      const script = r.content.trim().replace(/^["“]|["”]$/g, '')
      if (!script) throw new Error('It came back empty.')
      return NextResponse.json({ script, writer: WRITER.label })
    } catch (err) {
      return NextResponse.json({ error: `${WRITER.label} couldn't write it: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 502 })
    }
  }

  if (body.step === 'film') {
    const script = String(body.script ?? '').trim().slice(0, 6000)
    if (!script) return NextResponse.json({ error: 'There’s no shot to film yet.' }, { status: 400 })
    if (!keys.google) return NextResponse.json({ error: `${VIDEO_MODEL_LABEL} needs a Gemini key. Add one in Settings.` }, { status: 400 })
    const deadline = Date.now() + 285_000
    const film = (prompt: string) => generateVideo(keys.google!.apiKey, { prompt, seconds, aspect }, AbortSignal.timeout(Math.max(20_000, deadline - Date.now())))
    try {
      let shot = script
      let v
      try {
        v = await film(shot)
      } catch (err) {
        // Omni's filter is jumpy: a long shot can be refused when each of its parts passes.
        // Astra rewrites it once, plainer, and it's filmed again.
        if (!/prohibited|blocked|safety|policy/i.test(err instanceof Error ? err.message : '') || !keys.openai) throw err
        const { client } = await getLLMClientForUser(userId, { provider: WRITER.provider, model: WRITER.model })
        if (!client) throw err
        const r = await client.complete([{ role: 'user', content: REWRITE_PROMPT(shot) }], { maxTokens: 1500 })
        shot = r.content.trim().replace(/^["“]|["”]$/g, '') || shot
        v = await film(shot)
      }
      const { url } = await uploadVideoToCloudinary(v.data, `kanthink/videos/${userId}`)
      await ensureSchema()
      const row = { id: nanoid(), ownerId: userId, idea: idea || shot.slice(0, 200), script: shot, writer: WRITER.label, url, seconds, aspect, createdAt: new Date() }
      await db.insert(theaterVideos).values(row)
      return NextResponse.json({ video: row })
    } catch (err) {
      return NextResponse.json({ error: `${VIDEO_MODEL_LABEL} couldn't film it: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 502 })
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
