'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { formatCents } from '@/lib/print/models'
import { catalogProduct, formatSize } from '@/lib/print/spec'
import {
  LAYER_KIND_LABEL,
  LAYER_PRODUCTS,
  LAYER_PROMPT,
  clampBox,
  type FracBox,
  type Idea,
  type Layer,
  type LayerProject,
  type PrintFile,
} from '@/lib/print/layers'
import { api, ApiError, shortId, thumb } from '../api'
import { Notice, ProductGlyph, SignInGate, useNotice } from '../ui'
import { deleteProject, listProjects, saveProject } from './projects'
import { LiveTypePanel, LiveTypeSheet, useLiveType, useSvgUrl } from './LiveType'

/**
 * Layers (/print/layers): print design as pieces, on Nano Banana 3.
 *
 * Draw a design, then have the model pull it apart — background, picture, words, logo —
 * and from then on every change is made to one piece. The layer list says, for each
 * piece, whether it's still the original pixels; that line is the point of the page.
 */

type Busy = { label: string; hint?: string; at: number; layerId?: string } | null

const PROBLEMS: { before: string; after: string }[] = [
  { before: 'Fixing one word redrew the whole design', after: 'Words are their own layer. Changing them can’t touch the art.' },
  { before: 'Nothing could move once it was drawn', after: 'Every piece drags and scales, and the background behind it is already filled in.' },
  { before: 'A new photo meant a new everything', after: 'Swap one picture. Everything else stays the pixels you approved.' },
  { before: 'One flyer, ten products, ten redesigns', after: 'Make the set: the same pieces laid out again on a postcard, a door hanger, a sign.' },
  { before: 'Not enough pixels for a poster', after: 'The print file upscales to 4K or 8K, to 300 DPI at full size.' },
  { before: 'Typos cost a render, and might drift', after: 'Live type: real fonts in an SVG. Edits are free and instant.' },
]

const now = () => Math.floor(Date.now() / 1000)

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export function LayerLab() {
  const [projects, setProjects] = useState<LayerProject[] | null>(null)
  // Projects load after mount, so reading the URL here can't cause a hydration mismatch.
  const [openId, setOpenId] = useState<string | null>(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('p')))
  const [authed, setAuthed] = useState<boolean | null>(null)
  const { notice, notify } = useNotice()

  useEffect(() => {
    listProjects().then(setProjects)
    // The print API answers 401 when signed out; a cheap check up front.
    fetch('/api/print/presets').then((r) => setAuthed(r.status !== 401)).catch(() => setAuthed(true))
  }, [])

  const open = useCallback((id: string | null) => {
    setOpenId(id)
    const url = id ? `/print/layers?p=${id}` : '/print/layers'
    window.history.replaceState(null, '', url)
  }, [])

  const upsert = useCallback((p: LayerProject) => {
    const next = { ...p, updatedAt: now() }
    setProjects((list) => [next, ...(list ?? []).filter((x) => x.id !== p.id)])
    saveProject(next)
    return next
  }, [])

  const remove = useCallback((id: string) => {
    setProjects((list) => (list ?? []).filter((x) => x.id !== id))
    deleteProject(id)
  }, [])

  if (authed === false) return <SignInGate callbackUrl="/print/layers" />
  const current = projects?.find((p) => p.id === openId) ?? null

  return (
    <div className="h-full flex flex-col">
      {current ? (
        <ProjectView key={current.id} project={current} projects={projects ?? []} upsert={upsert} open={open} notify={notify} />
      ) : (
        <StartView projects={projects} upsert={upsert} open={open} remove={remove} notify={notify} />
      )}
      <Notice notice={notice} />
    </div>
  )
}

function Header({ children, back }: { children?: React.ReactNode; back: () => void }) {
  return (
    <header className="shrink-0 h-14 flex items-center gap-3 px-4 sm:px-5 border-b" style={{ borderColor: 'var(--line)', background: 'var(--chrome)' }}>
      <button type="button" onClick={back} className="w-9 h-9 -ml-2 rounded-lg inline-flex items-center justify-center" style={{ color: 'var(--ink-2)' }} aria-label="Back">
        <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.6}>
          <path d="M10 3L5 8l5 5" />
        </svg>
      </button>
      <LayersGlyph />
      <h1 className="text-[16px] font-semibold">Layers</h1>
      <span className="text-[11px] px-2 py-0.5 rounded-full border" style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}>
        Nano Banana 3
      </span>
      <div className="flex-1" />
      {children}
    </header>
  )
}

function LayersGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="w-5 h-5" fill="none" strokeWidth={1.5}>
      <path d="M10 3l7 3.5-7 3.5-7-3.5z" stroke="var(--magenta)" />
      <path d="M3 10l7 3.5 7-3.5" stroke="var(--cyan)" />
      <path d="M3 13.5L10 17l7-3.5" stroke="var(--ink-2)" />
    </svg>
  )
}

function Elapsed({ busy }: { busy: NonNullable<Busy> }) {
  const [s, setS] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setS(Math.floor((Date.now() - busy.at) / 1000)), 1000)
    return () => clearInterval(t)
  }, [busy.at])
  return (
    <div className="fixed left-1/2 -translate-x-1/2 bottom-6 z-[70] flex items-center gap-3 rounded-full border pl-3 pr-4 h-11 shadow-2xl" style={{ background: 'var(--raise)', borderColor: 'var(--line)' }} role="status">
      <span className="layers-spin" aria-hidden />
      <span className="text-[14px]">{busy.label}</span>
      <span className="text-[13px] tabular-nums" style={{ color: 'var(--muted)' }}>
        {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
        {busy.hint ? ` · ${busy.hint}` : ''}
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function StartView({
  projects,
  upsert,
  open,
  remove,
  notify,
}: {
  projects: LayerProject[] | null
  upsert: (p: LayerProject) => LayerProject
  open: (id: string | null) => void
  remove: (id: string) => void
  notify: (m: string) => void
}) {
  const [productKey, setProductKey] = useState<string>(LAYER_PRODUCTS[0])
  const [brief, setBrief] = useState('')
  const [mode, setMode] = useState<'layers' | 'type'>('layers')
  const [busy, setBusy] = useState<Busy>(null)
  const product = catalogProduct(productKey)!

  const [ideas, setIdeas] = useState<{ brief: string; productKey: string; list: Idea[] } | null>(null)
  const [refs, setRefs] = useState<Ref[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  const addFiles = async (files: FileList | null) => {
    if (!files) return
    const room = 4 - refs.length
    const added: Ref[] = []
    for (const f of Array.from(files).slice(0, room)) {
      if (!f.type.startsWith('image/')) continue
      try {
        const data = await shrinkImage(f, 1024)
        added.push({ id: shortId(), kind: refs.length + added.length === 0 && f.type === 'image/png' ? 'logo' : 'product', data })
      } catch {
        notify(`Couldn’t read ${f.name}.`)
      }
    }
    setRefs((r) => [...r, ...added].slice(0, 4))
  }

  const think = async (more = false) => {
    const text = more && ideas ? ideas.brief : brief.trim() || product.sampleIdeas[0]
    const key = more && ideas ? ideas.productKey : productKey
    setBusy({ label: more ? 'Four more directions…' : 'Writing four directions and drawing them…', hint: 'about a minute', at: Date.now() })
    try {
      const r = await api<{ ideas: Idea[]; cents: number }>('/api/print/layers', {
        method: 'POST',
        json: { op: 'ideas', productKey: key, brief: text, avoid: more && ideas ? ideas.list.map((i) => i.name) : [], refs: refs.map((r) => ({ kind: r.kind, data: r.data })) },
      })
      setIdeas({ brief: text, productKey: key, list: more && ideas ? [...r.ideas, ...ideas.list] : r.ideas })
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That didn’t work. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const choose = async (idea: Idea) => {
    if (!ideas) return
    const base: LayerProject = {
      id: shortId(),
      setId: shortId(),
      name: idea.words.split('·')[0].trim().slice(0, 60) || idea.name,
      brief: ideas.brief,
      productKey: ideas.productKey,
      width: idea.width,
      height: idea.height,
      mode,
      ideas: ideas.list,
      ideaId: idea.id,
      layers: [],
      cents: 0,
      createdAt: now(),
      updatedAt: now(),
    }
    if (mode === 'layers') {
      // The project view develops it: 2K and split into layers.
      open(upsert({ ...base, flatUrl: idea.url, rawUrl: idea.url }).id)
      return
    }
    setBusy({ label: 'Setting it in live type…', hint: 'about 40 s', at: Date.now() })
    try {
      const r = await api<{ svg: string; width: number; height: number; cents: number }>('/api/print/layers', {
        method: 'POST',
        json: { op: 'type', productKey: ideas.productKey, idea: { concept: idea.concept, words: idea.words } },
      })
      open(upsert({ ...base, svg: r.svg, width: r.width, height: r.height, cents: r.cents }).id)
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That didn’t work. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <Header back={() => (window.location.href = '/print')} />
      <div className="flex-1 overflow-y-auto print-scroll">
        <main className="max-w-[1120px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
          <div className="grid lg:grid-cols-[1fr_400px] gap-10 items-start">
            <section>
              <h2 className="text-[30px] sm:text-[38px] font-semibold leading-[1.1] tracking-tight">
                Design it once.
                <br />
                <span style={{ color: 'var(--ink-2)' }}>Then change one piece at a time.</span>
              </h2>
              <p className="mt-4 text-[15px] leading-relaxed max-w-[560px]" style={{ color: 'var(--ink-2)' }}>
                Kan pitches four ideas that have nothing in common — one crafted, one clever, one all type, one wild — and Nano Banana 3 draws them. Pick one and it’s
                pulled apart into layers: background, picture, words. After that, a change is made to the one piece it’s about, and every other piece stays exactly
                the pixels you liked.
              </p>

              <div className="mt-8 grid grid-cols-4 sm:grid-cols-8 gap-2">
                {LAYER_PRODUCTS.map((key) => {
                  const p = catalogProduct(key)!
                  const active = key === productKey
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setProductKey(key)}
                      className="rounded-xl border pt-2 pb-1.5 flex flex-col items-center gap-1 transition-colors"
                      style={{ borderColor: active ? 'var(--magenta)' : 'var(--line)', background: active ? 'var(--magenta-soft)' : 'var(--chrome-2)' }}
                      aria-pressed={active}
                    >
                      <ProductGlyph spec={p.spec} box={40} active={active} />
                      <span className="text-[11.5px] leading-tight text-center px-1" style={{ color: active ? 'var(--ink)' : 'var(--ink-2)' }}>
                        {p.name}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                <textarea
                  value={brief}
                  onChange={(e) => setBrief(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy) think()
                  }}
                  rows={3}
                  placeholder={`What’s it for? e.g. ${product.sampleIdeas[0]}`}
                  className="w-full resize-none bg-transparent outline-none text-[15px] leading-relaxed px-1"
                  style={{ color: 'var(--ink)' }}
                />
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  {refs.map((r) => (
                    <div key={r.id} className="flex items-center gap-1.5 rounded-lg border pl-1 pr-1.5 h-10" style={{ borderColor: 'var(--line)' }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.data} alt="" className="w-8 h-8 object-contain rounded layers-checker" />
                      <select
                        value={r.kind}
                        onChange={(e) => setRefs((all) => all.map((x) => (x.id === r.id ? { ...x, kind: e.target.value as Ref['kind'] } : x)))}
                        className="bg-transparent text-[12.5px] outline-none"
                        style={{ color: 'var(--ink-2)' }}
                        aria-label="What this image is"
                      >
                        <option value="logo">Logo</option>
                        <option value="product">Product</option>
                        <option value="photo">Photo</option>
                      </select>
                      <button type="button" onClick={() => setRefs((all) => all.filter((x) => x.id !== r.id))} className="text-[14px] px-0.5" style={{ color: 'var(--muted)' }} aria-label="Remove">
                        ×
                      </button>
                    </div>
                  ))}
                  {refs.length < 4 && (
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="h-10 px-3 rounded-lg border border-dashed text-[13px]"
                      style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}
                      title="Your logo, your product, your place: every idea is built around them"
                    >
                      + Logo or photos
                    </button>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      addFiles(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <div className="inline-flex rounded-lg border p-0.5" style={{ borderColor: 'var(--line)' }} role="radiogroup" aria-label="How to hold the design">
                    {(
                      [
                        ['layers', 'In layers'],
                        ['type', 'Live type (SVG)'],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={mode === m}
                        onClick={() => setMode(m)}
                        className="h-8 px-3 rounded-md text-[13px]"
                        style={{ background: mode === m ? 'var(--raise)' : 'transparent', color: mode === m ? 'var(--ink)' : 'var(--muted)' }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
                    {product.name} · {formatSize(product.spec)}
                  </span>
                  <div className="flex-1" />
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => think()}
                    className="h-10 px-5 rounded-xl text-[14px] font-semibold text-white disabled:opacity-60"
                    style={{ background: 'var(--magenta)' }}
                  >
                    {brief.trim() ? 'Show me ideas' : 'Try the example'}
                  </button>
                </div>
              </div>
            </section>

            <aside className="rounded-2xl border overflow-hidden" style={{ borderColor: 'var(--line)' }}>
              <div className="px-4 py-3 text-[12px] uppercase tracking-wider border-b" style={{ color: 'var(--muted)', borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                What layers fix
              </div>
              <ul>
                {PROBLEMS.map((p, i) => (
                  <li key={i} className="px-4 py-3 border-b last:border-b-0" style={{ borderColor: 'var(--line)' }}>
                    <div className="text-[13px] line-through decoration-1" style={{ color: 'var(--muted)', textDecorationColor: 'var(--err)' }}>
                      {p.before}
                    </div>
                    <div className="text-[14px] mt-0.5 leading-snug">{p.after}</div>
                  </li>
                ))}
              </ul>
            </aside>
          </div>

          {ideas && (
            <section className="mt-12">
              <div className="flex items-baseline justify-between gap-4 mb-4">
                <h3 className="text-[13px] uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                  Pick one · {catalogProduct(ideas.productKey)?.name}
                </h3>
                <button type="button" disabled={!!busy} onClick={() => think(true)} className="h-9 px-4 rounded-lg border text-[13.5px] disabled:opacity-60" style={{ borderColor: 'var(--line)' }}>
                  Four more, different
                </button>
              </div>
              <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                {ideas.list.map((idea) => (
                  <button
                    key={idea.id}
                    type="button"
                    disabled={!!busy}
                    onClick={() => choose(idea)}
                    className="group text-left rounded-xl border overflow-hidden transition-colors hover:border-[var(--magenta)] disabled:opacity-60"
                    style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}
                  >
                    <div className="mat flex items-center justify-center p-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={thumb(idea.url, 600)} alt={idea.name} className="paper-shadow max-h-[340px] w-auto" />
                    </div>
                    <div className="px-3 py-2.5">
                      <div className="text-[14px] font-semibold">{idea.name}</div>
                      <div className="text-[12.5px] leading-snug mt-0.5" style={{ color: 'var(--ink-2)' }}>
                        {idea.pitch}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {projects && projects.length > 0 && (
            <section className="mt-14">
              <h3 className="text-[13px] uppercase tracking-wider mb-4" style={{ color: 'var(--muted)' }}>
                Your layered designs
              </h3>
              <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
                {projects.map((p) => (
                  <div key={p.id} className="group relative rounded-xl border overflow-hidden" style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                    <button type="button" onClick={() => open(p.id)} className="block w-full text-left">
                      <div className="mat aspect-square flex items-center justify-center p-4">
                        <MiniSheet project={p} box={150} />
                      </div>
                      <div className="px-3 py-2.5">
                        <div className="text-[13.5px] truncate">{p.name}</div>
                        <div className="text-[12px] truncate" style={{ color: 'var(--muted)' }}>
                          {catalogProduct(p.productKey)?.name} · {p.mode === 'type' ? 'live type' : `${p.layers.length} layers`}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Delete “${p.name}”?`)) remove(p.id)
                      }}
                      className="absolute top-2 right-2 h-7 px-2.5 rounded-lg text-[12px] opacity-0 group-hover:opacity-100 focus:opacity-100"
                      style={{ background: 'rgba(19,24,22,.85)', color: 'var(--ink-2)' }}
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
      {busy && <Elapsed busy={busy} />}
    </>
  )
}

// ---------------------------------------------------------------------------
// The layered sheet
// ---------------------------------------------------------------------------

/** A small, static rendering of a project, for lists and the set strip. */
function MiniSheet({ project, box }: { project: LayerProject; box: number }) {
  const svgUrl = useSvgUrl(project.mode === 'type' ? project.svg : undefined)
  const ratio = project.width && project.height ? project.width / project.height : (() => {
    const s = catalogProduct(project.productKey)?.spec
    return s ? (s.widthIn + 2 * s.bleedIn) / (s.heightIn + 2 * s.bleedIn) : 1
  })()
  const w = ratio >= 1 ? box : box * ratio
  const h = ratio >= 1 ? box / ratio : box
  return (
    <div className="relative bg-white paper-shadow overflow-hidden" style={{ width: w, height: h }}>
      {/* eslint-disable @next/next/no-img-element */}
      {project.mode === 'type' && svgUrl && <img src={svgUrl} alt="" className="absolute inset-0 w-full h-full" />}
      {project.mode === 'layers' && project.layers.length === 0 && project.flatUrl && (
        <img src={thumb(project.flatUrl, 400)} alt="" className="absolute inset-0 w-full h-full object-cover" />
      )}
      {project.layers
        .filter((l) => !l.hidden)
        .map((l) => (
          <img
            key={l.id}
            src={thumb(l.url, 400)}
            alt=""
            className="absolute max-w-none"
            style={{ left: `${l.box.x * 100}%`, top: `${l.box.y * 100}%`, width: `${l.box.w * 100}%`, height: `${l.box.h * 100}%` }}
          />
        ))}
      {/* eslint-enable @next/next/no-img-element */}
    </div>
  )
}

/** Low-res alpha maps, so a click lands on the piece you can see rather than its bounding box. */
function useHitMaps(layers: Layer[]) {
  const maps = useRef(new Map<string, { w: number; h: number; a: Uint8ClampedArray } | 'loading' | 'failed'>())
  useEffect(() => {
    for (const l of layers) {
      if (l.kind === 'background' || maps.current.has(l.url)) continue
      maps.current.set(l.url, 'loading')
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => {
        try {
          const k = Math.min(1, 220 / Math.max(img.naturalWidth, img.naturalHeight))
          const c = document.createElement('canvas')
          c.width = Math.max(1, Math.round(img.naturalWidth * k))
          c.height = Math.max(1, Math.round(img.naturalHeight * k))
          const ctx = c.getContext('2d', { willReadFrequently: true })!
          ctx.drawImage(img, 0, 0, c.width, c.height)
          const d = ctx.getImageData(0, 0, c.width, c.height).data
          const a = new Uint8ClampedArray(c.width * c.height)
          for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3]
          maps.current.set(l.url, { w: c.width, h: c.height, a })
        } catch {
          maps.current.set(l.url, 'failed')
        }
      }
      img.onerror = () => maps.current.set(l.url, 'failed')
      img.src = thumb(l.url, 400)
    }
  }, [layers])

  return useCallback((l: Layer, fx: number, fy: number) => {
    const u = (fx - l.box.x) / l.box.w
    const v = (fy - l.box.y) / l.box.h
    if (u < 0 || v < 0 || u > 1 || v > 1) return false
    const m = maps.current.get(l.url)
    if (!m || typeof m === 'string') return true
    // A little slack around thin type, so letters are easy to grab.
    const r = 2
    const cx = Math.floor(u * (m.w - 1))
    const cy = Math.floor(v * (m.h - 1))
    for (let y = Math.max(0, cy - r); y <= Math.min(m.h - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(m.w - 1, cx + r); x++) if (m.a[y * m.w + x] > 24) return true
    return false
  }, [])
}

function useFit(ratio: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const pad = window.innerWidth < 640 ? 24 : 64
      const aw = el.clientWidth - pad * 2
      const ah = el.clientHeight - pad * 2
      if (aw <= 0 || ah <= 0) return
      const w = Math.min(aw, ah * ratio)
      setSize({ w: Math.round(w), h: Math.round(w / ratio) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ratio])
  return { ref, size }
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

interface Snapshot {
  layers: Layer[]
  width: number
  height: number
}

function ProjectView({
  project,
  projects,
  upsert,
  open,
  notify,
}: {
  project: LayerProject
  projects: LayerProject[]
  upsert: (p: LayerProject) => LayerProject
  open: (id: string | null) => void
  notify: (m: string) => void
}) {
  const product = catalogProduct(project.productKey)!
  const [busy, setBusy] = useState<Busy>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [exploded, setExploded] = useState(false)
  const [peek, setPeek] = useState(false)
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false })
  const [instruction, setInstruction] = useState('')
  const [addText, setAddText] = useState('')
  const [setMenu, setSetMenu] = useState(false)
  const [tool, setTool] = useState<Tool>('move')
  const [liftAt, setLiftAt] = useState<{ x: number; y: number } | null>(null)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [brush, setBrush] = useState(0.05)
  const [paintText, setPaintText] = useState('')
  const [talkText, setTalkText] = useState('')
  const history = useRef<Snapshot[]>([])
  const projectRef = useRef(project)
  projectRef.current = project

  const ratio = project.width && project.height ? project.width / project.height : 0.75
  const { ref: matRef, size } = useFit(ratio)
  const hit = useHitMaps(project.layers)
  const layers = project.layers
  const sel = layers.find((l) => l.id === selected) ?? null
  const untouched = layers.filter((l) => l.edits === 0).length
  const siblings = projects.filter((p) => p.setId === project.setId).sort((a, b) => a.createdAt - b.createdAt)

  const save = useCallback(
    (patch: Partial<LayerProject>, remember = true) => {
      const cur = projectRef.current
      if (remember && patch.layers) {
        history.current = [...history.current.slice(-29), { layers: cur.layers, width: cur.width, height: cur.height }]
      }
      const next = upsert({ ...cur, ...patch, ...(patch.layers || patch.svg ? { print: undefined } : {}) })
      projectRef.current = next
      return next
    },
    [upsert],
  )

  const call = useCallback(
    async <T extends object>(label: string, hint: string | undefined, body: Record<string, unknown>, layerId?: string): Promise<T | null> => {
      setBusy({ label, hint, at: Date.now(), layerId })
      try {
        const r = await api<T>('/api/print/layers', { method: 'POST', json: { brief: projectRef.current.brief, ...body } })
        const cents = (r as { cents?: number }).cents
        if (cents) save({ cents: projectRef.current.cents + cents }, false)
        return r
      } catch (err) {
        notify(err instanceof ApiError ? err.message : 'That didn’t work. Try again.')
        return null
      } finally {
        setBusy(null)
      }
    },
    [notify, save],
  )

  // ---- split -------------------------------------------------------------

  const split = useCallback(async () => {
    const p = projectRef.current
    if (!p.rawUrl) return
    const r = await call<{ layers: Layer[]; width: number; height: number; rawUrl: string; flatUrl: string; cents: number }>(
      'Pulling it apart into layers…',
      'about 40 s',
      { op: 'develop', productKey: p.productKey, ideaUrl: p.rawUrl },
    )
    if (!r) return
    save({ layers: r.layers, width: r.width, height: r.height, rawUrl: r.rawUrl, flatUrl: r.flatUrl }, false)
    history.current = []
    // Show the pieces separating once, so it's obvious what just happened.
    setExploded(true)
    setTimeout(() => setExploded(false), 2600)
  }, [call, save])

  /** Open the chosen idea whole, as one layer. Pieces come off it only when asked. */
  const begin = useCallback(async () => {
    const p = projectRef.current
    if (!p.rawUrl) return
    const r = await call<{ layers: Layer[]; width: number; height: number; flatUrl: string }>('Opening it…', undefined, { op: 'begin', productKey: p.productKey, ideaUrl: p.rawUrl })
    if (r) save({ layers: r.layers, width: r.width, height: r.height, flatUrl: r.flatUrl }, false)
  }, [call, save])

  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (project.mode === 'layers' && project.layers.length === 0 && project.rawUrl) begin()
  }, [project, begin])

  // ---- modes -------------------------------------------------------------

  const background = layers.find((l) => l.kind === 'background') ?? null

  const runLift = async (x: number, y: number) => {
    const bg = projectRef.current.layers.find((l) => l.kind === 'background')
    if (!bg) return
    setLiftAt({ x, y })
    const r = await call<{ layer: Layer; backgroundUrl: string }>('Lifting it off the page…', 'about 25 s', {
      op: 'lift',
      layer: bg,
      point: { x, y },
      sheet: { width: project.width, height: project.height },
    })
    setLiftAt(null)
    if (!r) return
    save({ layers: [...projectRef.current.layers.map((l) => (l.id === bg.id ? { ...l, url: r.backgroundUrl } : l)), r.layer] })
    setSelected(r.layer.id)
  }

  const runPaint = async () => {
    const bg = projectRef.current.layers.find((l) => l.kind === 'background')
    if (!bg || !strokes.length || !paintText.trim()) return
    const mask = strokesToMask(strokes, project.width, project.height)
    const r = await call<{ url: string }>('Changing only the painted part…', 'about 30 s', {
      op: 'paint',
      layer: bg,
      mask,
      instruction: paintText.trim(),
      sheet: { width: project.width, height: project.height },
    }, bg.id)
    if (!r) return
    save({ layers: projectRef.current.layers.map((l) => (l.id === bg.id ? { ...l, url: r.url, edits: l.edits + 1 } : l)) })
    setStrokes([])
    setPaintText('')
  }

  const runTalk = async (instruction: string) => {
    const text = instruction.trim()
    if (!text) return
    const cur = projectRef.current
    const key = layersKey(cur.layers)
    const previousId = cur.talk && cur.talk.base === key ? cur.talk.id : null
    const r = await call<{ url: string; id: string | null; continued: boolean }>(previousId ? 'Continuing the conversation…' : 'Talking to the design…', 'about 20 s', {
      op: 'talk',
      layers: cur.layers,
      sheet: { width: cur.width, height: cur.height },
      previousId,
      instruction: text,
    })
    if (!r) return
    const next: Layer[] = [{ id: shortId(), name: 'Design', kind: 'background', url: r.url, box: { x: 0, y: 0, w: 1, h: 1 }, edits: 1 }]
    const turns = [...(previousId && cur.talk ? cur.talk.turns : []), { prompt: text, url: r.url }]
    save({ layers: next, talk: { id: r.id, base: layersKey(next), turns } })
    setTalkText('')
  }

  const runRetype = async () => {
    const r = await call<{ svg: string; width: number; height: number }>('Rebuilding it with live type…', 'about 40 s', {
      op: 'retype',
      layers: project.layers,
      sheet: { width: project.width, height: project.height },
    })
    if (!r) return
    const p = upsert({
      ...project,
      id: shortId(),
      name: `${project.name} · live type`,
      mode: 'type',
      svg: r.svg,
      width: r.width,
      height: r.height,
      layers: [],
      talk: undefined,
      print: undefined,
      cents: 0,
      createdAt: now(),
    })
    open(p.id)
  }

  // ---- edits -------------------------------------------------------------

  const runEdit = async () => {
    const text = instruction.trim()
    if (!sel || !text) return
    const kindLabel = LAYER_KIND_LABEL[sel.kind].toLowerCase()
    if (sel.kind === 'background') {
      const r = await call<{ url: string }>(`Repainting the background only…`, 'about 20 s', { op: 'restyle', layer: sel, instruction: text, layers: projectRef.current.layers, sheet: { width: project.width, height: project.height } }, sel.id)
      if (!r) return
      save({ layers: projectRef.current.layers.map((l) => (l.id === sel.id ? { ...l, url: r.url, edits: l.edits + 1 } : l)) })
    } else {
      const r = await call<{ url: string; box: FracBox }>(`Redrawing the ${kindLabel} only…`, 'about 15 s', {
        op: 'edit',
        layer: sel,
        sheet: { width: project.width, height: project.height },
        instruction: text,
      }, sel.id)
      if (!r) return
      save({ layers: projectRef.current.layers.map((l) => (l.id === sel.id ? { ...l, url: r.url, box: r.box, edits: l.edits + 1 } : l)) })
    }
    setInstruction('')
  }

  const runAdd = async () => {
    const text = addText.trim()
    if (!text) return
    const r = await call<{ layer: Layer }>('Drawing it on its own layer…', 'about 15 s', { op: 'add', prompt: text, sheet: { width: project.width, height: project.height } })
    if (!r) return
    save({ layers: [...projectRef.current.layers, { ...r.layer, edits: 1 }] })
    setSelected(r.layer.id)
    setAddText('')
  }

  const refit = async (toKey: string) => {
    setSetMenu(false)
    const to = catalogProduct(toKey)!
    const r = await call<{ layers: Layer[]; width: number; height: number }>(`Laying the same pieces out on a ${to.name.toLowerCase()}…`, 'about 30 s', {
      op: 'refit',
      layers: project.layers,
      sheet: { width: project.width, height: project.height },
      toProductKey: toKey,
    })
    if (!r) return
    const p = upsert({
      ...project,
      id: shortId(),
      productKey: toKey,
      name: `${project.name} · ${to.name}`,
      width: r.width,
      height: r.height,
      layers: r.layers,
      flatUrl: undefined,
      rawUrl: undefined,
      print: undefined,
      cents: 0,
      createdAt: now(),
    })
    open(p.id)
  }

  const makePrint = async () => {
    const r = await call<PrintFile>('Flattening and upscaling for print…', 'about 30 s', {
      op: 'print',
      productKey: project.productKey,
      layers: project.layers,
      sheet: { width: project.width, height: project.height },
    })
    if (r) save({ print: { url: r.url, width: r.width, height: r.height, dpi: r.dpi, upscaled: r.upscaled } }, false)
  }

  const toStudio = async () => {
    if (!project.print) return
    const r = await call<{ designId: string }>('Opening it in the studio…', undefined, { op: 'studio', productKey: project.productKey, name: project.name, print: project.print })
    if (r) window.location.href = `/print/${r.designId}`
  }

  const undo = useCallback(() => {
    const last = history.current.pop()
    if (last) save({ layers: last.layers, width: last.width, height: last.height }, false)
  }, [save])

  const patchLayer = useCallback(
    (id: string, patch: Partial<Layer>, remember = true) => save({ layers: projectRef.current.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }, remember),
    [save],
  )

  const move = (id: string, dir: 1 | -1) => {
    const list = [...projectRef.current.layers]
    const i = list.findIndex((l) => l.id === id)
    const j = i + dir
    if (i < 0 || j < 1 || j >= list.length || list[i].kind === 'background') return
    ;[list[i], list[j]] = [list[j], list[i]]
    save({ layers: list })
  }

  // ---- keyboard ----------------------------------------------------------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea')
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault()
        undo()
        return
      }
      if (typing) return
      if (e.key === 'Escape') setSelected(null)
      const l = projectRef.current.layers.find((x) => x.id === selected)
      if (!l || l.kind === 'background') return
      const step = e.shiftKey ? 0.02 : 0.004
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
      if (d) {
        e.preventDefault()
        patchLayer(l.id, { box: clampBox({ ...l.box, x: l.box.x + d[0], y: l.box.y + d[1] }) })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, undo, patchLayer])

  // ---- pointer: select, drag, scale -------------------------------------

  const sheetRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; mode: 'move' | 'scale'; px: number; py: number; box: FracBox; moved: boolean } | null>(null)

  const frac = (e: React.PointerEvent) => {
    const r = sheetRef.current!.getBoundingClientRect()
    return { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height }
  }

  const painting = useRef(false)

  const onSheetDown = (e: React.PointerEvent) => {
    if (exploded || busy || !layers.length) return
    const { fx, fy } = frac(e)
    if (tool === 'lift') {
      runLift(fx, fy)
      return
    }
    if (tool === 'talk') return
    if (tool === 'paint') {
      painting.current = true
      setStrokes((s) => [...s, { r: brush, pts: [[fx, fy]] }])
      ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
      return
    }
    const top = [...layers].reverse().find((l) => !l.hidden && (l.kind === 'background' || hit(l, fx, fy)))
    setSelected(top?.id ?? null)
    if (!top || top.kind === 'background') return
    drag.current = { id: top.id, mode: 'move', px: e.clientX, py: e.clientY, box: top.box, moved: false }
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  const onScaleDown = (e: React.PointerEvent, l: Layer) => {
    e.stopPropagation()
    drag.current = { id: l.id, mode: 'scale', px: e.clientX, py: e.clientY, box: l.box, moved: false }
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  const onMove = (e: React.PointerEvent) => {
    if (painting.current) {
      const { fx, fy } = frac(e)
      setStrokes((s) => {
        const last = s[s.length - 1]
        return last ? [...s.slice(0, -1), { ...last, pts: [...last.pts, [fx, fy]] }] : s
      })
      return
    }
    const d = drag.current
    if (!d || !size.w) return
    const dx = (e.clientX - d.px) / size.w
    const dy = (e.clientY - d.py) / size.h
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 0.003) return
    let box: FracBox
    if (d.mode === 'move') {
      box = { ...d.box, x: d.box.x + dx, y: d.box.y + dy }
      // Snap to the sheet's center lines.
      const cx = box.x + box.w / 2
      const cy = box.y + box.h / 2
      const v = Math.abs(cx - 0.5) < 0.012
      const h = Math.abs(cy - 0.5) < 0.012
      if (v) box.x = 0.5 - box.w / 2
      if (h) box.y = 0.5 - box.h / 2
      setGuides({ v, h })
    } else {
      const k = Math.max(0.1, (d.box.w + dx) / d.box.w)
      box = { ...d.box, w: d.box.w * k, h: d.box.h * k }
    }
    // The first movement goes on the undo stack; the rest of the gesture replaces it.
    patchLayer(d.id, { box: clampBox(box) }, !d.moved)
    d.moved = true
  }

  const onUp = () => {
    painting.current = false
    drag.current = null
    setGuides({ v: false, h: false })
  }

  // ---- render ------------------------------------------------------------

  const typeState = useLiveType({
    svg: project.svg ?? '',
    spec: product.spec,
    name: project.name,
    onChange: (svg) => save({ svg }, false),
  })

  const gap = Math.max(48, size.w * 0.2)
  const busyLayer = busy?.layerId

  return (
    <>
      <Header back={() => open(null)}>
        <span className="hidden md:inline text-[13px] truncate max-w-[280px]" style={{ color: 'var(--ink-2)' }}>
          {project.name}
        </span>
        <span className="hidden sm:inline text-[12.5px]" style={{ color: 'var(--muted)' }}>
          {formatCents(project.cents)} on this design
        </span>
      </Header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Canvas */}
        <div className="flex-1 min-h-[52vh] lg:min-h-0 flex flex-col">
          <div ref={matRef} className="flex-1 mat relative flex items-center justify-center overflow-hidden" style={{ perspective: 2200 }}>
            {size.w > 0 && project.mode === 'type' && project.svg && <LiveTypeSheet state={typeState} width={size.w} height={size.h} />}

            {size.w > 0 && project.mode === 'layers' && (
              <div
                ref={sheetRef}
                className="relative select-none"
                style={{
                  width: size.w,
                  height: size.h,
                  transformStyle: 'preserve-3d',
                  transform: exploded ? 'rotateX(56deg) rotateZ(-36deg) scale(0.72)' : 'none',
                  transition: 'transform 700ms cubic-bezier(.2,.7,.2,1)',
                  touchAction: 'none',
                  cursor: exploded ? 'default' : tool === 'lift' ? 'crosshair' : tool === 'paint' ? 'cell' : tool === 'move' && sel && sel.kind !== 'background' ? 'move' : 'default',
                }}
                onPointerDown={onSheetDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
              >
                {/* Before the split: the flat design, scanning while the model works. */}
                {layers.length === 0 && project.flatUrl && (
                  <div className="absolute inset-0 bg-white paper-shadow overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={thumb(project.flatUrl, 1600)} alt="" className="w-full h-full object-cover" draggable={false} />
                    {busy && <div className="layers-scan" />}
                  </div>
                )}

                {layers.map((l, i) => {
                  if (l.hidden) return null
                  const isSel = l.id === selected
                  return (
                    <div
                      key={l.id}
                      className="absolute inset-0 pointer-events-none"
                      style={{
                        transform: exploded ? `translateZ(${i * gap}px)` : 'none',
                        transition: 'transform 700ms cubic-bezier(.2,.7,.2,1)',
                        outline: exploded ? `1px solid ${l.edits ? 'var(--magenta)' : 'rgba(34,184,232,.55)'}` : 'none',
                        background: exploded && l.kind !== 'background' ? 'rgba(34,184,232,.04)' : undefined,
                        boxShadow: l.kind === 'background' && !exploded ? '0 6px 14px rgba(0,0,0,.28)' : undefined,
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={thumb(l.url, 2000)}
                        alt={l.name}
                        draggable={false}
                        className="absolute max-w-none"
                        style={{ left: `${l.box.x * 100}%`, top: `${l.box.y * 100}%`, width: `${l.box.w * 100}%`, height: `${l.box.h * 100}%` }}
                      />
                      {busyLayer === l.id && (
                        <div className="absolute overflow-hidden" style={{ left: `${l.box.x * 100}%`, top: `${l.box.y * 100}%`, width: `${l.box.w * 100}%`, height: `${l.box.h * 100}%` }}>
                          <div className="layers-scan" />
                        </div>
                      )}
                      {exploded && (
                        <span
                          className="absolute -top-6 left-0 text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap"
                          style={{ background: 'var(--raise)', color: l.edits ? 'var(--magenta)' : 'var(--cyan)' }}
                        >
                          {l.name}
                        </span>
                      )}
                      {isSel && !exploded && l.kind !== 'background' && (
                        <div
                          className="absolute pointer-events-none"
                          style={{
                            left: `${l.box.x * 100}%`,
                            top: `${l.box.y * 100}%`,
                            width: `${l.box.w * 100}%`,
                            height: `${l.box.h * 100}%`,
                            outline: '1.5px solid var(--magenta)',
                            outlineOffset: 2,
                          }}
                        >
                          <div
                            className="absolute -right-[9px] -bottom-[9px] w-[14px] h-[14px] rounded-full border-2 pointer-events-auto cursor-nwse-resize"
                            style={{ background: 'var(--paper)', borderColor: 'var(--magenta)' }}
                            onPointerDown={(e) => onScaleDown(e, l)}
                            onPointerMove={onMove}
                            onPointerUp={onUp}
                            aria-label="Drag to resize"
                          />
                        </div>
                      )}
                      {isSel && !exploded && l.kind === 'background' && <div className="absolute inset-0 pointer-events-none" style={{ outline: '1.5px solid var(--magenta)', outlineOffset: 2 }} />}
                    </div>
                  )
                })}

                {tool === 'paint' && strokes.length > 0 && (
                  <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${size.w} ${size.h}`}>
                    {strokes.map((st, i) => (
                      <polyline
                        key={i}
                        points={st.pts.map(([x, y]) => `${x * size.w},${y * size.h}`).join(' ')}
                        fill="none"
                        stroke="rgba(230,0,126,.45)"
                        strokeWidth={st.r * size.w}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}
                  </svg>
                )}
                {liftAt && (
                  <div
                    className="absolute rounded-full pointer-events-none animate-ping"
                    style={{ left: `calc(${liftAt.x * 100}% - 22px)`, top: `calc(${liftAt.y * 100}% - 22px)`, width: 44, height: 44, border: '3px solid var(--magenta)' }}
                  />
                )}

                {guides.v && <div className="absolute top-0 bottom-0 left-1/2 w-px pointer-events-none" style={{ background: 'var(--cyan)' }} />}
                {guides.h && <div className="absolute left-0 right-0 top-1/2 h-px pointer-events-none" style={{ background: 'var(--cyan)' }} />}

                {peek && project.flatUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumb(project.flatUrl, 1600)} alt="The original" className="absolute inset-0 w-full h-full object-cover pointer-events-none" />
                )}
              </div>
            )}

            {project.mode === 'layers' && layers.length > 0 && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 z-10">
                <div className="flex rounded-xl border p-0.5 backdrop-blur" style={{ borderColor: 'var(--line)', background: 'rgba(19,24,22,.85)' }} role="radiogroup" aria-label="Mode">
                  {TOOLS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={tool === t.id}
                      disabled={!!busy}
                      onClick={() => {
                        setTool(t.id)
                        setExploded(false)
                      }}
                      className="h-8 px-3.5 rounded-lg text-[13px] disabled:opacity-60"
                      style={{ background: tool === t.id ? 'var(--magenta)' : 'transparent', color: tool === t.id ? 'white' : 'var(--ink-2)' }}
                    >
                      {t.label}
                    </button>
                  ))}
                  <button type="button" disabled={!!busy} onClick={runRetype} className="h-8 px-3.5 rounded-lg text-[13px] disabled:opacity-60" style={{ color: 'var(--ink-2)' }} title="Rebuild this design as SVG with every word as real, editable text">
                    Live type ↗
                  </button>
                </div>
                <div className="text-[12px] px-2.5 py-1 rounded-md backdrop-blur" style={{ background: 'rgba(19,24,22,.7)', color: 'var(--ink-2)' }}>
                  {TOOLS.find((t) => t.id === tool)?.hint}
                </div>
              </div>
            )}

            {project.mode === 'layers' && layers.length > 0 && (
              <div className="absolute bottom-3 left-3 flex gap-1.5">
                <ToolButton active={exploded} onClick={() => setExploded((v) => !v)} label="Exploded view">
                  Exploded
                </ToolButton>
                {project.flatUrl && (
                  <ToolButton
                    active={peek}
                    label="Hold to compare with the original"
                    onPointerDown={() => setPeek(true)}
                    onPointerUp={() => setPeek(false)}
                    onPointerLeave={() => setPeek(false)}
                  >
                    Hold: original
                  </ToolButton>
                )}
                <ToolButton onClick={undo} label="Undo (Ctrl+Z)" disabled={!history.current.length}>
                  Undo
                </ToolButton>
              </div>
            )}
          </div>

          {/* The set */}
          {project.mode === 'layers' && layers.length > 0 && (
            <div className="shrink-0 border-t px-3 py-2.5 flex items-center gap-2.5 overflow-x-auto print-scroll" style={{ borderColor: 'var(--line)', background: 'var(--chrome)' }}>
              <span className="text-[12px] uppercase tracking-wider shrink-0 mr-1" style={{ color: 'var(--muted)' }}>
                The set
              </span>
              {siblings.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => open(s.id)}
                  className="shrink-0 rounded-lg border p-1.5 flex items-center gap-2"
                  style={{ borderColor: s.id === project.id ? 'var(--magenta)' : 'var(--line)', background: 'var(--chrome-2)' }}
                  title={catalogProduct(s.productKey)?.name}
                >
                  <MiniSheet project={s} box={44} />
                  <span className="text-[12px] pr-1" style={{ color: 'var(--ink-2)' }}>
                    {catalogProduct(s.productKey)?.name}
                  </span>
                </button>
              ))}
              <div className="relative shrink-0">
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => setSetMenu((v) => !v)}
                  className="h-[58px] px-3 rounded-lg border border-dashed text-[13px] disabled:opacity-50"
                  style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}
                >
                  + Same pieces, another product
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Panel */}
        <aside className="lg:w-[340px] shrink-0 border-t lg:border-t-0 lg:border-l overflow-y-auto print-scroll" style={{ borderColor: 'var(--line)', background: 'var(--chrome)' }}>
          <div className="p-4 flex flex-col gap-5">
            {project.mode === 'type' && project.svg && <LiveTypePanel state={typeState} svg={project.svg} name={project.name} />}

            {project.mode === 'layers' && layers.length === 0 && (
              <div className="text-[14px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                {busy ? (
                  <>Nano Banana 3 is separating the background, the picture and the words into their own layers, each in its exact place.</>
                ) : (
                  <>
                    <p>This design is still one flat picture.</p>
                    <button type="button" onClick={split} className="mt-3 h-10 px-4 rounded-lg text-[14px] font-semibold text-white" style={{ background: 'var(--magenta)' }}>
                      Split into layers
                    </button>
                  </>
                )}
              </div>
            )}

            {project.mode === 'layers' && layers.length > 0 && (
              <>
                <div>
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-[13px] uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                      Layers
                    </h2>
                    <span className="text-[12.5px]" style={{ color: untouched === layers.length ? 'var(--cyan)' : 'var(--ink-2)' }}>
                      {untouched} of {layers.length} still original pixels
                    </span>
                  </div>
                  <ul className="mt-2 rounded-xl border overflow-hidden" style={{ borderColor: 'var(--line)' }}>
                    {[...layers].reverse().map((l) => {
                      const isSel = l.id === selected
                      return (
                        <li
                          key={l.id}
                          className="flex items-center gap-2.5 px-2.5 py-2 border-b last:border-b-0 cursor-pointer"
                          style={{ borderColor: 'var(--line)', background: isSel ? 'var(--magenta-soft)' : 'var(--chrome-2)' }}
                          onClick={() => setSelected(l.id)}
                        >
                          <div className="w-10 h-10 rounded-md shrink-0 overflow-hidden flex items-center justify-center layers-checker">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={thumb(l.url, 120)} alt="" className="max-w-full max-h-full" style={{ opacity: l.hidden ? 0.35 : 1 }} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-[14px] truncate">{l.name}</div>
                            <div className="text-[11.5px]" style={{ color: l.edits ? 'var(--magenta)' : 'var(--cyan)' }}>
                              {LAYER_KIND_LABEL[l.kind]} · {l.edits ? `redrawn${l.edits > 1 ? ` ×${l.edits}` : ''}` : 'original'}
                            </div>
                          </div>
                          {l.kind !== 'background' && isSel && (
                            <div className="flex flex-col -my-1">
                              <IconButton label="Bring forward" onClick={() => move(l.id, 1)} d="M4 10l4-4 4 4" />
                              <IconButton label="Send backward" onClick={() => move(l.id, -1)} d="M4 6l4 4 4-4" />
                            </div>
                          )}
                          <IconButton
                            label={l.hidden ? 'Show' : 'Hide'}
                            onClick={() => patchLayer(l.id, { hidden: !l.hidden })}
                            d={l.hidden ? 'M2 8s2.2-4 6-4 6 4 6 4M3 13L13 3' : 'M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4zM8 9.6a1.6 1.6 0 100-3.2 1.6 1.6 0 000 3.2z'}
                          />
                          {l.kind !== 'background' && (
                            <IconButton label="Delete" onClick={() => save({ layers: layers.filter((x) => x.id !== l.id) })} d="M4 4l8 8M12 4l-8 8" />
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </div>

                {tool === 'lift' && (
                  <ModeNote title="Tap to lift">
                    Tap anything on the page — the roll, the mug, a headline. Nano Banana 3 finds its exact outline from the tap, lifts it onto its own layer and fills in the page behind it. The
                    lifted piece is the original pixels, not a redraw. Switch to Move to drag it.
                  </ModeNote>
                )}

                {tool === 'paint' && (
                  <div>
                    <ModeNote title="Paint to change">
                      Brush over the part to change, then say what goes there. It’s a hard mask: outside your strokes the page can’t change by a single pixel. Paints the page itself; lifted
                      pieces stay on top.
                    </ModeNote>
                    <div className="flex items-center gap-3 mt-3">
                      <span className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
                        Brush
                      </span>
                      <input type="range" min={0.015} max={0.15} step={0.005} value={brush} onChange={(e) => setBrush(Number(e.target.value))} className="flex-1" aria-label="Brush size" />
                      <button type="button" onClick={() => setStrokes([])} disabled={!strokes.length} className="h-8 px-3 rounded-lg border text-[12.5px] disabled:opacity-40" style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}>
                        Clear
                      </button>
                    </div>
                    <div className="mt-2.5 rounded-xl border p-2" style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                      <textarea
                        value={paintText}
                        onChange={(e) => setPaintText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            if (!busy) runPaint()
                          }
                        }}
                        rows={2}
                        placeholder={strokes.length ? 'What goes there? e.g. a small vase of tulips' : 'Paint over something first'}
                        className="w-full resize-none bg-transparent outline-none text-[14px] leading-relaxed px-1"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={!!busy || !strokes.length || !paintText.trim() || !background}
                          onClick={runPaint}
                          className="h-9 px-4 rounded-lg text-[13.5px] font-semibold text-white disabled:opacity-50"
                          style={{ background: 'var(--magenta)' }}
                        >
                          Change the painted part
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {tool === 'talk' && (
                  <div>
                    <ModeNote title="Talk to it">
                      Ask for changes one after another. Each one continues the same conversation with Nano Banana 3, so it remembers the earlier asks and keeps everything else steady.
                      Talking flattens lifted pieces back into the page.
                    </ModeNote>
                    {project.talk && project.talk.turns.length > 0 && (
                      <ol className="mt-3 flex flex-col gap-1.5">
                        {project.talk.turns.map((t, i) => (
                          <li key={i}>
                            <button
                              type="button"
                              disabled={!!busy}
                              onClick={() => {
                                const next: Layer[] = [{ id: shortId(), name: 'Design', kind: 'background', url: t.url, box: { x: 0, y: 0, w: 1, h: 1 }, edits: 1 }]
                                // Going back to an earlier turn ends the conversation; the next ask starts fresh from it.
                                save({ layers: next })
                              }}
                              className="w-full flex items-center gap-2.5 text-left rounded-lg px-1.5 py-1 hover:bg-[var(--chrome-2)]"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={thumb(t.url, 120)} alt="" className="w-9 h-9 object-cover rounded" />
                              <span className="text-[13px] leading-snug" style={{ color: 'var(--ink-2)' }}>
                                {i + 1}. {t.prompt}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ol>
                    )}
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {TALK_CHIPS.map((c) => (
                        <button key={c} type="button" disabled={!!busy} onClick={() => runTalk(c)} className="h-8 px-3 rounded-full border text-[12.5px] disabled:opacity-50" style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}>
                          {c}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2.5 rounded-xl border p-2" style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                      <textarea
                        value={talkText}
                        onChange={(e) => setTalkText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            if (!busy) runTalk(talkText)
                          }
                        }}
                        rows={2}
                        placeholder="e.g. make the mug cobalt blue"
                        className="w-full resize-none bg-transparent outline-none text-[14px] leading-relaxed px-1"
                      />
                      <div className="flex justify-end">
                        <button type="button" disabled={!!busy || !talkText.trim()} onClick={() => runTalk(talkText)} className="h-9 px-4 rounded-lg text-[13.5px] font-semibold text-white disabled:opacity-50" style={{ background: 'var(--magenta)' }}>
                          Ask
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {tool !== 'move' ? null : sel ? (
                  <div>
                    <h3 className="text-[15px] font-medium">{sel.name}</h3>
                    <p className="text-[12.5px] mt-0.5 leading-snug" style={{ color: 'var(--muted)' }}>
                      {sel.kind === 'background'
                        ? 'Repaints behind everything. The words, picture and logo stay exactly as they are.'
                        : `Only this layer is redrawn. The other ${layers.length - 1} don’t change by a single pixel.`}
                      {sel.kind !== 'background' && ' Drag it to move, pull the corner to resize, arrows to nudge.'}
                    </p>
                    <div className="mt-2.5 rounded-xl border p-2" style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                      <textarea
                        value={instruction}
                        onChange={(e) => setInstruction(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            if (!busy) runEdit()
                          }
                        }}
                        rows={2}
                        placeholder={LAYER_PROMPT[sel.kind].placeholder}
                        className="w-full resize-none bg-transparent outline-none text-[14px] leading-relaxed px-1"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={!!busy || !instruction.trim()}
                          onClick={runEdit}
                          className="h-9 px-4 rounded-lg text-[13.5px] font-semibold text-white disabled:opacity-50"
                          style={{ background: 'var(--magenta)' }}
                        >
                          {LAYER_PROMPT[sel.kind].action}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-[13.5px]" style={{ color: 'var(--ink-2)' }}>
                    Tap any piece on the page to change it, or drag it somewhere new.
                  </p>
                )}

                {tool === 'move' && (
                <div>
                  <h3 className="text-[13px] uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                    Add a piece
                  </h3>
                  <div className="mt-2 flex gap-2">
                    <input
                      value={addText}
                      onChange={(e) => setAddText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !busy) runAdd()
                      }}
                      placeholder="e.g. a “Free coffee” badge"
                      className="flex-1 min-w-0 h-9 rounded-lg border px-3 text-[14px] outline-none"
                      style={{ background: 'var(--chrome-2)', borderColor: 'var(--line)' }}
                    />
                    <button
                      type="button"
                      disabled={!!busy || !addText.trim()}
                      onClick={runAdd}
                      className="h-9 px-3 rounded-lg text-[13.5px] border disabled:opacity-50"
                      style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}
                    >
                      Add
                    </button>
                  </div>
                  <p className="text-[12px] mt-1.5" style={{ color: 'var(--muted)' }}>
                    Drawn on its own with a real transparent background.
                  </p>
                  {layers.length === 1 && (
                    <button type="button" disabled={!!busy} onClick={split} className="mt-4 w-full h-9 rounded-lg border text-[13.5px] disabled:opacity-50" style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}>
                      Split it all into layers at once (about 40 s)
                    </button>
                  )}
                </div>
                )}

                <div className="pt-1 border-t" style={{ borderColor: 'var(--line)' }}>
                  {project.print ? (
                    <div className="mt-4">
                      <div className="text-[14px]">Print file ready</div>
                      <div className="text-[12.5px] mt-0.5" style={{ color: 'var(--muted)' }}>
                        {project.print.width} × {project.print.height} px · {project.print.dpi} DPI
                        {project.print.upscaled ? ` · upscaled ${project.print.upscaled}` : ''}
                      </div>
                      <div className="flex gap-2 mt-3">
                        <a
                          href={project.print.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex-1 h-10 rounded-lg text-[14px] font-semibold text-white inline-flex items-center justify-center"
                          style={{ background: 'var(--magenta)' }}
                        >
                          Open file
                        </a>
                        <button type="button" onClick={toStudio} disabled={!!busy} className="h-10 px-3.5 rounded-lg text-[14px] border" style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}>
                          To the studio
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={makePrint}
                      className="mt-4 w-full h-10 rounded-lg text-[14px] font-semibold text-white disabled:opacity-60"
                      style={{ background: 'var(--magenta)' }}
                    >
                      Make the print file
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      {setMenu && (
        <div className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.5)' }} onClick={() => setSetMenu(false)}>
          <div className="w-full max-w-[460px] rounded-2xl border p-4" style={{ background: 'var(--chrome)', borderColor: 'var(--line)' }} onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[15px] font-medium">Same pieces, another product</h3>
            <p className="text-[13px] mt-1" style={{ color: 'var(--muted)' }}>
              The background is recomposed for the new shape; your words, picture and logo come along untouched, laid out to fit.
            </p>
            <div className="grid grid-cols-4 gap-2 mt-4">
              {LAYER_PRODUCTS.filter((k) => k !== project.productKey).map((key) => {
                const p = catalogProduct(key)!
                return (
                  <button key={key} type="button" onClick={() => refit(key)} className="rounded-xl border pt-2 pb-1.5 flex flex-col items-center gap-1" style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                    <ProductGlyph spec={p.spec} box={40} />
                    <span className="text-[11.5px] leading-tight text-center px-1" style={{ color: 'var(--ink-2)' }}>
                      {p.name}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {busy && <Elapsed busy={busy} />}
    </>
  )
}

function ToolButton({
  children,
  active,
  label,
  disabled,
  ...handlers
}: {
  children: React.ReactNode
  active?: boolean
  label: string
  disabled?: boolean
  onClick?: () => void
  onPointerDown?: () => void
  onPointerUp?: () => void
  onPointerLeave?: () => void
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      {...handlers}
      className="h-8 px-3 rounded-lg text-[12.5px] border backdrop-blur disabled:opacity-40"
      style={{ background: active ? 'var(--magenta)' : 'rgba(19,24,22,.8)', borderColor: active ? 'var(--magenta)' : 'var(--line)', color: active ? 'white' : 'var(--ink-2)' }}
    >
      {children}
    </button>
  )
}

function IconButton({ label, onClick, d }: { label: string; onClick: () => void; d: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0"
      style={{ color: 'var(--ink-2)' }}
    >
      <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">
        <path d={d} />
      </svg>
    </button>
  )
}

type Tool = 'move' | 'lift' | 'paint' | 'talk'

const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'move', label: 'Move', hint: 'Tap a piece to change it; drag to move it' },
  { id: 'lift', label: 'Lift', hint: 'Tap anything to lift it onto its own layer' },
  { id: 'paint', label: 'Paint', hint: 'Brush over what should change — nothing else can' },
  { id: 'talk', label: 'Talk', hint: 'Ask for changes, one after another' },
]

const TALK_CHIPS = ['Make it Spanish', 'Make it evening', 'Warmer, brighter light', 'Make the headline bigger']

/** A paint stroke in sheet fractions; r is the brush width as a fraction of the sheet's width. */
type Stroke = { r: number; pts: [number, number][] }

/** The strokes as a hard mask: white where the model may paint, black everywhere else. */
function strokesToMask(strokes: Stroke[], width: number, height: number): string {
  const scale = Math.min(1, 1536 / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, w, h)
  g.strokeStyle = '#fff'
  g.fillStyle = '#fff'
  g.lineCap = 'round'
  g.lineJoin = 'round'
  for (const s of strokes) {
    g.lineWidth = s.r * w
    if (s.pts.length === 1) {
      g.beginPath()
      g.arc(s.pts[0][0] * w, s.pts[0][1] * h, (s.r * w) / 2, 0, Math.PI * 2)
      g.fill()
      continue
    }
    g.beginPath()
    s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)))
    g.stroke()
  }
  return c.toDataURL('image/png')
}

/** Identifies a layer state, so Talk knows whether its conversation still matches the page. */
const layersKey = (layers: Layer[]) => layers.map((l) => `${l.url}@${l.box.x.toFixed(3)},${l.box.y.toFixed(3)},${l.box.w.toFixed(3)}${l.hidden ? 'h' : ''}`).join('|')

function ModeNote({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-[15px] font-medium">{title}</h3>
      <p className="text-[12.5px] mt-1 leading-relaxed" style={{ color: 'var(--muted)' }}>
        {children}
      </p>
    </div>
  )
}

/** Something of the business's, attached on the start screen and given to every idea. */
type Ref = { id: string; kind: 'logo' | 'product' | 'photo'; data: string }

/** A picked file as a data URL no bigger than `max` px a side: PNG keeps transparency, the rest go JPEG. */
async function shrinkImage(file: File, max: number): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth * k))
    c.height = Math.max(1, Math.round(img.naturalHeight * k))
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return file.type === 'image/png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.88)
  } finally {
    URL.revokeObjectURL(url)
  }
}
