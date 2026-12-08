import { NextResponse } from 'next/server'
import { nanoid } from 'nanoid'
import { db } from '@/lib/db'
import { printDesigns } from '@/lib/db/schema'
import { catalogProduct } from '@/lib/print/spec'
import { clampBox, type Layer, type LayerKind } from '@/lib/print/layers'
import { isOwnImageUrl } from '@/lib/print/server/images'
import { printProviderKeys, recordPrintUsage } from '@/lib/print/server/meter'
import { now, printUser } from '@/lib/print/server/store'
import { Nb3Error } from '@/lib/print/server/nb3'
import {
  addElement,
  begin,
  develop,
  editLayer,
  ideas,
  lift,
  liveType,
  paint,
  printFile,
  refitToProduct,
  restyleBackground,
  retype,
  talk,
  type LayerCtx,
  type Reference,
} from '@/lib/print/server/layers'
import { DEFAULT_BRIEF, type PrintPage } from '@/lib/print/types'

/**
 * POST { op, ... } — the Layers surface (/print/layers), all on Nano Banana 3.
 *
 *   ideas    { productKey, brief, avoid?, refs? }        → { ideas }        (four specs, drawn at 2K; refs = logo/product/photo)
 *   begin    { productKey, ideaUrl }                     → { layers, width, height, flatUrl }  (one layer: the design)
 *   develop  { productKey, ideaUrl }                     → { layers, width, height, rawUrl, flatUrl }  (split it all)
 *   lift     { layer, point, sheet }                     → { layer, backgroundUrl }  (tap to lift)
 *   paint    { layer, mask, instruction, sheet }         → { url }          (hard-mask edit of the background)
 *   talk     { layers, sheet, previousId?, instruction } → { url, id, continued }  (chained edits)
 *   retype   { layers, sheet }                           → { svg, width, height }  (the design as live-type SVG)
 *   edit     { layer, sheet, instruction, brief }        → { url, box }      (one foreground layer)
 *   restyle  { layer, instruction, brief, layers?, sheet? } → { url }        (the background; layers for contrast)
 *   add      { prompt, sheet }                           → { layer }
 *   refit    { layers, sheet, toProductKey, brief }      → { layers, width, height }
 *   print    { productKey, layers, sheet }               → { url, width, height, dpi, upscaled }
 *   type     { productKey, idea: { concept, words } }    → { svg, width, height }
 *   studio   { productKey, name, print: {url,width,height} } → { designId }
 *
 * Every response carries `cents`, what the call cost. Projects themselves are kept in
 * the browser; only images are stored here.
 */

export const maxDuration = 300

const KINDS: LayerKind[] = ['background', 'image', 'words', 'mark']
const ok = (u: unknown): u is string => typeof u === 'string' && (isOwnImageUrl(u) || u.startsWith('data:image/'))
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

function cleanLayer(input: unknown): Layer | null {
  const l = input as Partial<Layer> | null
  if (!l || !ok(l.url) || !KINDS.includes(l.kind as LayerKind)) return null
  const b = (l.box ?? {}) as Partial<Layer['box']>
  return {
    id: typeof l.id === 'string' ? l.id.slice(0, 24) : nanoid(8),
    name: typeof l.name === 'string' ? l.name.slice(0, 60) : 'Layer',
    kind: l.kind as LayerKind,
    url: l.url,
    box: l.kind === 'background' ? { x: 0, y: 0, w: 1, h: 1 } : clampBox({ x: num(b.x), y: num(b.y), w: num(b.w, 0.3), h: num(b.h, 0.3) }),
    hidden: !!l.hidden,
    edits: num(l.edits),
  }
}

function cleanSheet(input: unknown): { width: number; height: number } | null {
  const s = input as { width?: unknown; height?: unknown } | null
  const width = Math.round(num(s?.width))
  const height = Math.round(num(s?.height))
  return width >= 64 && height >= 64 && width <= 12000 && height <= 12000 ? { width, height } : null
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** A data URL from the browser, decoded; null unless it's a PNG/JPEG/WebP within the size cap. */
function dataImage(v: unknown, maxBytes = 3_000_000): { data: Buffer; mime: string } | null {
  if (typeof v !== 'string') return null
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(v)
  if (!m) return null
  const data = Buffer.from(m[2], 'base64')
  return data.length > 0 && data.length <= maxBytes ? { data, mime: m[1] } : null
}

const cleanLayers = (v: unknown) => (Array.isArray(v) ? v.slice(0, 16).map(cleanLayer).filter((l): l is Layer => !!l) : [])

export async function POST(request: Request) {
  const userId = await printUser()
  if (!userId) return NextResponse.json({ error: 'Sign in to use the print studio.' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body.op !== 'string') return NextResponse.json({ error: 'Bad request' }, { status: 400 })

  const { keys, quotaExhausted, quotaMessage } = await printProviderKeys(userId)
  const apiKey = keys.google?.apiKey
  if (!apiKey) {
    return NextResponse.json(
      { error: quotaExhausted ? quotaMessage ?? 'This account is out of AI quota.' : 'Layers runs on Nano Banana 3, which needs a Google key. Add one in Settings → AI.' },
      { status: quotaExhausted ? 403 : 400 },
    )
  }
  const ctx: LayerCtx = { userId, apiKey }
  const product = typeof body.productKey === 'string' ? catalogProduct(body.productKey) : undefined
  const brief = text(body.brief, 1500)

  try {
    let result: Record<string, unknown>
    switch (body.op) {
      case 'ideas': {
        if (!product) return NextResponse.json({ error: 'Pick a product.' }, { status: 400 })
        if (!brief) return NextResponse.json({ error: 'Say what it’s for.' }, { status: 400 })
        const avoid = Array.isArray(body.avoid) ? body.avoid.filter((a): a is string => typeof a === 'string').slice(0, 12).map((a) => a.slice(0, 60)) : []
        const refs: Reference[] = (Array.isArray(body.refs) ? body.refs : [])
          .slice(0, 4)
          .map((r: { kind?: unknown; data?: unknown }) => {
            const img = dataImage(r?.data)
            const kind = r?.kind === 'logo' || r?.kind === 'product' || r?.kind === 'photo' ? r.kind : 'photo'
            return img ? { kind, ...img } : null
          })
          .filter((r): r is Reference => !!r)
        result = await ideas(ctx, product.spec, brief, avoid, refs)
        break
      }
      case 'begin': {
        if (!product || !ok(body.ideaUrl)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await begin(ctx, body.ideaUrl, product.spec)
        break
      }
      case 'lift': {
        const layer = cleanLayer(body.layer)
        const sheet = cleanSheet(body.sheet)
        const p = body.point as { x?: unknown; y?: unknown } | undefined
        const point = { x: num(p?.x, -1), y: num(p?.y, -1) }
        if (!layer || layer.kind !== 'background' || !sheet || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await lift(ctx, layer.url, point, sheet)
        break
      }
      case 'paint': {
        const layer = cleanLayer(body.layer)
        const sheet = cleanSheet(body.sheet)
        const mask = dataImage(body.mask)
        const instruction = text(body.instruction, 600)
        if (!layer || layer.kind !== 'background' || !sheet || !mask) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        if (!instruction) return NextResponse.json({ error: 'Say what should go there.' }, { status: 400 })
        result = await paint(ctx, layer.url, mask.data, instruction, sheet)
        break
      }
      case 'talk': {
        const sheet = cleanSheet(body.sheet)
        const layers = cleanLayers(body.layers)
        const instruction = text(body.instruction, 600)
        const previousId = typeof body.previousId === 'string' && /^[\w-]{4,200}$/.test(body.previousId) ? body.previousId : null
        if (!sheet || !layers.length || !instruction) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await talk(ctx, { layers, sheet, previousId, instruction })
        break
      }
      case 'retype': {
        const sheet = cleanSheet(body.sheet)
        const layers = cleanLayers(body.layers)
        if (!sheet || !layers.length) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await retype(ctx, layers, sheet)
        break
      }
      case 'develop': {
        if (!product || !ok(body.ideaUrl)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await develop(ctx, body.ideaUrl, product.spec)
        break
      }
      case 'edit': {
        const layer = cleanLayer(body.layer)
        const sheet = cleanSheet(body.sheet)
        const instruction = text(body.instruction, 600)
        if (!layer || !sheet || !instruction || layer.kind === 'background') return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await editLayer(ctx, layer, sheet, instruction, brief)
        break
      }
      case 'restyle': {
        const layer = cleanLayer(body.layer)
        const instruction = text(body.instruction, 600)
        if (!layer || !instruction) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        const sheet = cleanSheet(body.sheet)
        const layers = Array.isArray(body.layers) ? body.layers.slice(0, 12).map(cleanLayer).filter((l): l is Layer => !!l) : []
        result = await restyleBackground(ctx, layer.url, instruction, brief, sheet && layers.length ? { layers, sheet } : undefined)
        break
      }
      case 'add': {
        const sheet = cleanSheet(body.sheet)
        const prompt = text(body.prompt, 400)
        if (!sheet || !prompt) return NextResponse.json({ error: 'Say what to add.' }, { status: 400 })
        result = await addElement(ctx, prompt, sheet)
        break
      }
      case 'refit': {
        const to = typeof body.toProductKey === 'string' ? catalogProduct(body.toProductKey) : undefined
        const sheet = cleanSheet(body.sheet)
        const layers = Array.isArray(body.layers) ? body.layers.slice(0, 12).map(cleanLayer).filter((l): l is Layer => !!l) : []
        if (!to || !sheet || !layers.length) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await refitToProduct(ctx, layers, sheet, to.spec, brief)
        break
      }
      case 'print': {
        const sheet = cleanSheet(body.sheet)
        const layers = Array.isArray(body.layers) ? body.layers.slice(0, 12).map(cleanLayer).filter((l): l is Layer => !!l) : []
        if (!product || !sheet || !layers.length) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
        result = await printFile(ctx, layers, sheet, product.spec)
        break
      }
      case 'type': {
        const idea = body.idea as { concept?: unknown; words?: unknown } | undefined
        const concept = text(idea?.concept, 3000)
        const words = text(idea?.words, 400)
        if (!product || !concept || !words) return NextResponse.json({ error: 'Pick an idea first.' }, { status: 400 })
        result = await liveType(ctx, product.spec, { concept, words })
        break
      }
      case 'studio': {
        const print = body.print as { url?: unknown; width?: unknown; height?: unknown } | undefined
        if (!product || !print || !ok(print.url)) return NextResponse.json({ error: 'Make the print file first.' }, { status: 400 })
        const at = now()
        const spec = { ...product.spec, pages: product.spec.pages.slice(0, 1) }
        const pages: PrintPage[] = [
          {
            id: nanoid(8),
            label: spec.pages[0]?.label ?? 'Front',
            current: 0,
            versions: [
              {
                id: nanoid(8),
                url: print.url,
                width: num(print.width),
                height: num(print.height),
                rawUrl: print.url,
                rawWidth: num(print.width),
                rawHeight: num(print.height),
                model: 'google:gemini-nano-banana-3',
                mode: 'upscale',
                prompt: 'Made in Layers',
                at,
              },
            ],
          },
        ]
        const id = nanoid(12)
        await db.insert(printDesigns).values({
          id,
          userId,
          name: text(body.name, 120) || `Layers ${product.name.toLowerCase()}`,
          spec: JSON.stringify(spec),
          brandId: null,
          brief: JSON.stringify(DEFAULT_BRIEF),
          pages: JSON.stringify(pages),
          renders: 0,
          spendCents: 0,
          createdAt: at,
          updatedAt: at,
        })
        return NextResponse.json({ designId: id, cents: 0 })
      }
      default:
        return NextResponse.json({ error: 'Unknown operation' }, { status: 400 })
    }
    await recordPrintUsage(userId, 'print-layers').catch(() => {})
    return NextResponse.json(result)
  } catch (err) {
    const status = err instanceof Nb3Error ? err.status : 500
    const message = err instanceof Error ? err.message : 'Something went wrong'
    console.error('[print/layers]', body.op, message)
    return NextResponse.json({ error: message }, { status })
  }
}
