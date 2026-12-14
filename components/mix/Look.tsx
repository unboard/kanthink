'use client'

import { memo, useMemo } from 'react'
import { sideways } from './Sheet'
import { sized } from '@/lib/mix/browser'
import { fillPattern, safeHex, shapeMarkup } from '@/lib/mix/render'
import { PATTERNS, SHAPES } from '@/lib/mix/shapes'
import type { Fill, Piece, Plan, ShapeEl, WordsEl } from '@/lib/mix/types'

/**
 * What a chosen shape or run of words is, and what's inside it: a color, a pattern, or
 * pieces from the mix. Every row is the thing itself, drawn small, and one tap is the
 * whole job.
 */

const FORMS = ['rect', 'ellipse', ...SHAPES.map((s) => s.key)]
const NAMES: Record<string, string> = { rect: 'Rectangle', ellipse: 'Oval' }
/** Wide ones are drawn wide, so a wave along an edge looks like one. */
const WIDE = /^(edge-|bunting|underline|squiggle|tape|brush|ticket|coupon|pennant|arrow|wavy|torn)/

const ShapeRow = memo(function ShapeRow({ on, pick }: { on: string; pick: (key: string) => void }) {
  return (
    <div className="mix-look-row" onWheel={sideways} role="group" aria-label="Shape">
      {FORMS.map((key) => {
        const w = WIDE.test(key) ? 52 : 34
        const h = WIDE.test(key) ? 24 : 34
        return (
          <button
            key={key}
            type="button"
            className="mix-look-shape"
            aria-pressed={on === key}
            aria-label={NAMES[key] ?? key.replace(/-/g, ' ')}
            onClick={() => pick(key)}
            // Our own shapes, drawn by shapes.ts.
            dangerouslySetInnerHTML={{ __html: `<svg width="${w}" height="${h}" viewBox="-1 -1 ${w + 2} ${h + 2}" aria-hidden="true">${shapeMarkup({ shape: key, x: 0, y: 0, w, h }, 'fill="currentColor"')}</svg>` }}
          />
        )
      })}
    </div>
  )
})

const Dots = ({ label, plan, on, pick }: { label: string; plan: Plan; on?: string; pick: (hex: string, more?: boolean) => void }) => (
  <div className="mix-look-row" onWheel={sideways} role="group" aria-label={label}>
    {plan.palette.map((c) => (
      <button key={c.hex} type="button" className="mix-look-dot" aria-pressed={on?.toLowerCase() === c.hex.toLowerCase()} aria-label={c.name} title={c.name} style={{ background: c.hex }} onClick={() => pick(c.hex)} />
    ))}
    <label className="mix-look-dot is-any" title="Any color">
      <span className="sr-only">Any color</span>
      <input type="color" value={safeHex(on, '#888888')} onChange={(e) => pick(e.target.value, true)} />
    </label>
  </div>
)

export function Look({ el, plan, pieces, onChange }: { el: ShapeEl | WordsEl; plan: Plan; pieces: Piece[]; onChange: (el: ShapeEl | WordsEl, more?: boolean) => void }) {
  const color = safeHex(el.t === 'shape' ? el.fill : el.color, plan.palette[0]?.hex ?? '#111111')
  const other = plan.palette.find((c) => c.hex.toLowerCase() !== color.toLowerCase())?.hex ?? '#ffffff'
  const inside = el.inside
  const ink = safeHex(inside?.ink, other)
  const withColor = (hex: string): ShapeEl | WordsEl => (el.t === 'shape' ? { ...el, fill: hex } : { ...el, color: hex })
  const fill = (f: Fill | undefined) => onChange({ ...el, inside: f })

  const patterns = useMemo(
    () =>
      PATTERNS.map((p) => ({
        key: p.key,
        about: p.about,
        html: `<svg width="46" height="46" aria-hidden="true"><defs>${fillPattern(`lk${p.key.replace(/\W/g, '')}`, { pattern: p.key, ink, size: 20 }, { x: 0, y: 0, w: 46, h: 46 }, color, new Map(), () => '')}</defs><rect width="46" height="46" fill="url(#lk${p.key.replace(/\W/g, '')})"/></svg>`,
      })),
    [color, ink],
  )
  const mine = useMemo(() => {
    const rank = (p: Piece) => (p.role === 'texture' ? 0 : p.opaque ? 1 : 2)
    return pieces.filter((p) => !p.tossed && p.role !== 'logo').sort((a, b) => rank(a) - rank(b))
  }, [pieces])
  const tapPiece = (p: Piece) => {
    const now = inside?.pieces ?? []
    if (now.includes(p.id)) {
      const left = now.filter((x) => x !== p.id)
      return fill(left.length ? { ...inside, pieces: left } : undefined)
    }
    const whole = p.opaque || p.role === 'texture'
    // Cutouts are strewn together, up to four of them. Anything else fills it alone.
    const loose = !whole && now.every((id) => mine.some((m) => m.id === id && !m.opaque && m.role !== 'texture'))
    fill({ pieces: loose ? [...now, p.id].slice(-4) : [p.id], ...(loose && inside?.size ? { size: inside.size } : {}) })
  }
  const first = mine.find((p) => p.id === inside?.pieces?.[0])
  const repeats = !!inside && (!!inside.pattern || !first?.opaque || first.role === 'texture')
  const base = inside?.pattern ? 44 : first?.role === 'texture' ? 300 : 120

  return (
    <div data-keep className="mix-panel mix-look" onPointerDown={(e) => e.stopPropagation()}>
      {el.t === 'shape' && <ShapeRow on={el.shape} pick={(shape) => onChange({ ...el, shape, points: undefined })} />}
      <Dots label="Color" plan={plan} on={color} pick={(hex, more) => onChange(inside?.pieces ? { ...withColor(hex), inside: undefined } : withColor(hex), more)} />
      {inside?.pattern && <Dots label="Pattern color" plan={plan} on={ink} pick={(hex, more) => onChange({ ...el, inside: { ...inside, ink: hex } }, more)} />}
      <div className="mix-look-row" onWheel={sideways} role="group" aria-label="What’s inside">
        <button type="button" className="mix-look-tile" aria-pressed={!inside} aria-label="Plain color" style={{ background: color }} onClick={() => fill(undefined)} />
        {patterns.map((p) => (
          <button key={p.key} type="button" className="mix-look-tile" aria-pressed={inside?.pattern === p.key} aria-label={p.about} onClick={() => fill({ pattern: p.key, ink, ...(inside?.pattern && inside.size ? { size: inside.size } : {}) })} dangerouslySetInnerHTML={{ __html: p.html }} />
        ))}
      </div>
      <div className="mix-look-row" onWheel={sideways} role="group" aria-label="Pieces from this mix">
        {mine.map((p) => (
          <button key={p.id} type="button" className="mix-look-tile" aria-pressed={!!inside?.pieces?.includes(p.id)} aria-label={p.name} title={p.name} onClick={() => tapPiece(p)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={sized(p.url, 160)} alt="" loading="lazy" draggable={false} style={{ objectFit: p.opaque ? 'cover' : 'contain' }} />
          </button>
        ))}
      </div>
      {repeats && (
        <label className="mix-look-size">
          <span>Smaller</span>
          <input type="range" min={-2} max={2} step={0.05} value={Math.log2((inside!.size ?? base) / base)} aria-label="Size of the pattern" onChange={(e) => onChange({ ...el, inside: { ...inside!, size: Math.round(base * 2 ** Number(e.target.value)) } }, true)} />
          <span>Bigger</span>
        </label>
      )}
    </div>
  )
}
