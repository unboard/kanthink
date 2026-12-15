'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Shuffle, X } from 'lucide-react'
import { surprise, themesFor } from '@/lib/mix/themes'
import { hsl, tintOf, type Tint } from '@/lib/mix/tint'

export const Dots = ({ hexes }: { hexes: string[] }) => (
  <span className="mix-dots" aria-hidden>
    {hexes.slice(0, 3).map((h, i) => (
      <i key={i} style={{ background: h }} />
    ))}
  </span>
)

const Band = ({ hexes }: { hexes: string[] }) => (
  <span className="mix-band" aria-hidden>
    {hexes.slice(0, 6).map((h, i) => (
      <i key={i} style={{ background: h }} />
    ))}
  </span>
)

/** Where a spot in the field lands: hue across, light at the top to deep at the bottom. */
const at = (x: number, y: number) => hsl(x * 360, 0.8 - y * 0.14, 0.72 - y * 0.52)

type Spot = { x: number; y: number; hex: string }

/**
 * The colors for one mix, in place of the box, with the pixels still flying above it so
 * every tap shows. The business's own, whatever the words call for, Surprise me, a shelf
 * of themes (the ones that suit the words first), or any color at all from the field.
 */
export function Colors({ tint, own, words, said, pick, onClose }: { tint: Tint | null; own: Tint; words: string; said: Tint[]; pick: (t: Tint | null) => void; onClose: () => void }) {
  const [themes] = useState(() => themesFor(words))
  const [spots, setSpots] = useState<Spot[]>([])
  const field = useRef<HTMLCanvasElement>(null)
  const done = useRef<HTMLButtonElement>(null)
  const held = useRef(-1)

  useEffect(() => {
    done.current?.focus({ preventScroll: true })
    const c = field.current!
    const [w, h] = [180, 60]
    c.width = w
    c.height = h
    const g = c.getContext('2d')!
    const img = g.createImageData(w, h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const hex = at(x / (w - 1), y / (h - 1))
        img.data.set([parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255], (y * w + x) * 4)
      }
    g.putImageData(img, 0, 0)
  }, [])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  const mine = (next: Spot[]) => {
    setSpots(next)
    pick(next.length ? tintOf(next.map((s) => s.hex)) : null)
  }
  const spot = (e: React.PointerEvent<HTMLCanvasElement>): Spot => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    return { x, y, hex: at(x, y) }
  }

  return (
    <section className="mix-colors" aria-label="Colors for this one">
      <div className="mix-colors-head">
        <span className="mix-colors-now">
          <Dots hexes={tint?.hexes ?? own.hexes} />
          <span>{tint?.name ?? own.name}</span>
        </span>
        <button ref={done} type="button" className="mix-start-go" onClick={onClose}>
          Done
        </button>
      </div>

      <div className="mix-colors-body">
        <div className="mix-colors-top">
          <button type="button" className="mix-pill" aria-pressed={!tint} onClick={() => (setSpots([]), pick(null))}>
            <Dots hexes={own.hexes} />
            {own.name}
          </button>
          <button type="button" className="mix-pill is-surprise" onClick={() => (setSpots([]), pick(surprise(words, tint?.name)))}>
            <Shuffle size={18} aria-hidden />
            Surprise me
          </button>
          {said.map((t) => (
            <button key={t.name} type="button" className="mix-pill" aria-pressed={tint?.name === t.name} onClick={() => (setSpots([]), pick(t))}>
              <Dots hexes={t.hexes} />
              {t.name}
            </button>
          ))}
        </div>

        <div className="mix-themes" role="group" aria-label="Themes">
          {themes.map((t) => (
            <button key={t.name} type="button" aria-pressed={tint?.name === t.name} onClick={() => (setSpots([]), pick({ name: t.name, hexes: t.hexes }))}>
              <Band hexes={t.hexes} />
              <span>{t.name}</span>
              {tint?.name === t.name && <Check size={15} aria-hidden />}
            </button>
          ))}
        </div>

        <div className="mix-any">
          <p>{spots.length ? (spots.length < 3 ? 'Tap for another, or drag to tune it' : 'Tap a color below to take it out') : 'Or tap any color, up to three'}</p>
          <div className="mix-any-field">
            <canvas
              ref={field}
              aria-label="Any color"
              onPointerDown={(e) => {
                if (spots.length >= 3) return
                e.currentTarget.setPointerCapture(e.pointerId)
                held.current = spots.length
                mine([...spots, spot(e)])
              }}
              onPointerMove={(e) => {
                if (held.current < 0) return
                const next = [...spots]
                next[held.current] = spot(e)
                mine(next)
              }}
              onPointerUp={() => (held.current = -1)}
              onPointerCancel={() => (held.current = -1)}
            />
            {spots.map((s, i) => (
              <i key={i} style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, background: s.hex }} aria-hidden />
            ))}
          </div>
          {spots.length > 0 && (
            <div className="mix-any-mine">
              {spots.map((s, i) => (
                <button key={i} type="button" aria-label="Take this color out" onClick={() => mine(spots.filter((_, j) => j !== i))}>
                  <i style={{ background: s.hex }} />
                  <X size={14} aria-hidden />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
