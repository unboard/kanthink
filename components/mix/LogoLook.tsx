'use client'

import { useEffect, useState } from 'react'
import { sized } from '@/lib/mix/browser'
import { safeHex } from '@/lib/mix/render'
import type { Piece, PieceEl, Plan } from '@/lib/mix/types'
import { sideways } from './Sheet'

/**
 * A chosen logo and the ways it can be printed. A logo that separates into flat inks
 * (lib/mix/server/inks.ts) can wear the mix's colors ink by ink; any logo can go one
 * color or white. If the business has more than one logo (the mark alone, a stacked
 * one), those are here too. Every tile is the logo itself, drawn as it would print.
 */

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(safeHex(hex, '#888888').slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

type Way = { name: string; tint?: string; inks?: string[] }

const gap = (a: string, b: string) => {
  const [p, q] = [a, b].map((h) => [1, 3, 5].map((i) => parseInt(safeHex(h, '#888888').slice(i, i + 2), 16)))
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

/**
 * The versions worth offering, from the logo's own inks and the mix's palette (darkest
 * first). Colors too close to what it sits on are left out, or the logo would vanish.
 */
export function waysFor(piece: Piece, all: string[], ground?: string): Way[] {
  const palette = ground ? all.filter((c) => gap(c, ground) > 70) : all
  const dark = palette[0] ?? '#1c1c1e'
  const out: Way[] = [{ name: 'As it is' }]
  const inks = piece.inks ?? []
  if (inks.length > 1) {
    // Ink by ink: the darkest ink takes the darkest color, and so on up, then turned round.
    const byLight = inks.map((k, i) => ({ i, l: lum(k.hex) })).sort((a, b) => a.l - b.l)
    const spread = (shift: number) => {
      const cols = palette.length ? palette : [dark]
      const want: string[] = []
      byLight.forEach(({ i }, rank) => (want[i] = cols[(Math.round((rank * (cols.length - 1)) / Math.max(1, byLight.length - 1)) + shift) % cols.length]))
      return want
    }
    const seen = new Set<string>()
    for (const [name, shift] of [['In this mix’s colors', 0], ['Turned around', 1], ['Another way', 2]] as const) {
      const w = spread(shift)
      if (seen.has(w.join()) || w.every((c, i) => c.toLowerCase() === inks[i].hex.toLowerCase())) continue
      seen.add(w.join())
      out.push({ name, inks: w })
    }
    // For a dark ground: what was nearly black turns white, the rest keeps its color.
    out.push({ name: 'For a dark background', inks: inks.map((k) => (lum(k.hex) < 0.15 ? '#ffffff' : k.hex)) })
  }
  if (!piece.opaque) {
    out.push({ name: 'One color', tint: dark })
    if (palette[1]) out.push({ name: 'In the second color', tint: palette[Math.min(2, palette.length - 1)] })
    if (!ground || gap(ground, '#ffffff') > 70) out.push({ name: 'White', tint: '#ffffff' })
  }
  return out
}

/** The logo as it would print, from masks, so a white version shows on a dark tile. */
function Drawn({ piece, way, px = 160 }: { piece: Piece; way: Way; px?: number }) {
  const mask = (url: string) => ({ WebkitMaskImage: `url("${sized(url, px)}")`, maskImage: `url("${sized(url, px)}")` })
  if (way.inks && piece.inks)
    return (
      <>
        {piece.inks.map((k, i) => (way.inks![i] === '' ? null : <i key={i} className="mix-logo-ink" style={{ background: way.inks![i] || k.hex, ...mask(k.url) }} />))}
      </>
    )
  if (way.tint) return <i className="mix-logo-ink" style={{ background: way.tint, ...mask(piece.url) }} />
  /* eslint-disable-next-line @next/next/no-img-element */
  return <img src={sized(piece.url, px)} alt="" draggable={false} />
}

/** What a tile is drawn on: the canvas behind the logo when it's known, so what's shown is what it'll look like. */
const tileGround = (piece: Piece, way: Way, under?: string) => {
  if (under) return under
  const cols = way.tint ? [way.tint] : way.inks ? way.inks.filter(Boolean) : (piece.inks ?? []).map((k) => k.hex)
  return cols.length && cols.every((c) => lum(c) > 0.82) ? '#2b3437' : undefined
}

export function LogoLook({
  el,
  piece,
  logos,
  plan,
  under,
  onChange,
  toLogo,
  separate,
}: {
  el: PieceEl
  piece: Piece
  /** Every version of the logo in this mix. */
  logos: Piece[]
  plan: Plan
  /** The canvas color behind it. */
  under?: string
  onChange: (el: PieceEl, more?: boolean) => void
  /** Put another of its logos in this one's place. */
  toLogo: (p: Piece) => void
  /** Ask for its inks, once. */
  separate: (p: Piece) => void
}) {
  const [ink, setInk] = useState<number | null>(null)
  useEffect(() => {
    if (!piece.inks) separate(piece)
  }, [piece, separate])
  const palette = plan.palette.map((c) => c.hex)
  const ways = waysFor(piece, palette, under)
  const now: Way = { name: '', tint: el.tint, inks: el.inks }
  const same = (w: Way) => (w.tint ?? '') === (now.tint ?? '') && (w.inks ?? []).join() === (now.inks ?? []).join()
  const wear = (w: Way, more?: boolean) => onChange({ ...el, tint: w.tint, inks: w.inks }, more)
  const inks = piece.inks ?? []
  const current = inks.map((k, i) => (el.inks ? (el.inks[i] ?? k.hex) : k.hex))
  const setOne = (hex: string, more?: boolean) => wear({ name: '', inks: current.map((c, i) => (i === ink ? hex : c)) }, more)

  return (
    <div data-keep className="mix-panel mix-look" onPointerDown={(e) => e.stopPropagation()}>
      <div className="mix-look-row" onWheel={sideways} role="group" aria-label="Versions of the logo">
        {ways.map((w) => (
          <button key={w.name} type="button" className="mix-look-tile mix-logo-tile" aria-pressed={same(w)} aria-label={w.name} title={w.name} style={{ background: tileGround(piece, w, under) }} onClick={() => (setInk(null), wear(w))}>
            <Drawn piece={piece} way={w} />
          </button>
        ))}
        {!piece.inks && <span className="mix-logo-note">Reading its colors…</span>}
      </div>
      {inks.length > 1 && (
        <div className="mix-look-row" onWheel={sideways} role="group" aria-label="Its colors, one at a time">
          {inks.map((k, i) => (
            <button
              key={i}
              type="button"
              className="mix-look-dot mix-logo-dot"
              aria-pressed={ink === i}
              aria-label={`Color ${i + 1} of the logo`}
              title="Change this color"
              style={{ background: current[i] || 'transparent', ...(current[i] ? {} : { backgroundImage: 'repeating-linear-gradient(45deg, #c9d0d2 0 3px, transparent 3px 7px)' }) }}
              onClick={() => setInk(ink === i ? null : i)}
            />
          ))}
          <span className="mix-logo-note">{ink == null ? 'Tap one of its colors to change it' : 'Now pick its new color'}</span>
        </div>
      )}
      {ink != null && (
        <div className="mix-look-row" onWheel={sideways} role="group" aria-label="New color">
          {[...palette, '#ffffff', '#1c1c1e', inks[ink].hex].filter((c, i, a) => a.indexOf(c) === i).map((c) => (
            <button key={c} type="button" className="mix-look-dot" aria-pressed={current[ink]?.toLowerCase() === c.toLowerCase()} aria-label={c === inks[ink].hex ? 'Its own color' : c} title={c === inks[ink].hex ? 'Its own color' : c} style={{ background: c }} onClick={() => setOne(c)} />
          ))}
          <label className="mix-look-dot is-any" title="Any color">
            <span className="sr-only">Any color</span>
            <input type="color" value={safeHex(current[ink], '#888888')} onChange={(e) => setOne(e.target.value, true)} />
          </label>
          {inks.length > 1 && (
            <button type="button" className="mix-btn" onClick={() => setOne('')}>
              Leave it out
            </button>
          )}
        </div>
      )}
      {logos.length > 1 && (
        <div className="mix-look-row" onWheel={sideways} role="group" aria-label="Other logos">
          {logos.map((p) => (
            <button key={p.id} type="button" className="mix-look-tile mix-logo-tile" aria-pressed={p.id === piece.id} aria-label={p.name} title={p.name} onClick={() => p.id !== piece.id && (setInk(null), toLogo(p))}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sized(p.url, 160)} alt="" draggable={false} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
