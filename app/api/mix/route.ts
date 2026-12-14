import { NextResponse } from 'next/server'
import { formatOf } from '@/lib/mix/formats'
import { bake } from '@/lib/mix/server/bake'
import { rememberBrand } from '@/lib/mix/server/brand'
import { cleanLogo, lift, readSite, study } from '@/lib/mix/server/harvest'
import { addPieces, makeCutouts, makeGraphics, makeScenes } from '@/lib/mix/server/ingredients'
import { makePlan } from '@/lib/mix/server/plan'
import type { Facts, Piece, Plan, Side, Site } from '@/lib/mix/types'
import { isOwnImageUrl } from '@/lib/print/server/images'
import { printProviderKeys, recordPrintUsage } from '@/lib/print/server/meter'
import { Nb3Error } from '@/lib/print/server/nb3'
import { printUser } from '@/lib/print/server/store'

/**
 * POST { op, ... } — The Mix (/mix).
 *
 *   site     { url }                                          → { site, images, brand }   read a website, and remember it as a brand kit
 *   logo     { url }                                          → { image }   a logo made sharp, off its white box
 *   plan     { prompt?, images?, wanted?, site? }             → { plan, attached }  needs one of the three
 *   lift     { plan, images, borrow? }                        → { pictures, pieces, style, colors }   take things out of photos
 *   study    { plan, images, wish? }                          → { recipe, pieces }   how a picture works, and what this mix needs to make one like it
 *   cutouts  { plan, from: 0|16, refs? }                      → { pieces }   sixteen cutouts
 *   graphics { plan, from: 0|16 }                             → { pieces }   sixteen vector parts
 *   scenes   { plan, refs? }                                  → { pieces }   three full pictures
 *   add      { plan, request, like? }                         → { pieces }   one to four more
 *   bake     { prompt, plan, facts, pieces, format, move?, note?, current?, others?, seen?, like? } → { idea, sides }
 *
 * The page runs the ingredient calls side by side, so pieces arrive in waves. Every
 * response carries `cents`. Projects live in the browser; images must be ours.
 */

export const maxDuration = 300

const own = (u: unknown): u is string => typeof u === 'string' && isOwnImageUrl(u)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const urls = (v: unknown) => (Array.isArray(v) ? v.filter(own).slice(0, 6) : [])

function readPlan(v: unknown): Plan | null {
  const p = v as Plan | null
  const ok =
    p && typeof p.style === 'string' && Array.isArray(p.palette) && p.palette.length > 0 && Array.isArray(p.objects) && Array.isArray(p.graphics) && Array.isArray(p.words) && p.fonts
  return ok && JSON.stringify(p).length < 40_000 ? p : null
}

function readPieces(v: unknown): Piece[] {
  if (!Array.isArray(v)) return []
  return (v as Piece[]).filter((p) => p && typeof p.id === 'string' && own(p.url) && p.w > 0 && p.h > 0 && !p.tossed && !p.source).slice(0, 160)
}

const readFacts = (v: unknown): Facts => {
  const f = (v ?? {}) as Partial<Facts>
  return { name: text(f.name, 60), phone: text(f.phone, 30), web: text(f.web, 60) }
}

const texts = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => text(x, max)).filter(Boolean).slice(0, n) : [])
function readSiteNotes(v: unknown): Site | undefined {
  const s = v as Partial<Site> | null | undefined
  if (!s || typeof s !== 'object') return undefined
  return { name: text(s.name, 60), phone: text(s.phone, 30), web: text(s.web, 60), about: text(s.about, 300), text: text(s.text, 4000), colors: texts(s.colors, 5, 7), fonts: texts(s.fonts, 3, 40) }
}

function readSides(v: unknown): Side[] | undefined {
  if (!Array.isArray(v) || !v.length || JSON.stringify(v).length > 60_000) return undefined
  return (v as Side[]).every((s) => s && typeof s.bg === 'string' && Array.isArray(s.els)) ? (v as Side[]).slice(0, 4) : undefined
}

export async function POST(request: Request) {
  const userId = await printUser()
  if (!userId) return NextResponse.json({ error: 'Sign in to make a mix.' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body.op !== 'string') return NextResponse.json({ error: 'Bad request' }, { status: 400 })

  const { keys, quotaExhausted, quotaMessage } = await printProviderKeys(userId)
  const apiKey = keys.google?.apiKey
  if (!apiKey) {
    return NextResponse.json(
      { error: quotaExhausted ? quotaMessage ?? 'This account is out of AI quota.' : 'The Mix runs on Gemini, which needs a Google key. Add one in Settings → AI.' },
      { status: quotaExhausted ? 403 : 400 },
    )
  }
  const ctx = { userId, apiKey }
  const bad = () => NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const plan = readPlan(body.plan)

  try {
    let result: Record<string, unknown>
    switch (body.op) {
      case 'plan': {
        const prompt = text(body.prompt, 4000)
        const images = urls(body.images)
        const site = readSiteNotes(body.site)
        if (!prompt && !images.length && !site) return NextResponse.json({ error: 'Say what you’re making.' }, { status: 400 })
        const wanted = Array.isArray(body.wanted) ? body.wanted.filter((k): k is string => typeof k === 'string' && !!formatOf(k)).slice(0, 8) : []
        result = await makePlan(ctx, prompt, images, wanted, site)
        break
      }
      case 'site': {
        const url = text(body.url, 500)
        if (!url) return bad()
        const read = await readSite(ctx, url)
        result = { ...read, brand: await rememberBrand(userId, read.site, read.images).catch((e) => (console.error('[mix] brand', e), null)) }
        break
      }
      case 'logo': {
        if (!own(body.url)) return bad()
        result = await cleanLogo(ctx, body.url)
        break
      }
      case 'lift': {
        const images = urls(body.images).slice(0, 4)
        if (!plan || !images.length) return bad()
        result = await lift(ctx, plan, images, body.borrow === true, text(body.wish, 300))
        break
      }
      case 'study': {
        const images = urls(body.images).slice(0, 4)
        if (!plan || !images.length) return bad()
        result = await study(ctx, plan, images, text(body.wish, 300))
        break
      }
      case 'cutouts': {
        if (!plan) return bad()
        const items = plan.objects.slice(body.from === 16 ? 16 : 0, body.from === 16 ? 32 : 16)
        result = items.length ? await makeCutouts(ctx, plan, items, urls(body.refs)) : { pieces: [], cents: 0 }
        break
      }
      case 'graphics': {
        if (!plan) return bad()
        const items = plan.graphics.slice(body.from === 16 ? 16 : 0, body.from === 16 ? 32 : 16)
        result = items.length ? await makeGraphics(ctx, plan, items) : { pieces: [], cents: 0 }
        break
      }
      case 'scenes':
        if (!plan || !Array.isArray(plan.scenes)) return bad()
        result = await makeScenes(ctx, plan, urls(body.refs))
        break
      case 'add': {
        const ask = text(body.request, 600)
        if (!plan || !ask) return bad()
        result = await addPieces(ctx, plan, ask, own(body.like) ? body.like : undefined)
        break
      }
      case 'bake': {
        const format = typeof body.format === 'string' ? formatOf(body.format) : undefined
        const pieces = readPieces(body.pieces)
        if (!plan || !format || !pieces.length) return bad()
        const current = readSides(body.current)
        const s = body.seen as { images?: unknown; problems?: unknown } | undefined
        const images = Array.isArray(s?.images)
          ? s.images.slice(0, 4).flatMap((u) => {
              const m = typeof u === 'string' && u.length < 1_500_000 ? /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(u) : null
              return m ? [Buffer.from(m[1], 'base64')] : []
            })
          : []
        const l = body.like as { images?: unknown; recipe?: unknown } | undefined
        const like = urls(l?.images).slice(0, 4)
        result = await bake(ctx, {
          prompt: text(body.prompt, 4000),
          plan,
          facts: readFacts(body.facts),
          pieces,
          format,
          move: typeof body.move === 'number' ? Math.abs(Math.round(body.move)) : undefined,
          note: text(body.note, 1000) || undefined,
          like: like.length ? { images: like, recipe: text(l?.recipe, 1600) } : undefined,
          current,
          others: Array.isArray(body.others) ? body.others.map((o) => text(o, 100)).filter(Boolean).slice(0, 12) : undefined,
          seen: current && images.length ? { images, problems: Array.isArray(s?.problems) ? s.problems.map((p) => text(p, 300)).filter(Boolean).slice(0, 20) : [] } : undefined,
        })
        break
      }
      default:
        return NextResponse.json({ error: 'Unknown operation' }, { status: 400 })
    }
    await recordPrintUsage(userId, 'mix').catch(() => {})
    return NextResponse.json(result)
  } catch (err) {
    const status = err instanceof Nb3Error ? err.status : 500
    const message = err instanceof Error ? err.message : 'Something went wrong'
    console.error('[mix]', body.op, message)
    return NextResponse.json({ error: err instanceof Nb3Error ? message : 'Something went wrong. Try again.' }, { status })
  }
}
