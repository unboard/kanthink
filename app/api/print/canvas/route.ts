import { NextResponse } from 'next/server'
import { isOwnImageUrl } from '@/lib/print/server/images'
import { printProviderKeys, recordPrintUsage } from '@/lib/print/server/meter'
import { printUser } from '@/lib/print/server/store'
import { NB3_RATIOS, Nb3Error } from '@/lib/print/server/nb3'
import { cutout, edit, generate, liftAt, paintAt, sharpen, split, toSvg, upscale } from '@/lib/print/server/canvas'

/**
 * POST { op, ... } — Canvas (/print/canvas), all on Nano Banana 3.
 *
 *   generate { prompt, refs?, aspect, size, count, transparent, thinking } → { images, text }
 *   edit     { url, instruction, previousId?, refs?, alpha }                → { image, continued }
 *   cutout   { url, what? }                                                 → { image }
 *   lift     { url, point }                                                 → { piece, backgroundUrl, width, height }
 *   paint    { url, mask, instruction }                                     → { image }
 *   split    { url }                                                        → { layers }
 *   upscale  { url, size: 4K|8K }                                           → { image }
 *   svg      { url }                                                        → { svg, width, height }
 *   sharpen  { prompt, refCount }                                           → { prompt }
 *
 * Every response carries `cents`. Images must be our own stored ones; boards live in
 * the browser.
 */

export const maxDuration = 300

const own = (u: unknown): u is string => typeof u === 'string' && isOwnImageUrl(u)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const urls = (v: unknown) => (Array.isArray(v) ? v.filter(own).slice(0, 14) : [])

export async function POST(request: Request) {
  const userId = await printUser()
  if (!userId) return NextResponse.json({ error: 'Sign in to use Canvas.' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body.op !== 'string') return NextResponse.json({ error: 'Bad request' }, { status: 400 })

  const { keys, quotaExhausted, quotaMessage } = await printProviderKeys(userId)
  const apiKey = keys.google?.apiKey
  if (!apiKey) {
    return NextResponse.json(
      { error: quotaExhausted ? quotaMessage ?? 'This account is out of AI quota.' : 'Canvas runs on Nano Banana 3, which needs a Google key. Add one in Settings → AI.' },
      { status: quotaExhausted ? 403 : 400 },
    )
  }
  const ctx = { userId, apiKey }
  const bad = () => NextResponse.json({ error: 'Bad request' }, { status: 400 })

  try {
    let result: Record<string, unknown>
    switch (body.op) {
      case 'generate': {
        const prompt = text(body.prompt, 4000)
        if (!prompt) return NextResponse.json({ error: 'Say what to make.' }, { status: 400 })
        const aspect = typeof body.aspect === 'string' && (NB3_RATIOS as readonly string[]).includes(body.aspect) ? body.aspect : '1:1'
        result = await generate(ctx, {
          prompt,
          refs: urls(body.refs),
          aspect,
          size: body.size === '1K' ? '1K' : '2K',
          count: typeof body.count === 'number' ? Math.round(body.count) : 1,
          transparent: !!body.transparent,
          thinking: body.thinking === 'minimal' || body.thinking === 'high' ? body.thinking : 'medium',
        })
        break
      }
      case 'edit': {
        const instruction = text(body.instruction, 2000)
        if (!own(body.url) || !instruction) return bad()
        const previousId = typeof body.previousId === 'string' && /^[\w-]{4,200}$/.test(body.previousId) ? body.previousId : null
        result = await edit(ctx, { url: body.url, instruction, previousId, refs: urls(body.refs), alpha: !!body.alpha })
        break
      }
      case 'cutout':
        if (!own(body.url)) return bad()
        result = await cutout(ctx, body.url, text(body.what, 200))
        break
      case 'lift': {
        const p = body.point as { x?: unknown; y?: unknown } | undefined
        const x = typeof p?.x === 'number' ? p.x : -1
        const y = typeof p?.y === 'number' ? p.y : -1
        if (!own(body.url) || x < 0 || x > 1 || y < 0 || y > 1) return bad()
        result = await liftAt(ctx, body.url, { x, y })
        break
      }
      case 'paint': {
        const m = typeof body.mask === 'string' ? /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(body.mask) : null
        const instruction = text(body.instruction, 2000)
        if (!own(body.url) || !m) return bad()
        if (!instruction) return NextResponse.json({ error: 'Say what should go there.' }, { status: 400 })
        result = await paintAt(ctx, body.url, Buffer.from(m[1], 'base64'), instruction)
        break
      }
      case 'split':
        if (!own(body.url)) return bad()
        result = await split(ctx, body.url)
        break
      case 'upscale':
        if (!own(body.url)) return bad()
        result = await upscale(ctx, body.url, body.size === '8K' ? '8K' : '4K')
        break
      case 'svg':
        if (!own(body.url)) return bad()
        result = await toSvg(ctx, body.url)
        break
      case 'sharpen': {
        const prompt = text(body.prompt, 4000)
        if (!prompt) return bad()
        result = await sharpen(ctx, prompt, typeof body.refCount === 'number' ? body.refCount : 0)
        break
      }
      default:
        return NextResponse.json({ error: 'Unknown operation' }, { status: 400 })
    }
    await recordPrintUsage(userId, 'print-canvas').catch(() => {})
    return NextResponse.json(result)
  } catch (err) {
    const status = err instanceof Nb3Error ? err.status : 500
    const message = err instanceof Error ? err.message : 'Something went wrong'
    console.error('[print/canvas]', body.op, message)
    return NextResponse.json({ error: message }, { status })
  }
}
