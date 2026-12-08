'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PrintSpec } from '@/lib/print/types'
import { bleedSize } from '@/lib/print/spec'

/**
 * Live type: the design came back from Nano Banana 3 as SVG, every word a real <text>
 * element in a named font. Editing a word here is a string change — no model call, no
 * cost, and nothing else on the page can move.
 *
 * The SVG is shown through <img> and read with DOMParser, both inert, so nothing in it
 * can run. Fonts were embedded server-side; they're registered here only so the
 * hotspots can measure the words.
 */

interface TextItem {
  index: number
  lines: string[]
  family: string
  size: number
  /** Approximate box in viewBox units, for the click target. */
  box: { x: number; y: number; w: number; h: number }
}

function parse(svg: string): Document {
  return new DOMParser().parseFromString(svg, 'image/svg+xml')
}

function attrNum(el: Element, name: string, fallback = 0): number {
  const v = parseFloat(el.getAttribute(name) ?? '')
  return Number.isFinite(v) ? v : fallback
}

function inherited(el: Element, name: string): string | null {
  let n: Element | null = el
  while (n) {
    const v = n.getAttribute(name)
    if (v) return v
    n = n.parentElement
  }
  return null
}

let measureCtx: CanvasRenderingContext2D | null = null
function measure(text: string, family: string, size: number, weight: string, italic: boolean): number {
  if (typeof document === 'undefined') return text.length * size * 0.55
  measureCtx ??= document.createElement('canvas').getContext('2d')
  if (!measureCtx) return text.length * size * 0.55
  measureCtx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${family}`
  return measureCtx.measureText(text).width
}

function readItems(doc: Document): TextItem[] {
  return [...doc.querySelectorAll('text')].map((t, index) => {
    const spans = [...t.querySelectorAll('tspan')]
    const lines = spans.length ? spans.map((s) => s.textContent ?? '') : [t.textContent ?? '']
    const family = (inherited(t, 'font-family') ?? 'serif').replace(/&apos;/g, "'")
    const size = parseFloat(inherited(t, 'font-size') ?? '16') || 16
    const weight = inherited(t, 'font-weight') ?? '400'
    const italic = inherited(t, 'font-style') === 'italic'
    const spacing = parseFloat(inherited(t, 'letter-spacing') ?? '0') || 0
    const anchor = inherited(t, 'text-anchor') ?? 'start'
    const x = attrNum(t, 'x')
    let y = attrNum(t, 'y')
    let lastY = y
    spans.forEach((s, i) => {
      if (s.hasAttribute('y')) lastY = attrNum(s, 'y')
      else if (i > 0) lastY += attrNum(s, 'dy', size * 1.2)
      else lastY += attrNum(s, 'dy')
      if (i === 0) y = lastY
    })
    const w = Math.max(...lines.map((l) => measure(l, family, size, weight, italic) + spacing * l.length), size)
    const left = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x
    return { index, lines, family: family.split(',')[0].replace(/['"]/g, '').trim(), size, box: { x: left, y: y - size * 0.9, w, h: lastY - y + size * 1.2 } }
  })
}

function viewBox(doc: Document): { w: number; h: number } {
  const vb = doc.documentElement.getAttribute('viewBox')?.split(/[\s,]+/).map(Number)
  if (vb && vb.length === 4 && vb[2] > 0) return { w: vb[2], h: vb[3] }
  return { w: attrNum(doc.documentElement, 'width', 1000), h: attrNum(doc.documentElement, 'height', 1000) }
}

/** Register the SVG's embedded faces with the page so measurement uses the real fonts. */
function registerFonts(svg: string) {
  if (typeof FontFace === 'undefined') return
  const re = /@font-face\s*{([^}]*)}/g
  for (const m of svg.matchAll(re)) {
    const body = m[1]
    const family = /font-family:\s*['"]?([^;'"]+)/i.exec(body)?.[1]
    const src = /url\((data:font\/woff2;base64,[^)]+)\)/i.exec(body)?.[1]
    if (!family || !src) continue
    const weight = /font-weight:\s*([^;]+)/i.exec(body)?.[1]?.trim() ?? '400'
    const style = /font-style:\s*([^;]+)/i.exec(body)?.[1]?.trim() ?? 'normal'
    const face = new FontFace(family, `url(${src})`, { weight, style })
    face.load().then((f) => document.fonts.add(f)).catch(() => {})
  }
}

/**
 * A blob URL for an SVG, made and revoked in the same effect — a memoized URL revoked
 * by an effect cleanup dies under Strict Mode's double effects and on any remount.
 */
export function useSvgUrl(svg: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!svg) return
    const next = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    setUrl(next) // eslint-disable-line react-hooks/set-state-in-effect
    return () => URL.revokeObjectURL(next)
  }, [svg])
  return svg ? url : null
}

function download(href: string, name: string) {
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.click()
}

export function useLiveType({ svg, spec, name, onChange }: { svg: string; spec: PrintSpec; name: string; onChange: (svg: string) => void }) {
  const doc = useMemo(() => parse(svg), [svg])
  const [fontsReady, setFontsReady] = useState(0)
  const items = useMemo(() => readItems(doc), [doc, fontsReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const vb = useMemo(() => viewBox(doc), [doc])
  const url = useSvgUrl(svg)
  const [focus, setFocus] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [exporting, setExporting] = useState(false)
  const fieldRefs = useRef<Record<number, HTMLTextAreaElement | null>>({})

  // Edits change the words, never the embedded faces: register them once per set of fonts.
  const fontKey = useMemo(() => /<style>[\s\S]{0,400}/.exec(svg)?.[0] ?? '', [svg])
  useEffect(() => {
    registerFonts(svg)
    document.fonts.ready.then(() => setFontsReady((n) => n + 1))
  }, [fontKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const commit = (index: number, value: string) => {
    const next = parse(svg)
    const t = next.querySelectorAll('text')[index]
    if (!t) return
    const spans = [...t.querySelectorAll('tspan')]
    const lines = value.split('\n')
    if (spans.length) {
      spans.forEach((s, i) => {
        s.textContent = i < spans.length - 1 ? (lines[i] ?? '') : lines.slice(i).join(' ')
      })
    } else {
      t.textContent = lines.join(' ')
    }
    onChange(new XMLSerializer().serializeToString(next))
  }

  const exportPng = async () => {
    if (!url) return
    setExporting(true)
    try {
      const inches = bleedSize(spec)
      const w = Math.round(inches.w * 300)
      const h = Math.round(inches.h * 300)
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0, w, h)
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      if (blob) {
        const href = URL.createObjectURL(blob)
        download(href, `${name || 'design'} 300dpi.png`)
        setTimeout(() => URL.revokeObjectURL(href), 5000)
      }
    } finally {
      setExporting(false)
    }
  }

  return { items, vb, url, focus, setFocus, drafts, setDrafts, commit, exportPng, exporting, fieldRefs }
}

/** The sheet: the SVG as an image, with a click target over each piece of type. */
export function LiveTypeSheet({ state, width, height }: { state: ReturnType<typeof useLiveType>; width: number; height: number }) {
  const { url, items, vb, focus, setFocus, fieldRefs } = state
  return (
    <div className="relative bg-white paper-shadow" style={{ width, height }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img src={url} alt="" className="absolute inset-0 w-full h-full select-none" draggable={false} />}
      {items.map((it) => (
        <button
          key={it.index}
          type="button"
          aria-label={`Edit “${it.lines.join(' ')}”`}
          onClick={() => {
            setFocus(it.index)
            fieldRefs.current[it.index]?.focus()
          }}
          className="absolute rounded-[3px] transition-colors"
          style={{
            left: `${(it.box.x / vb.w) * 100}%`,
            top: `${(it.box.y / vb.h) * 100}%`,
            width: `${(it.box.w / vb.w) * 100}%`,
            height: `${(it.box.h / vb.h) * 100}%`,
            outline: focus === it.index ? '2px solid var(--cyan)' : '1px dashed rgba(34,184,232,.0)',
            outlineOffset: 3,
            background: focus === it.index ? 'rgba(34,184,232,.08)' : undefined,
          }}
          onMouseEnter={(e) => {
            if (focus !== it.index) e.currentTarget.style.outline = '1px dashed rgba(34,184,232,.7)'
          }}
          onMouseLeave={(e) => {
            if (focus !== it.index) e.currentTarget.style.outline = '1px dashed rgba(34,184,232,0)'
          }}
        />
      ))}
    </div>
  )
}

/** The panel: one field per piece of type. Changes apply as you type. */
export function LiveTypePanel({ state, svg, name }: { state: ReturnType<typeof useLiveType>; svg: string; name: string }) {
  const { items, focus, setFocus, drafts, setDrafts, commit, exportPng, exporting, fieldRefs } = state
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border px-3.5 py-3 text-[13px] leading-relaxed" style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}>
        <span style={{ color: 'var(--ok)' }}>●</span> Every word is live type. Editing it costs nothing, takes no time, and nothing else on the page can change.
      </div>
      <div className="flex flex-col gap-2.5">
        {items.map((it) => {
          const value = drafts[it.index] ?? it.lines.join('\n')
          return (
            <label key={it.index} className="block">
              <span className="text-[11.5px] uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                {it.family} · {Math.round(it.size)}
              </span>
              <textarea
                ref={(el) => {
                  fieldRefs.current[it.index] = el
                }}
                value={value}
                rows={Math.max(1, value.split('\n').length)}
                onFocus={() => setFocus(it.index)}
                onChange={(e) => {
                  const v = e.target.value
                  setDrafts((d) => ({ ...d, [it.index]: v }))
                  commit(it.index, v)
                }}
                onBlur={() => setDrafts((d) => {
                  const next = { ...d }
                  delete next[it.index]
                  return next
                })}
                className="mt-1 w-full resize-none rounded-lg border px-3 py-2 text-[14px] leading-snug outline-none"
                style={{ background: 'var(--chrome-2)', borderColor: focus === it.index ? 'var(--cyan)' : 'var(--line)', color: 'var(--ink)' }}
              />
            </label>
          )
        })}
        {items.length === 0 && (
          <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
            This SVG came back without live text. Try designing it again.
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={exportPng}
          disabled={exporting}
          className="flex-1 h-10 rounded-lg text-[14px] font-semibold text-white disabled:opacity-60"
          style={{ background: 'var(--magenta)' }}
        >
          {exporting ? 'Rendering…' : 'Print file (300 DPI)'}
        </button>
        <button
          type="button"
          onClick={() => {
            const href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
            download(href, `${name || 'design'}.svg`)
            setTimeout(() => URL.revokeObjectURL(href), 5000)
          }}
          className="h-10 px-3.5 rounded-lg text-[14px] border"
          style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}
        >
          SVG
        </button>
      </div>
    </div>
  )
}
