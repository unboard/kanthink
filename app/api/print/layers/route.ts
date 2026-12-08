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
  develop,
  editLayer,
  ideas,
  liveType,
  printFile,
  refitToProduct,
  restyleBackground,
  type LayerCtx,
} from '@/lib/print/server/layers'
import { DEFAULT_BRIEF, type PrintPage } from '@/lib/print/types'

/**
 * POST { op, ... } — the Layers surface (/print/layers), all on Nano Banana 3.
 *
 *   ideas    { productKey, brief, avoid? }               → { ideas }        (four concepts, drawn at 1K)
 *   develop  { productKey, ideaUrl }                     → { layers, width, height, rawUrl, flatUrl }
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
        result = await ideas(ctx, product.spec, brief, avoid)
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
