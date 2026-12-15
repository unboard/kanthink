'use client'

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { measure, sized } from '@/lib/mix/browser'
import type { Format } from '@/lib/mix/formats'
import { fitWords, sideSvg } from '@/lib/mix/render'
import { fillFacts, unfillFacts, type Board, type Box, type El, type Facts, type Piece, type Plan, type Side, type WordsEl } from '@/lib/mix/types'
import { Typing, type Typer } from './Typing'

/** One canvas on the table: its sides next to each other, and the handles when it's chosen. */

/**
 * Make `now` match `next`, touching only what differs, so pictures never reload. Elements already
 * on the page are in `keep`, and move to wherever they're wanted rather than being made again.
 */
function match(now: Element, next: Element, keep: Map<string, Element>) {
  for (const a of [...now.attributes]) if (a.name !== 'class' && !next.hasAttribute(a.name)) now.removeAttribute(a.name)
  for (const a of next.attributes) if (now.getAttribute(a.name) !== a.value) now.setAttribute(a.name, a.value)
  const old = [...now.children]
  const kids = [...next.children]
  if (!old.length && !kids.length) {
    if (now.textContent !== next.textContent) now.textContent = next.textContent
    return
  }
  const want = kids.map((k, i) => {
    const id = k.getAttribute('data-el')
    const o = id ? keep.get(id) : old[i]?.hasAttribute('data-el') ? undefined : old[i]
    if (!o || o.tagName !== k.tagName) return k
    match(o, k, keep)
    return o
  })
  if (want.length !== old.length || want.some((w, i) => w !== old[i])) now.replaceChildren(...want)
}

/**
 * One side, drawn flat until something on it is chosen. Then that one thing gets a layer of its
 * own between what's under it and what's over it: moving it is a single transform, and typing in
 * it redraws only those words. Nothing else on the canvas is built, parsed or painted.
 */
const SideArt = memo(function SideArt({ side, held, live, format, plan, pieces, facts, uid, px }: { side: Side; held: string | null; live?: El; format: Format; plan: Plan; pieces: Piece[]; facts: Facts; uid: string; px: number }) {
  const [under, over] = useMemo(() => {
    const at = held ? side.els.findIndex((x) => x.id === held) : -1
    const draw = (els: El[], layer?: 'over') => sideSvg({ ...side, els }, format, plan, pieces, facts, measure, { uid, clip: true, src: (p, k) => sized(k == null ? p.url : p.inks![k].url, px), layer })
    return at < 0 ? [draw(side.els), ''] : [draw(side.els.slice(0, at)), draw(side.els.slice(at + 1), 'over')]
  }, [side, held, format, plan, pieces, facts, uid, px])
  const own = held ? (live ?? side.els.find((x) => x.id === held)) : undefined
  const hand = useMemo(
    () => (own ? sideSvg({ label: '', bg: '', els: [own] }, format, plan, pieces, facts, measure, { uid, clip: true, src: (p, k) => sized(k == null ? p.url : p.inks![k].url, px), layer: 'loose' }) : ''),
    [own, format, plan, pieces, facts, uid, px],
  )
  const box = useRef<HTMLDivElement>(null)
  // The markup is built and escaped in lib/mix/render.ts; no model text reaches it raw.
  useLayoutEffect(() => {
    const root = box.current!
    const keep = new Map([...root.querySelectorAll('[data-el]')].map((o) => [o.getAttribute('data-el')!, o]))
    const hosts = [root.children[0], root.querySelector('.mix-hand')!, root.children[2]]
    ;[under, hand, over].forEach((html, i) => {
      const host = hosts[i]
      if (!html) return host.replaceChildren()
      const t = document.createElement('template')
      t.innerHTML = html
      const next = t.content.firstElementChild!
      if (!host.firstElementChild) host.append(next.cloneNode(false))
      match(host.firstElementChild!, next, keep)
    })
  }, [under, hand, over])
  return (
    <div ref={box} className={`absolute inset-0${held ? ' is-split' : ''}`}>
      <div className="mix-layer" />
      <div className="mix-layer overflow-hidden">
        <div className="mix-hand absolute inset-0" />
      </div>
      <div className="mix-layer" />
    </div>
  )
})

export const boxOf = (el: El, plan: Plan, facts: Facts): Box => (el.t === 'words' ? fitWords(el, plan, facts, measure).ink : el)

interface Props {
  board: Board
  format: Format
  plan: Plan
  pieces: Piece[]
  facts: Facts
  width: number
  selected: boolean
  el: string | null
  busy: string | null
  /** Screen pixels per table pixel. Read when a drag starts. */
  zoom: () => number
  onSelect: (board: string, el: string | null) => void
  /** `more` continues the change before it, so it's undone together with it. */
  onChange: (board: string, side: number, el: El, more?: boolean) => void
  onDrop: (board: string, el: string) => void
  /** Straight to the thing that was tapped, without choosing its canvas first. */
  direct: boolean
  /** The words being typed in, or null when that's over. */
  onWriting: (at: HTMLElement | null) => void
  /** Filled with a way to start typing from outside, at the end of the words. */
  typeNow: React.RefObject<(() => void) | null>
}

/** The table pans from its own DOM listeners, ahead of React, so it has to be told when a piece is being dragged. */
function held(on: boolean) {
  if (on) document.body.dataset.mixHeld = '1'
  else delete document.body.dataset.mixHeld
}

export const BoardView = memo(function BoardView({ board, format, plan, pieces, facts, width, selected, el, busy, zoom, onSelect, onChange, onDrop, direct, onWriting, typeNow }: Props) {
  const height = (width * format.trim.h) / format.trim.w
  const [live, setLive] = useState<{ side: number; el: El } | null>(null)
  const moved = useRef(false)

  // Typing stays in here until there's a pause, so a keystroke redraws these words and nothing else.
  const typer = useRef<Typer>(null)
  const [writing, setWriting] = useState(false)
  const waiting = useRef<{ side: number; el: WordsEl; more: boolean; timer: ReturnType<typeof setTimeout> | null }>(null)
  const flush = () => {
    const w = waiting.current
    if (!w?.timer) return
    clearTimeout(w.timer)
    w.timer = null
    if (!w.el.text.trim()) return
    onChange(board.id, w.side, w.el, w.more)
    w.more = true
  }
  const flushNow = useRef(flush)
  useEffect(() => {
    flushNow.current = flush
  })
  useEffect(() => () => flushNow.current(), [])
  const stopTyping = () => {
    const w = waiting.current
    flush()
    waiting.current = null
    setWriting(false)
    setLive(null)
    onWriting(null)
    if (w && !w.el.text.trim()) onDrop(board.id, w.el.id)
  }

  /** Follows the finger by moving one layer. Nothing is laid out again until it lets go. */
  const dragging = useRef(false)
  const start = (e: React.PointerEvent, side: number, item: El, mode: 'move' | 'size') => {
    e.stopPropagation()
    flush()
    held(true)
    const px = width / format.trim.w
    const perUnit = px * zoom()
    const sx = e.clientX
    const sy = e.clientY
    const root = sides.current[side]
    const hand = root?.querySelector<HTMLElement>('.mix-hand')
    const frame = root?.querySelector<HTMLElement>('.mix-sel')
    const ink = boxOf(item, plan, facts)
    const free = mode === 'size' && item.t === 'shape'
    let latest: El | null = null
    let queued = 0
    moved.current = false
    const draw = () => {
      queued = 0
      if (!latest || !hand || !frame) return
      // A shape is drawn for its size, so it's redrawn as it grows. Only it: the rest is untouched.
      if (free) return setLive({ side, el: latest })
      const k = latest.w / item.w
      const [cx, cy] = [item.x + item.w / 2, item.y + item.h / 2]
      const [dx, dy] = [latest.x + latest.w / 2 - cx, latest.y + latest.h / 2 - cy]
      hand.style.transformOrigin = `${(cx - format.trim.x) * px}px ${(cy - format.trim.y) * px}px`
      hand.style.transform = `translate(${dx * px}px, ${dy * px}px)${k === 1 ? '' : ` scale(${k})`}`
      if (mode === 'move') frame.style.transform = `rotate(${-(item.rot ?? 0)}deg) translate(${dx * px}px, ${dy * px}px) rotate(${item.rot ?? 0}deg)`
      else {
        const at = (v: number, c: number, d: number, o: number) => (c + d + (v - c) * k - o) * px
        Object.assign(frame.style, { left: `${at(ink.x, cx, dx, format.trim.x)}px`, top: `${at(ink.y, cy, dy, format.trim.y)}px`, width: `${ink.w * k * px}px`, height: `${ink.h * k * px}px` })
      }
    }
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return
      const dx = (m.clientX - sx) / perUnit
      const dy = (m.clientY - sy) / perUnit
      if (!latest && Math.hypot(m.clientX - sx, m.clientY - sy) < 5) return
      moved.current = true
      if (!latest) {
        dragging.current = true
        // Moving keeps the picture it has; growing is redrawn sharp as it goes.
        if (hand && mode === 'move') hand.style.willChange = 'transform'
      }
      if (mode === 'move') latest = { ...item, x: item.x + dx, y: item.y + dy }
      else if (free) {
        // Wide and tall on their own, the far corner staying where it is however it's turned.
        const a = ((item.rot ?? 0) * Math.PI) / 180
        const [c, s] = [Math.cos(a), Math.sin(a)]
        const w = Math.max(4, item.w + dx * c + dy * s)
        const h = Math.max(4, item.h - dx * s + dy * c)
        const [gw, gh] = [(w - item.w) / 2, (h - item.h) / 2]
        latest = { ...item, w, h, x: item.x + item.w / 2 + gw * c - gh * s - w / 2, y: item.y + item.h / 2 + gw * s + gh * c - h / 2 }
      } else {
        const k = Math.max(0.1, 1 + (dx / item.w + dy / item.h) / 2)
        latest = { ...item, w: item.w * k, h: item.h * k }
      }
      if (!queued) queued = requestAnimationFrame(draw)
    }
    const up = (u: PointerEvent) => {
      if (u.pointerId !== e.pointerId) return
      held(false)
      dragging.current = false
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      cancelAnimationFrame(queued)
      if (latest) {
        if (waiting.current && latest.t === 'words') waiting.current.el = latest
        carried.current = { frame, hand }
        onChange(board.id, side, latest)
      }
      setLive(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
  // Handed over to the real layout in the same paint, so it never jumps back first.
  const carried = useRef<{ frame?: HTMLElement | null; hand?: HTMLElement | null } | null>(null)
  useLayoutEffect(() => {
    if (dragging.current) return
    const { hand, frame } = carried.current ?? {}
    if (hand) Object.assign(hand.style, { transform: '', willChange: '' })
    if (frame) frame.style.transform = ''
    carried.current = null
  }, [board])

  const sides = useRef<(HTMLDivElement | null)[]>([])
  const shaped = !!format.spec?.guide
  return (
    <div className="flex" style={{ gap: 16 }}>
      {(board.sides.length ? board.sides : format.sides.map((s): Side => ({ label: s.label, bg: '', els: [] }))).map((raw, i) => {
        const side = live?.side === i ? { ...raw, els: raw.els.map((x) => (x.id === live.el.id ? live.el : x)) } : raw
        const chosen = selected && el ? side.els.find((x) => x.id === el) : undefined
        const b = chosen && boxOf(chosen, plan, facts)
        const spot = (e: React.MouseEvent) => {
          const r = e.currentTarget.getBoundingClientRect()
          return { x: format.trim.x + ((e.clientX - r.left) / r.width) * format.trim.w, y: format.trim.y + ((e.clientY - r.top) / r.height) * format.trim.h }
        }
        const pct = (v: number, of: number) => `${(v / of) * 100}%`
        return (
          <div
            key={i}
            ref={(n) => {
              sides.current[i] = n
            }}
            data-board={board.id}
            data-side={i}
            className={`mix-board${selected ? ' is-on' : ''}${shaped ? ' is-shaped' : ''}${board.sides.length ? '' : ' is-empty'}`}
            style={{ width, height }}
            onPointerDown={(e) => {
              // A finger's drag ends without a click, so the next tap starts clean.
              moved.current = false
              if (!selected || !board.sides.length) return
              const id = (e.target as Element).closest('[data-el]')?.getAttribute('data-el')
              if (!chosen || !b) return
              // Something sent behind others still moves from anywhere on it. A tap goes to what's on top.
              const at = spot(e)
              const inside = at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h
              if (id === el || inside) start(e, i, chosen, 'move')
            }}
            // Keeps the keyboard up while the cursor is being put somewhere else in the same words.
            onMouseDown={(e) => writing && (e.target as Element).closest('[data-el]')?.getAttribute('data-el') === el && e.preventDefault()}
            onClick={(e) => {
              if (moved.current) {
                moved.current = false
                return
              }
              if (!board.sides.length) return
              const id = (e.target as Element).closest('[data-el]')?.getAttribute('data-el') ?? null
              if (selected && id && id === el && typer.current) return typer.current.open(spot(e))
              const item = side.els.find((x) => x.id === id)
              const loose = !!item && (item.t === 'words' || item.w * item.h < format.trim.w * format.trim.h * 0.6)
              onSelect(board.id, selected || (direct && loose) ? id : null)
            }}
          >
            {board.sides.length > 0 && <SideArt side={raw} held={chosen?.id ?? null} live={live?.side === i ? live.el : undefined} format={format} plan={plan} pieces={pieces} facts={facts} uid={`${board.id}${i}`} px={900} />}
            {i === 1 && board.sides.length > 0 && /^(postcard|eddm)/.test(format.key) && (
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
                {!writing && <span className="mix-grip" onPointerDown={(e) => start(e, i, chosen, 'size')} onClick={(e) => e.stopPropagation()} />}
              </div>
            )}
            {chosen?.t === 'words' && (
              <Typing
                key={chosen.id}
                ref={(t) => {
                  typer.current = t
                  typeNow.current = t && (() => t.open())
                }}
                el={chosen}
                value={fillFacts(chosen.text, facts)}
                fit={fitWords(chosen, plan, facts, measure)}
                lead={chosen.lead ?? (chosen.font === 'display' ? 0.95 : 1.3)}
                family={chosen.font === 'display' ? plan.fonts.display : plan.fonts.text}
                weight={chosen.weight ?? (chosen.font === 'display' ? plan.fonts.displayWeight : 500)}
                trim={format.trim}
                scale={() => (width / format.trim.w) * zoom()}
                writing={writing}
                onOpen={() => {
                  setWriting(true)
                  onWriting(sides.current[i]?.querySelector<HTMLElement>('[data-typing]') ?? null)
                }}
                onType={(v) => {
                  const now = { ...chosen, text: unfillFacts(v, facts, chosen.text) }
                  if (waiting.current?.timer) clearTimeout(waiting.current.timer)
                  waiting.current = { side: i, el: now, more: waiting.current?.more ?? false, timer: setTimeout(() => flushNow.current(), 600) }
                  setLive({ side: i, el: now })
                }}
                onClose={() => writing && stopTyping()}
              />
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
