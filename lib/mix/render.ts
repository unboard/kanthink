import { shapePath } from '../print/spec'
import type { Format } from './formats'
import { fillFacts, type Facts, type Piece, type Plan, type Side } from './types'

/**
 * A board as SVG, built as a string so the page, the PNG, the PDF and the SVG download
 * are the same drawing. Everything variable is escaped or checked here; nothing a
 * model wrote reaches the markup any other way.
 */

/** Ink extents of one line at 100px. */
export type Measure = (text: string, family: string, weight: number) => { w: number; up: number; down: number }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const n = (v: number) => String(Math.round(v * 100) / 100)
/** Models write colors with and without the #. */
export const safeHex = (c: string | undefined, fallback: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec((c ?? '').trim())
  return m ? `#${m[1].toLowerCase()}` : fallback
}

export interface Fitted {
  size: number
  lines: { text: string; x: number; y: number; w: number }[]
  /** Where the ink actually lands. */
  ink: { x: number; y: number; w: number; h: number }
}

type Words = Extract<Side['els'][number], { t: 'words' }>

/** The biggest type that fits its box. Lines break where the layout broke them, or anywhere when `wrap`. */
export function fitWords(el: Words, plan: Pick<Plan, 'fonts'>, facts: Facts, measure: Measure): Fitted {
  const family = el.font === 'display' ? plan.fonts.display : plan.fonts.text
  const weight = el.weight ?? (el.font === 'display' ? plan.fonts.displayWeight : 500)
  const track = el.track ?? 0
  const lead = el.lead ?? (el.font === 'display' ? 0.95 : 1.3)
  const source = fillFacts(el.text, facts).split('\n').map((s) => s.trim()).filter(Boolean)
  const m = (t: string) => {
    const r = measure(t, family, weight)
    return { w: r.w / 100 + track * Math.max(0, [...t].length - 1), up: r.up / 100, down: r.down / 100 }
  }
  const layout = (size: number): string[] => {
    if (!el.wrap) return source
    const out: string[] = []
    for (const para of source) {
      let line = ''
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word
        if (line && m(next).w * size > el.w) {
          out.push(line)
          line = word
        } else line = next
      }
      if (line) out.push(line)
    }
    return out
  }
  const extent = (lines: string[], size: number) => {
    const ms = lines.map(m)
    const w = Math.max(0, ...ms.map((x) => x.w)) * size
    const up = (ms[0]?.up ?? 0.7) * size
    const down = (ms[ms.length - 1]?.down ?? 0) * size
    return { ms, w, up, h: up + down + (lines.length - 1) * lead * size }
  }
  let lo = 1
  let hi = 1600
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    const e = extent(layout(mid), mid)
    if (e.w <= el.w + 0.01 && e.h <= el.h + 0.01) lo = mid
    else hi = mid
  }
  const size = lo
  const lines = layout(size)
  const e = extent(lines, size)
  const top = el.y + (el.h - e.h) / 2
  const at = (w: number) => (el.align === 'left' ? el.x : el.align === 'right' ? el.x + el.w - w : el.x + (el.w - w) / 2)
  return {
    size,
    lines: lines.map((text, i) => ({ text, x: at(e.ms[i].w * size), y: top + e.up + i * lead * size, w: e.ms[i].w * size })),
    ink: { x: at(e.w), y: top, w: e.w, h: e.h },
  }
}

export interface RenderOpts {
  /** Swap piece URLs, e.g. for data URIs in an export or small thumbnails on the page. */
  src?: (p: Piece) => string
  fontCss?: string
  /** Prefix for ids, so several boards can share a document. */
  uid: string
  /** Clip to the finished shape (on the page); off for print files, which keep their bleed. */
  clip?: boolean
  width?: number
  height?: number
  hidden?: Set<string>
  /** Part of a canvas on the page: `over` is drawn above the rest, `loose` is in someone's hand and isn't cropped. */
  layer?: 'over' | 'loose'
}

export function sideSvg(side: Side, format: Format, plan: Pick<Plan, 'fonts' | 'palette'>, pieces: Piece[], facts: Facts, measure: Measure, opts: RenderOpts): string {
  const { W, H } = format
  const byId = new Map(pieces.map((p) => [p.id, p]))
  const defs: string[] = []
  const body: string[] = []
  const ink = plan.palette[0]?.hex ?? '#111111'
  for (const el of side.els) {
    const cx = el.x + el.w / 2
    const cy = el.y + el.h / 2
    const turn = el.rot ? `rotate(${n(el.rot)} ${n(cx)} ${n(cy)})` : ''
    const attrs = `data-el="${esc(el.id)}"${el.opacity != null && el.opacity < 1 ? ` opacity="${n(el.opacity)}"` : ''}${opts.hidden?.has(el.id) ? ' visibility="hidden"' : ''}`
    if (el.t === 'piece') {
      const p = byId.get(el.piece)
      if (!p) continue
      const href = esc(opts.src ? opts.src(p) : p.url)
      const flip = el.flip ? ` translate(${n(2 * cx)} 0) scale(-1 1)` : ''
      let filter = ''
      const tint = el.tint && !p.opaque ? safeHex(el.tint, '') : ''
      if (tint) {
        const id = `${opts.uid}t${tint.slice(1)}`
        if (!defs.some((d) => d.includes(`"${id}"`)))
          defs.push(`<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feFlood flood-color="${tint}"/><feComposite in2="SourceAlpha" operator="in"/></filter>`)
        filter = ` filter="url(#${id})"`
      }
      body.push(
        `<g ${attrs}${turn || flip ? ` transform="${turn}${flip}"` : ''}><image href="${href}" x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" preserveAspectRatio="${el.cover ? 'xMidYMid slice' : 'xMidYMid meet'}"${filter}/></g>`,
      )
    } else if (el.t === 'shape') {
      const fill = safeHex(el.fill, ink)
      const t = turn ? ` transform="${turn}"` : ''
      if (el.shape === 'ellipse') body.push(`<ellipse ${attrs}${t} cx="${n(cx)}" cy="${n(cy)}" rx="${n(el.w / 2)}" ry="${n(el.h / 2)}" fill="${fill}"/>`)
      else if (el.shape === 'poly' && el.points?.length)
        body.push(`<polygon ${attrs}${t} points="${el.points.map(([px, py]) => `${n(el.x + (px / 100) * el.w)},${n(el.y + (py / 100) * el.h)}`).join(' ')}" fill="${fill}"/>`)
      else body.push(`<rect ${attrs}${t} x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" rx="${n(Math.min(el.radius ?? 0, el.w / 2, el.h / 2))}" fill="${fill}"/>`)
    } else {
      const f = fitWords(el, plan, facts, measure)
      const family = el.font === 'display' ? plan.fonts.display : plan.fonts.text
      const weight = el.weight ?? (el.font === 'display' ? plan.fonts.displayWeight : 500)
      body.push(
        `<g ${attrs}${turn ? ` transform="${turn}"` : ''}><rect x="${n(f.ink.x)}" y="${n(f.ink.y)}" width="${n(f.ink.w)}" height="${n(f.ink.h)}" fill="transparent"/><text font-family="'${esc(family)}', sans-serif" font-weight="${weight}" font-size="${n(f.size)}"${el.track ? ` letter-spacing="${n(el.track * f.size)}"` : ''} fill="${safeHex(el.color, ink)}">${f.lines
          .map((l) => `<tspan x="${n(l.x)}" y="${n(l.y)}">${esc(l.text)}</tspan>`)
          .join('')}</text></g>`,
      )
    }
  }
  let clip = ''
  if (opts.clip && opts.layer !== 'loose') {
    const d = format.spec ? shapePath(format.spec, 0) : null
    const id = `${opts.uid}clip`
    const { trim } = format
    const box = `<rect x="${n(trim.x)}" y="${n(trim.y)}" width="${n(trim.w)}" height="${n(trim.h)}"/>`
    const unit = format.spec ? W / (format.spec.widthIn + 2 * format.spec.bleedIn) : 1
    defs.push(`<clipPath id="${id}">${d ? `<path d="${d}" clip-rule="evenodd" transform="scale(${unit})"/>` : box}</clipPath>`)
    clip = ` clip-path="url(#${id})"`
  }
  const view = opts.clip ? format.trim : { x: 0, y: 0, w: W, h: H }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(view.x)} ${n(view.y)} ${n(view.w)} ${n(view.h)}" width="${opts.width ?? '100%'}" height="${opts.height ?? '100%'}"${opts.layer === 'loose' ? ' overflow="visible"' : ''}>${opts.fontCss ? `<style>${opts.fontCss}</style>` : ''}<defs>${defs.join('')}</defs><g${clip}>${opts.layer ? '' : `<rect x="0" y="0" width="${n(W)}" height="${n(H)}" fill="${safeHex(side.bg, '#ffffff')}"/>`}${body.join('')}</g></svg>`
}

/** What a careful eye would flag, measured rather than guessed. Handed to the second look. */
export function checkSide(side: Side, format: Format, plan: Pick<Plan, 'fonts'>, facts: Facts, measure: Measure): string[] {
  const out: string[] = []
  const words = side.els.flatMap((e) => (e.t === 'words' ? [{ e, f: fitWords(e, plan, facts, measure) }] : []))
  const quote = (s: string) => `"${s.replace(/\n/g, ' ').slice(0, 40)}"`
  const { safe } = format
  for (const { e, f } of words) {
    if (f.size < format.minType) out.push(`${quote(e.text)} is too small to read (${(f.size / format.minType * 100).toFixed(0)}% of the minimum). Give it a bigger box or cut words.`)
    const k = f.ink
    if (!e.rot && (k.x < safe.x - 1 || k.y < safe.y - 1 || k.x + k.w > safe.x + safe.w + 1 || k.y + k.h > safe.y + safe.h + 1)) out.push(`${quote(e.text)} runs outside the safe area.`)
  }
  for (let i = 0; i < words.length; i++)
    for (let j = i + 1; j < words.length; j++) {
      const a = words[i].f.ink
      const b = words[j].f.ink
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`${quote(words[i].e.text)} and ${quote(words[j].e.text)} overlap.`)
    }
  return out
}
