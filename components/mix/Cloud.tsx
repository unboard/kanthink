'use client'

import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sized } from '@/lib/mix/browser'
import type { Piece } from '@/lib/mix/types'

/**
 * The cloud: every ingredient, floating over the canvases. It's one wide drift that
 * fits the screen when it can and swipes sideways when it can't. Only transforms move,
 * so ninety pictures bob without any layout work.
 */

const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0) / 4294967296
}

const MIN_CELL = 58

export const Cloud = memo(function Cloud({
  pieces,
  stage,
  picked,
  onPick,
  onGrab,
  onArrive,
}: {
  pieces: Piece[]
  /** While they're being made they have the whole screen, spread evenly however few there are. */
  stage: boolean
  picked: string | null
  onPick: (id: string | null) => void
  /** Pulled out of the cloud, on its way to a canvas. */
  onGrab: (piece: Piece, el: HTMLElement, e: PointerEvent) => void
  /** A piece just appeared: its element, so specks can gather into it. */
  onArrive: (piece: Piece, el: HTMLElement, delay: number) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const seen = useRef<Set<string> | null>(null)
  // Whatever was already here when the page opened doesn't make an entrance.
  if (seen.current == null) seen.current = new Set(pieces.map((p) => p.id))

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const shown = useMemo(() => pieces.filter((p) => !p.tossed).sort((a, b) => hash(a.id) - hash(b.id)), [pieces])

  const place = useMemo(() => {
    const n = shown.length
    if (!n || !size.w) return { width: size.w, cell: 0, at: new Map<string, { x: number; y: number; s: number; r: number }>() }
    if (stage) {
      const at = new Map<string, { x: number; y: number; s: number; r: number }>()
      const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt((n * size.w) / size.h))))
      const rows = Math.ceil(n / cols)
      const gy = size.h / rows
      const cell = Math.min(size.w < 640 ? 150 : 210, Math.sqrt((size.w * size.h) / (cols * rows)) * 0.96)
      shown.forEach((p, i) => {
        const a = hash(`${p.id}a`) - 0.5
        const b = hash(`${p.id}b`) - 0.5
        const row = Math.floor(i / cols)
        const across = row === rows - 1 ? n - row * cols : cols
        const gx = size.w / across
        const s = cell * (p.role === 'hero' ? 1.2 : p.role === 'texture' || p.opaque ? 0.78 : 0.92 + a * 0.2)
        const inside = (v: number, max: number) => Math.max(s * 0.5, Math.min(max - s * 0.5, v))
        at.set(p.id, {
          x: inside(((i % cols) + 0.5 + a * 0.34 + (across < 2 ? 0 : row % 2 ? 0.1 : -0.1)) * gx, size.w),
          y: inside((row + 0.5 + b * 0.34) * gy, size.h),
          s,
          r: p.opaque || p.role === 'logo' ? 0 : b * 18,
        })
      })
      return { width: size.w, cell, at }
    }
    const ideal = Math.sqrt((size.w * size.h) / n) * 0.96
    const cell = Math.max(MIN_CELL, Math.min(128, ideal))
    const rows = Math.max(1, Math.floor(size.h / cell))
    const cols = Math.max(Math.ceil(n / rows), Math.min(n, Math.floor(size.w / cell)))
    const width = Math.max(size.w, cols * cell)
    const gx = width / cols
    const gy = size.h / rows
    const at = new Map<string, { x: number; y: number; s: number; r: number }>()
    shown.forEach((p, i) => {
      const a = hash(`${p.id}a`) - 0.5
      const b = hash(`${p.id}b`) - 0.5
      const col = Math.floor(i / rows)
      const row = i % rows
      at.set(p.id, {
        x: (col + 0.5 + a * 0.36 + (row % 2 ? 0.2 : -0.2)) * gx,
        y: Math.max(cell * 0.5, Math.min(size.h - cell * 0.5, (row + 0.5 + b * 0.36) * gy)),
        s: cell * (p.role === 'hero' ? 1.28 : p.role === 'texture' || p.opaque ? 0.74 : 0.9 + a * 0.2),
        r: p.opaque || p.role === 'logo' ? 0 : b * 18,
      })
    })
    return { width, cell, at }
  }, [shown, size, stage])

  const els = useRef(new Map<string, HTMLButtonElement>())
  // Before paint, so a new piece is never seen whole before its specks arrive.
  useLayoutEffect(() => {
    if (!place.cell) return
    const fresh = shown.filter((p) => !seen.current!.has(p.id))
    if (!fresh.length) return
    fresh.forEach((p, i) => {
      seen.current!.add(p.id)
      // Slower while there's nothing else to look at, so each one is seen coming together.
      const d = i * (stage ? 170 : 70)
      const el = els.current.get(p.id)
      const img = el?.querySelector('img')
      if (!el || !img) return
      img.style.animationDelay = `${d}ms`
      img.classList.add('mix-condense')
      onArrive(p, el, d)
    })
  }, [shown, place, stage, onArrive])

  // Sideways still swipes the cloud on a phone; pulling a piece down takes it out.
  const pulled = useRef(false)
  const pull = (p: Piece, e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button || stage) return
    pulled.current = false
    const { pointerId, clientX, clientY, pointerType, currentTarget: el } = e
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pointerId) return
      const dx = Math.abs(m.clientX - clientX)
      const dy = m.clientY - clientY
      if (pointerType === 'mouse' ? Math.hypot(dx, dy) < 6 : dy < 9 || dy < dx) return
      stop()
      pulled.current = true
      onGrab(p, el, m)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  return (
    <div ref={box} className="mix-cloud" onClick={(e) => e.target === e.currentTarget && onPick(null)}>
      <div className="mix-cloud-field" style={{ width: place.width || '100%' }} onClick={(e) => e.target === e.currentTarget && onPick(null)}>
        {shown.map((p) => {
          const at = place.at.get(p.id)
          if (!at) return null
          const k = at.s / Math.max(p.w, p.h)
          const w = Math.round(p.w * k)
          const h = Math.round(p.h * k)
          const t = hash(p.id)
          return (
            <button
              key={p.id}
              ref={(el) => {
                if (el) els.current.set(p.id, el)
                else els.current.delete(p.id)
              }}
              type="button"
              data-piece={p.id}
              aria-label={p.name}
              aria-pressed={picked === p.id}
              onPointerDown={(e) => pull(p, e)}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => (pulled.current ? (pulled.current = false) : onPick(picked === p.id ? null : p.id))}
              className={`mix-piece${picked === p.id ? ' is-picked' : ''}${picked && picked !== p.id ? ' is-dim' : ''}`}
              style={{ width: w, height: h, transform: `translate3d(${Math.round(at.x - w / 2)}px, ${Math.round(at.y - h / 2)}px, 0)` }}
            >
              <span className="mix-bob" style={{ animationDuration: `${6 + t * 6}s`, animationDelay: `${-t * 12}s` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={sized(p.url, 260)}
                  alt=""
                  draggable={false}
                  style={{
                    rotate: `${at.r.toFixed(1)}deg`,
                    borderRadius: p.opaque || p.role === 'texture' ? '38%' : undefined,
                  }}
                />
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
})
