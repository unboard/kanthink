'use client'

import { memo, useMemo, useRef, useState } from 'react'
import { measure, sized } from '@/lib/mix/browser'
import type { Format } from '@/lib/mix/formats'
import { fitWords, sideSvg } from '@/lib/mix/render'
import type { Board, Box, El, Facts, Piece, Plan, Side } from '@/lib/mix/types'

/** One canvas on the table: its sides next to each other, and the handles when it's chosen. */

const SideArt = memo(function SideArt({ side, format, plan, pieces, facts, uid, px }: { side: Side; format: Format; plan: Plan; pieces: Piece[]; facts: Facts; uid: string; px: number }) {
  const html = useMemo(
    () => sideSvg(side, format, plan, pieces, facts, measure, { uid, clip: true, src: (p) => sized(p.url, px) }),
    [side, format, plan, pieces, facts, uid, px],
  )
  // The markup is built and escaped in lib/mix/render.ts; no model text reaches it raw.
  return <div className="absolute inset-0" dangerouslySetInnerHTML={{ __html: html }} />
})

const boxOf = (el: El, plan: Plan, facts: Facts): Box => (el.t === 'words' ? fitWords(el, plan, facts, measure).ink : el)

interface Props {
  board: Board
  format: Format
  plan: Plan
  pieces: Piece[]
  facts: Facts
  width: number
  stack: boolean
  selected: boolean
  el: string | null
  busy: string | null
  /** Screen pixels per table pixel. Read when a drag starts. */
  zoom: () => number
  onSelect: (board: string, el: string | null) => void
  onChange: (board: string, side: number, el: El) => void
}

/** The table pans from its own DOM listeners, ahead of React, so it has to be told when a piece is being dragged. */
function held(on: boolean) {
  if (on) document.body.dataset.mixHeld = '1'
  else delete document.body.dataset.mixHeld
}

export const BoardView = memo(function BoardView({ board, format, plan, pieces, facts, width, stack, selected, el, busy, zoom, onSelect, onChange }: Props) {
  const height = (width * format.trim.h) / format.trim.w
  const [drag, setDrag] = useState<{ side: number; el: El } | null>(null)
  const moved = useRef(false)

  const start = (e: React.PointerEvent, side: number, item: El, mode: 'move' | 'size') => {
    e.stopPropagation()
    held(true)
    const perUnit = (width / format.trim.w) * zoom()
    const sx = e.clientX
    const sy = e.clientY
    let latest: El | null = null
    let queued = 0
    moved.current = false
    const move = (m: PointerEvent) => {
      const dx = (m.clientX - sx) / perUnit
      const dy = (m.clientY - sy) / perUnit
      if (!latest && Math.hypot(m.clientX - sx, m.clientY - sy) < 5) return
      moved.current = true
      if (mode === 'move') latest = { ...item, x: item.x + dx, y: item.y + dy }
      else {
        const k = Math.max(0.1, 1 + (dx / item.w + dy / item.h) / 2)
        latest = { ...item, w: item.w * k, h: item.h * k }
      }
      if (!queued)
        queued = requestAnimationFrame(() => {
          queued = 0
          if (latest) setDrag({ side, el: latest })
        })
    }
    const up = () => {
      held(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      cancelAnimationFrame(queued)
      if (latest) onChange(board.id, side, latest)
      setDrag(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const shaped = !!format.spec?.guide
  return (
    <div className={`flex ${stack ? 'flex-col' : ''}`} style={{ gap: 16 }}>
      {(board.sides.length ? board.sides : format.sides.map((s): Side => ({ label: s.label, bg: '', els: [] }))).map((raw, i) => {
        const side = drag?.side === i ? { ...raw, els: raw.els.map((x) => (x.id === drag.el.id ? drag.el : x)) } : raw
        const chosen = selected && el ? side.els.find((x) => x.id === el) : undefined
        const b = chosen && boxOf(chosen, plan, facts)
        const pct = (v: number, of: number) => `${(v / of) * 100}%`
        return (
          <div
            key={i}
            data-board={board.id}
            data-side={i}
            className={`mix-board${selected ? ' is-on' : ''}${shaped ? ' is-shaped' : ''}${board.sides.length ? '' : ' is-empty'}`}
            style={{ width, height }}
            onPointerDown={(e) => {
              if (!selected || !board.sides.length) return
              const id = (e.target as Element).closest('[data-el]')?.getAttribute('data-el')
              const item = side.els.find((x) => x.id === id)
              if (item && item.id === el) start(e, i, item, 'move')
            }}
            onClick={(e) => {
              if (moved.current) {
                moved.current = false
                return
              }
              if (!board.sides.length) return
              const id = (e.target as Element).closest('[data-el]')?.getAttribute('data-el') ?? null
              onSelect(board.id, selected ? id : null)
            }}
          >
            {board.sides.length > 0 && <SideArt side={side} format={format} plan={plan} pieces={pieces} facts={facts} uid={`${board.id}${i}`} px={900} />}
            {i === 1 && board.sides.length > 0 && format.key.startsWith('postcard') && (
              <div className="mix-mail" style={{ left: '53%', top: '8%', width: '44%', height: '84%' }}>
                Address and postage
              </div>
            )}
            {chosen && b && (
              <div
                className="mix-sel"
                style={{
                  left: pct(b.x - format.trim.x, format.trim.w),
                  top: pct(b.y - format.trim.y, format.trim.h),
                  width: pct(b.w, format.trim.w),
                  height: pct(b.h, format.trim.h),
                  rotate: chosen.rot ? `${chosen.rot}deg` : undefined,
                }}
              >
                <span className="mix-grip" onPointerDown={(e) => start(e, i, chosen, 'size')} onClick={(e) => e.stopPropagation()} />
              </div>
            )}
            {busy && !board.sides.length && (
              <div className="absolute inset-0 grid place-items-center text-[13px]" style={{ color: 'var(--soft)' }}>
                {busy}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
})
