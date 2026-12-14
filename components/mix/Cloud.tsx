'use client'

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sized } from '@/lib/mix/browser'
import type { Piece } from '@/lib/mix/types'
import { orbit } from './dust'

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
  /** While they're being made they have the whole screen, and go round it with the specks. */
  stage: boolean
  picked: string | null
  onPick: (id: string | null) => void
  /** Pulled out of the cloud, on its way to a canvas. */
  onGrab: (piece: Piece, el: HTMLElement, e: PointerEvent) => void
  /** A piece just appeared: its element, so the dust can make room for it. */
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
      const cell = size.w < 640 ? 150 : 210
      const at = new Map(
        shown.map((p) => {
          const s = cell * (p.role === 'hero' ? 1.2 : p.role === 'texture' || p.opaque ? 0.78 : 0.82 + hash(`${p.id}a`) * 0.2)
          return [p.id, { x: 0, y: 0, s, r: p.opaque || p.role === 'logo' ? 0 : (hash(`${p.id}b`) - 0.5) * 18 }]
        }),
      )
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
  // Going round while they're made. Each keeps its own place in the turn from when it came, so
  // nothing jumps as others join; they only get smaller to make room. Nearer ones are bigger.
  const slots = useRef(new Map<string, number>())
  const room = useRef(0)
  useLayoutEffect(() => {
    if (!stage || !place.cell) return
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const map = els.current
    for (const p of shown) if (!slots.current.has(p.id)) slots.current.set(p.id, slots.current.size)
    const want = Math.min(1, (Math.sqrt((Math.min(size.w, 1100) * size.h) / (shown.length + 1)) * 0.82) / place.cell)
    room.current ||= want
    let raf = 0
    const turn = (t: number) => {
      room.current += (want - room.current) * (still ? 1 : 0.03)
      for (const p of shown) {
        const el = map.get(p.id)
        const at = place.at.get(p.id)
        if (!el || !at) continue
        const i = slots.current.get(p.id)!
        const a = i * 2.39996 + (still ? 0 : t / 1000) * 0.17
        const near = Math.sin(a)
        const o = orbit(size.w, size.h, a, 0.5 + 0.5 * ((i * 0.7549 + 0.4) % 1), ((i * 0.5698 + 0.5) % 1) * 3.2 - 1.6)
        const k = room.current * (0.95 + near * 0.25)
        const most = at.s / Math.max(p.w, p.h)
        const half = { w: (p.w * most * k) / 2, h: (p.h * most * k) / 2 }
        const x = Math.max(half.w * 0.8, Math.min(size.w - half.w * 0.8, o.x))
        const y = Math.max(half.h, Math.min(size.h - half.h - 8, o.y))
        el.style.transform = `translate3d(${(x - half.w).toFixed(2)}px, ${(y - half.h).toFixed(2)}px, 0) scale(${k.toFixed(4)})`
        const z = String(Math.round(near * 4) + 5)
        if (el.style.zIndex !== z) el.style.zIndex = z
      }
      if (!still) raf = requestAnimationFrame(turn)
    }
    turn(performance.now())
    return () => cancelAnimationFrame(raf)
  }, [stage, shown, place, size])
  useLayoutEffect(() => {
    if (!stage) for (const el of els.current.values()) el.style.zIndex = ''
  }, [stage])

  // Before paint, so a new piece is never seen whole before it fades in.
  useLayoutEffect(() => {
    if (!place.cell) return
    const fresh = shown.filter((p) => !seen.current!.has(p.id))
    if (!fresh.length) return
    fresh.forEach((p, i) => {
      seen.current!.add(p.id)
      // Slower while there's nothing else to look at, so each one is seen joining in.
      const d = i * (stage ? 170 : 70)
      const el = els.current.get(p.id)
      const img = el?.querySelector('img')
      if (!el || !img) return
      img.style.animationDelay = `${d}ms`
      img.classList.add('mix-condense')
      onArrive(p, el, d)
    })
  }, [shown, place, stage, onArrive])

  // A finger swipes the cloud, at whatever slant a thumb makes; only straight down takes a piece
  // out. The browser's own scrolling gives up on a swipe that starts a little crooked, so the
  // swipe is done here. A mouse takes a piece any way it's pulled, and swipes from between them.
  const field = useRef<HTMLDivElement>(null)
  const glide = useRef(0)
  const pulled = useRef(false)
  useEffect(() => () => cancelAnimationFrame(glide.current), [])
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = box.current
    const f = field.current
    if (e.button || !e.isPrimary || stage || !el || !f) return
    // Stopping it mid-glide isn't choosing what's under the finger.
    pulled.current = glide.current !== 0
    cancelAnimationFrame(glide.current)
    glide.current = 0
    const { pointerId, clientX, clientY, pointerType } = e
    const from = (e.target as Element).closest<HTMLElement>('[data-piece]')
    const p = from && shown.find((q) => q.id === from.dataset.piece)
    const mouse = pointerType === 'mouse'
    let swiping = false
    let x0 = clientX
    let pos = el.scrollLeft
    let start = pos
    let trail: [number, number][] = []
    const max = () => el.scrollWidth - el.clientWidth
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pointerId) return
      const dx = m.clientX - clientX
      const dy = m.clientY - clientY
      if (!swiping) {
        if (Math.hypot(dx, dy) < (mouse ? 6 : 9)) return
        if (p && from && (mouse || dy > Math.abs(dx) * 1.5)) {
          // A little further before it counts, as a swipe may only have started crooked.
          if (!mouse && dy < 16) return
          stop()
          pulled.current = true
          return onGrab(p, from, m)
        }
        swiping = true
        pulled.current = true
        x0 = m.clientX
        start = el.scrollLeft
        f.style.transition = 'none'
      }
      const to = start + x0 - m.clientX
      pos = Math.max(0, Math.min(max(), to))
      el.scrollLeft = pos
      // Past the end it gives a little, so it's clear that's the end.
      f.style.translate = to === pos ? '' : `${((pos - to) * 0.3).toFixed(1)}px 0`
      trail.push([m.timeStamp, m.clientX])
      trail = trail.filter((q) => m.timeStamp - q[0] < 90)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
    const end = (u: PointerEvent) => {
      if (u.pointerId !== pointerId) return
      stop()
      if (!swiping) return
      f.style.transition = 'translate 0.35s cubic-bezier(0.2, 0.8, 0.2, 1)'
      f.style.translate = ''
      const [first, last] = [trail[0], trail[trail.length - 1]]
      if (!first || last[0] - first[0] < 8 || u.timeStamp - last[0] > 60) return
      let v = -(last[1] - first[1]) / (last[0] - first[0])
      let then = performance.now()
      const on = (now: number) => {
        const dt = Math.min(40, Math.max(0, now - then))
        then = now
        pos += v * dt
        v *= Math.exp(-dt / 325)
        const at = Math.max(0, Math.min(max(), pos))
        el.scrollLeft = at
        glide.current = at !== pos || Math.abs(v) < 0.02 ? 0 : requestAnimationFrame(on)
      }
      glide.current = requestAnimationFrame(on)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  const pick = (id: string | null) => {
    if (pulled.current) pulled.current = false
    else onPick(id)
  }

  return (
    <div ref={box} className="mix-cloud" onPointerDown={down} onClick={(e) => e.target === e.currentTarget && pick(null)}>
      <div ref={field} className="mix-cloud-field" style={{ width: place.width || '100%' }} onClick={(e) => e.target === e.currentTarget && pick(null)}>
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
              onContextMenu={(e) => e.preventDefault()}
              onClick={(e) => {
                // A key press has no pointer before it.
                if (!e.detail) pulled.current = false
                pick(picked === p.id ? null : p.id)
              }}
              className={`mix-piece${picked === p.id ? ' is-picked' : ''}${picked && picked !== p.id ? ' is-dim' : ''}`}
              style={{ width: w, height: h, transform: stage ? undefined : `translate3d(${Math.round(at.x - w / 2)}px, ${Math.round(at.y - h / 2)}px, 0)` }}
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
