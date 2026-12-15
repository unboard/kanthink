import { shapePath } from '../print/spec'
import type { Format } from './formats'
import { patternOf, shapeOf } from './shapes'
import { fillFacts, type Box, type Facts, type Fill, type Piece, type Plan, type ShapeEl, type Side } from './types'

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
  /** Where a piece's picture comes from, or with `ink`, one of its inks' masks. */
  src?: (p: Piece, ink?: number) => string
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

/** The outline of a shape, where it sits. */
export function shapeMarkup(el: Pick<ShapeEl, 'shape' | 'points' | 'radius'> & Box, attrs: string): string {
  const { x, y, w, h } = el
  const lib = shapeOf(el.shape)
  if (lib) return `<path ${attrs} fill-rule="evenodd" d="${shift(lib.draw(w, h), x, y)}"/>`
  if (el.shape === 'ellipse') return `<ellipse ${attrs} cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}"/>`
  if (el.shape === 'poly' && el.points?.length) return `<polygon ${attrs} points="${el.points.map(([px, py]) => `${n(x + (px / 100) * w)},${n(y + (py / 100) * h)}`).join(' ')}"/>`
  return `<rect ${attrs} x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(el.radius ?? 0, w / 2, h / 2))}"/>`
}

/** A path moved, so it needs no transform of its own and a fill inside it stays put. */
function shift(d: string, dx: number, dy: number): string {
  return d.replace(/([MLHVCSQTAZhvacslqtmz])([^MLHVCSQTAZhvacslqtmz]*)/g, (_, c: string, rest: string) => {
    if (c === 'Z' || c === 'z' || c === c.toLowerCase()) return c + rest
    const v = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    if (c === 'H') return c + v.map((x) => n(x + dx)).join(' ')
    if (c === 'V') return c + v.map((y) => n(y + dy)).join(' ')
    if (c === 'A') return c + v.map((a, i) => (i % 7 === 5 ? n(a + dx) : i % 7 === 6 ? n(a + dy) : String(a))).join(' ')
    return c + v.map((a, i) => n(a + (i % 2 ? dy : dx))).join(' ')
  })
}

const tintFilter = (id: string, color: string) =>
  `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feFlood flood-color="${color}"/><feComposite in2="SourceAlpha" operator="in"/></filter>`

/** How big one repeat is when nobody said. */
const repeatOf = (inside: Fill, some: Piece[]) => Math.max(4, Math.min(1200, inside.size ?? (inside.pattern ? 44 : some.some((p) => p.role === 'texture') ? 300 : 120)))

/**
 * What goes inside a shape, as an SVG pattern pinned to the shape's corner. Surfaces are
 * repeated mirrored, so any picture of one has no seam; cutouts are strewn the way printed
 * fabric is, alternate columns dropped by half. Null when there's nothing to fill with.
 */
export function fillPattern(id: string, inside: Fill, box: Box, under: string, byId: Map<string, Piece>, href: (p: Piece) => string): string | null {
  const ink = safeHex(inside.ink, '#111111')
  const open = (w: number, h: number, k = 1) => `<pattern id="${id}" patternUnits="userSpaceOnUse" x="0" y="0" width="${n(w)}" height="${n(h)}" patternTransform="translate(${n(box.x)} ${n(box.y)})${k === 1 ? '' : ` scale(${k.toFixed(3)})`}">`
  const lib = patternOf(inside.pattern)
  if (lib) return `${open(lib.w, lib.h, repeatOf(inside, []))}<rect width="${lib.w}" height="${lib.h}" fill="${under}"/>${lib.draw(ink)}</pattern>`
  const some = (inside.pieces ?? []).flatMap((p) => byId.get(p) ?? []).slice(0, 4)
  if (!some.length) return null
  const size = repeatOf(inside, some)
  const first = some[0]
  const img = (p: Piece, x: number, y: number, w: number, h: number, fit: string, more = '') => `<image href="${href(p)}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="${fit}"${more}/>`
  if (first.role === 'texture') {
    const [w, h] = [size, (size * first.h) / first.w]
    // A hair of overlap, or the joins show as pale lines.
    const one = img(first, -0.3, -0.3, w + 0.6, h + 0.6, 'none')
    return `${open(w * 2, h * 2)}${one}<g transform="translate(${n(w * 2)} 0) scale(-1 1)">${one}</g><g transform="translate(0 ${n(h * 2)}) scale(1 -1)">${one}</g><g transform="translate(${n(w * 2)} ${n(h * 2)}) scale(-1 -1)">${one}</g></pattern>`
  }
  if (first.opaque) return `${open(box.w, box.h)}${img(first, 0, 0, box.w, box.h, 'xMidYMid slice')}</pattern>`
  const T = size * 2
  const art = size * 0.8
  let body = `<rect width="${n(T)}" height="${n(T)}" fill="${under}"/>`
  const tint = inside.ink ? ` filter="url(#${id}t)"` : ''
  for (let i = 0; i < 4; i++) {
    const p = some[[0, 1, 2, 3][i] % some.length]
    const col = i % 2
    const cx = (col + 0.5) * size
    const cy = (Math.floor(i / 2) + (col ? 0.75 : 0.25)) * size
    const turn = [-14, 18, 9, -22][i]
    for (const dy of cy + art / 2 > T ? [0, -T] : cy - art / 2 < 0 ? [0, T] : [0]) body += `<g transform="rotate(${turn} ${n(cx)} ${n(cy + dy)})">${img(p, cx - art / 2, cy + dy - art / 2, art, art, 'xMidYMid meet', tint)}</g>`
  }
  return `${inside.ink ? tintFilter(`${id}t`, ink) : ''}${open(T, T)}${body}</pattern>`
}

export function sideSvg(side: Side, format: Format, plan: Pick<Plan, 'fonts' | 'palette'>, pieces: Piece[], facts: Facts, measure: Measure, opts: RenderOpts): string {
  const { W, H } = format
  const byId = new Map(pieces.map((p) => [p.id, p]))
  const defs: string[] = []
  const body: string[] = []
  const ink = plan.palette[0]?.hex ?? '#111111'
  const href = (p: Piece, ink?: number) => esc(opts.src ? opts.src(p, ink) : ink == null ? p.url : p.inks![ink].url)
  const shadowId = `${opts.uid}shadow`
  const shade = () => {
    if (!defs.some((d) => d.includes(`"${shadowId}"`)))
      defs.push(`<filter id="${shadowId}" x="-.2" y="-.2" width="1.4" height="1.4" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#10151a" flood-opacity=".34"/></filter>`)
    return ` filter="url(#${shadowId})"`
  }
  /** The paint for something: its own color, or what's inside it. */
  const paint = (el: { id: string; inside?: Fill }, box: Box, color: string) => {
    if (!el.inside) return color
    const id = `${opts.uid}f${el.id.replace(/\W/g, '')}`
    const p = fillPattern(id, el.inside, box, color, byId, href)
    if (!p) return color
    defs.push(p)
    return `url(#${id})`
  }
  for (const el of side.els) {
    const cx = el.x + el.w / 2
    const cy = el.y + el.h / 2
    const turn = el.rot ? `rotate(${n(el.rot)} ${n(cx)} ${n(cy)})` : ''
    const attrs = `data-el="${esc(el.id)}"${el.opacity != null && el.opacity < 1 ? ` opacity="${n(el.opacity)}"` : ''}${opts.hidden?.has(el.id) ? ' visibility="hidden"' : ''}`
    if (el.t === 'piece') {
      const p = byId.get(el.piece)
      if (!p) continue
      const flip = el.flip ? ` translate(${n(2 * cx)} 0) scale(-1 1)` : ''
      let filter = ''
      const tint = el.tint && !p.opaque ? safeHex(el.tint, '') : ''
      if (tint) {
        const id = `${opts.uid}t${tint.slice(1)}`
        if (!defs.some((d) => d.includes(`"${id}"`)))
          defs.push(tintFilter(id, tint))
        filter = ` filter="url(#${id})"`
      }
      const fit = `x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" preserveAspectRatio="${el.cover ? 'xMidYMid slice' : 'xMidYMid meet'}"`
      // A logo in other colors: its inks laid back over each other, each filled with its own.
      const inks = !tint && el.inks?.length && p.inks?.length ? p.inks : null
      const art = inks
        ? inks
            .map((k, i) => {
              const c = el.inks![i] == null ? k.hex : el.inks![i] ? safeHex(el.inks![i], k.hex) : ''
              if (!c) return ''
              const id = `${opts.uid}t${c.slice(1)}`
              if (!defs.some((d) => d.includes(`"${id}"`))) defs.push(tintFilter(id, c))
              return `<image href="${href(p, i)}" ${fit} filter="url(#${id})"/>`
            })
            .join('')
        : `<image href="${href(p)}" ${fit}${filter}/>`
      body.push(`<g ${attrs}${turn || flip ? ` transform="${turn}${flip}"` : ''}${el.shadow ? shade() : ''}>${art}</g>`)
    } else if (el.t === 'shape') {
      const fill = safeHex(el.fill, ink)
      const inner = el.line ? `fill="none" stroke="${paint(el, el, fill)}" stroke-width="${n(el.line)}" stroke-linejoin="round"` : `fill="${paint(el, el, fill)}"`
      body.push(shapeMarkup(el, `${attrs}${turn ? ` transform="${turn}"` : ''}${el.shadow ? shade() : ''} ${inner}`))
    } else {
      const f = fitWords(el, plan, facts, measure)
      const family = el.font === 'display' ? plan.fonts.display : plan.fonts.text
      const weight = el.weight ?? (el.font === 'display' ? plan.fonts.displayWeight : 500)
      body.push(
        `<g ${attrs}${turn ? ` transform="${turn}"` : ''}><rect x="${n(f.ink.x)}" y="${n(f.ink.y)}" width="${n(f.ink.w)}" height="${n(f.ink.h)}" fill="transparent"/><text font-family="'${esc(family)}', sans-serif" font-weight="${weight}" font-size="${n(f.size)}"${el.track ? ` letter-spacing="${n(el.track * f.size)}"` : ''} fill="${paint(el, f.ink, safeHex(el.color, ink))}">${f.lines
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
