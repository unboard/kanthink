'use client'

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { spots, type Spot } from '@/lib/mix/caret'
import { measure } from '@/lib/mix/browser'
import type { Fitted } from '@/lib/mix/render'
import type { Box, WordsEl } from '@/lib/mix/types'

/**
 * Typing on the canvas itself. The letters are the design's own; an unseen text field
 * takes the keys, and the cursor and highlight are drawn where those letters really are.
 * So nothing moves between writing and looking, and phones still get their keyboard.
 */

export interface Typer {
  /** Must run inside the tap, or phones keep the keyboard down. */
  open: (at?: { x: number; y: number }) => void
}

interface Props {
  ref: Ref<Typer>
  el: WordsEl
  /** The words as they read, blanks filled in. */
  value: string
  fit: Fitted
  lead: number
  family: string
  weight: number
  trim: Box
  /** Screen pixels per board unit. */
  scale: () => number
  writing: boolean
  onOpen: () => void
  onType: (value: string) => void
  onClose: () => void
}

interface Drawn {
  boxes: Box[]
  x: number
  y: number
  h: number
  thick: number
  key: string
}

export function Typing({ ref, el, value, fit, lead, family, weight, trim, scale, writing, onOpen, onType, onClose }: Props) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [typed, setTyped] = useState(value)
  const [mark, setMark] = useState({ a: 0, b: 0 })
  const tap = useRef({ t: 0, x: 0, y: 0 })
  const lines = fit.lines.map((l) => l.text)
  // With nothing typed there's nothing to fit, so the cursor is sized by its box.
  const size = lines.length ? fit.size : Math.min(el.h * 0.6, trim.h * 0.2)
  const step = lead * size

  // Worked out with the same ruler that laid the words out: asking the page instead would make it
  // lay itself out again on every key.
  const across = (text: string) => (measure(text, family, weight).w / 100 + (el.track ?? 0) * [...text].length) * fit.size
  /** The cursor's x before letter `col`. */
  const along = (s: Spot) => {
    const line = fit.lines[s.line]
    if (!line || s.down) return el.align === 'left' ? el.x : el.align === 'right' ? el.x + el.w : el.x + el.w / 2
    return line.x + (s.col ? across(line.text.slice(0, s.col)) : 0) + s.over * across(' ')
  }
  const base = (s: Spot) => (fit.lines[0]?.y ?? el.y + el.h / 2 + size * 0.35) + (s.line + s.down) * step

  const near = (value: string, p: { x: number; y: number }) => {
    const r = (-(el.rot ?? 0) * Math.PI) / 180
    const cx = el.x + el.w / 2
    const cy = el.y + el.h / 2
    const x = cx + (p.x - cx) * Math.cos(r) - (p.y - cy) * Math.sin(r)
    const y = cy + (p.x - cx) * Math.sin(r) + (p.y - cy) * Math.cos(r)
    let best = 0
    let gap = Infinity
    spots(value, lines).forEach((s, i) => {
      // The right line first, then the nearest gap between letters on it.
      const d = Math.abs(base(s) - fit.size * 0.35 - y) * 1000 + Math.abs(along(s) - x)
      if (d < gap) {
        gap = d
        best = i
      }
    })
    return best
  }

  const read = () => {
    const t = field.current
    if (t) setMark((m) => (m.a === t.selectionStart && m.b === t.selectionEnd ? m : { a: t.selectionStart, b: t.selectionEnd }))
  }
  const choose = (a: number, b: number) => {
    field.current?.setSelectionRange(Math.min(a, b), Math.max(a, b), b < a ? 'backward' : 'forward')
    read()
  }

  useImperativeHandle(ref, () => ({
    open: (at) => {
      const t = field.current
      if (!t) return
      const now = performance.now()
      const again = !!at && writing && now - tap.current.t < 400 && Math.hypot(at.x - tap.current.x, at.y - tap.current.y) * scale() < 24
      tap.current = { t: again ? 0 : now, x: at?.x ?? 0, y: at?.y ?? 0 }
      if (!writing) {
        t.value = value
        setTyped(value)
        onOpen()
      }
      t.focus({ preventScroll: true })
      const i = at ? near(t.value, at) : t.value.length
      if (!again) return choose(i, i)
      let a = i
      let b = i
      while (a > 0 && /\S/.test(t.value[a - 1])) a--
      while (b < t.value.length && /\S/.test(t.value[b])) b++
      choose(a, b)
    },
  }))

  useEffect(() => {
    if (!writing) return
    const on = () => document.activeElement === field.current && read()
    document.addEventListener('selectionchange', on)
    return () => document.removeEventListener('selectionchange', on)
  }, [writing])

  const draw = (): Drawn => {
    const at = spots(typed, lines)
    const a = at[Math.min(mark.a, at.length - 1)]
    const b = at[Math.min(mark.b, at.length - 1)]
    const boxes: Box[] = []
    if (mark.a !== mark.b)
      for (let i = a.line; i <= b.line; i++) {
        const x0 = along(i === a.line ? a : { line: i, col: 0, over: 0, down: 0 })
        const x1 = along(i === b.line ? b : { line: i, col: lines[i]?.length ?? 0, over: 0, down: 0 })
        boxes.push({ x: Math.min(x0, x1), y: base({ line: i, col: 0, over: 0, down: 0 }) - fit.size * 0.82, w: Math.max(Math.abs(x1 - x0), fit.size * 0.1), h: fit.size * 1.04 })
      }
    return { boxes, x: along(b), y: base(b) - size * 0.8, h: size, thick: 2 / scale(), key: `${typed}|${mark.b}` }
  }
  const drawn = writing ? draw() : null

  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation()
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault()
      e.currentTarget.blur()
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // By the lines on the canvas, not the hidden field's.
      e.preventDefault()
      const t = e.currentTarget
      const back = t.selectionDirection === 'backward'
      const here = back ? t.selectionStart : t.selectionEnd
      const anchor = back ? t.selectionEnd : t.selectionStart
      const at = spots(typed, lines)
      const want = at[here].line + at[here].down + (e.key === 'ArrowUp' ? -1 : 1)
      const x = along(at[here])
      let best = want < 0 ? 0 : typed.length
      let gap = Infinity
      at.forEach((s, i) => {
        const d = Math.abs(along(s) - x)
        if (s.line + s.down === want && d < gap) {
          gap = d
          best = i
        }
      })
      choose(e.shiftKey ? anchor : best, best)
    }
  }

  return (
    <>
      {drawn && (
        <svg className="absolute inset-0 h-full w-full pointer-events-none" viewBox={`${trim.x} ${trim.y} ${trim.w} ${trim.h}`} overflow="visible" aria-hidden>
          <g transform={el.rot ? `rotate(${el.rot} ${el.x + el.w / 2} ${el.y + el.h / 2})` : undefined} fill={el.color}>
            {drawn.boxes.map((r, i) => (
              <rect key={i} data-chosen="" x={r.x} y={r.y} width={r.w} height={r.h} opacity={0.28} />
            ))}
            {!drawn.boxes.length && <rect key={drawn.key} data-caret="" className="mix-caret" x={drawn.x - drawn.thick / 2} y={drawn.y} width={drawn.thick} height={drawn.h} />}
          </g>
        </svg>
      )}
      <textarea
        ref={field}
        data-typing=""
        aria-label="These words"
        tabIndex={-1}
        wrap="off"
        spellCheck={false}
        defaultValue={value}
        className="absolute resize-none overflow-hidden pointer-events-none p-0 border-0"
        style={{ left: `${((el.x - trim.x) / trim.w) * 100}%`, top: `${((el.y - trim.y) / trim.h) * 100}%`, width: 1, height: 1, fontSize: 16, opacity: 0, caretColor: 'transparent' }}
        onInput={(e) => {
          setTyped(e.currentTarget.value)
          onType(e.currentTarget.value)
          read()
        }}
        onSelect={read}
        onKeyDown={keys}
        onBlur={onClose}
      />
    </>
  )
}
