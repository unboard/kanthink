'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { signIn, useSession } from 'next-auth/react'
import { ArrowUp, Camera, ChevronDown, Download, Globe, ImagePlus, Maximize2, Minimize2, PenLine, Plus, RefreshCw, Replace, Trash2, Undo2, X } from 'lucide-react'
import { api, shortId, uploadImage } from '@/components/print/api'
import { buildPrintPdf } from '@/lib/print/pdf'
import { loadFonts, look, mend, sideImage, sideVector, sized } from '@/lib/mix/browser'
import { FORMATS, formatOf } from '@/lib/mix/formats'
import { FACT_BLANKS, type Board, type El, type Facts, type MixProject, type Piece, type PieceEl, type Plan, type Role, type Side, type Site, fillFacts } from '@/lib/mix/types'
import { restack } from '@/lib/mix/stack'
import { zip } from '@/lib/mix/zip'
import { BoardView, boxOf } from './BoardView'
import { Cloud } from './Cloud'
import { Dust } from './dust'
import { mergeMixes } from '@/lib/mix/merge'
import type { BrandKit, PrintBrand } from '@/lib/print/types'
import { deleteMix, listMixes, onMerged, saveMix, sync } from './store'

/**
 * The Mix. One prompt fills the cloud with ingredients; canvases below are baked from
 * it. There is one input at the bottom, and it speaks to whatever is chosen: the cloud
 * when nothing is, a canvas, or the words on it.
 */

type Wave = 'cutouts' | 'more' | 'graphics' | 'marks' | 'scenes'
const WAVES: Record<Wave, { op: string; from?: number; label: string }> = {
  cutouts: { op: 'cutouts', from: 0, label: 'cutouts' },
  more: { op: 'cutouts', from: 16, label: 'more cutouts' },
  graphics: { op: 'graphics', from: 0, label: 'patterns' },
  marks: { op: 'graphics', from: 16, label: 'shapes and marks' },
  scenes: { op: 'scenes', label: 'scenes' },
}
const FIRST_BAKES = 4

/** Two sheets, with the solid one being yours: behind the other, or in front of it. */
const Order = ({ back }: { back?: boolean }) => {
  const other = <rect x="8.25" y="8.25" width="10" height="10" rx="2" fill="var(--sheet)" stroke="currentColor" strokeWidth="1.6" />
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
      {!back && other}
      <rect x="1.5" y="1.5" width="11.5" height="11.5" rx="2.4" fill="currentColor" stroke="var(--sheet)" strokeWidth={back ? 0 : 1.4} />
      {back && other}
    </svg>
  )
}
/** How big an ingredient starts out on a canvas: board units per picture pixel. */
const placedAt = (p: Piece, trim: { w: number; h: number }) => Math.min((trim.w * 0.45) / p.w, (trim.h * 0.45) / p.h)
/** Room kept over the row for its buttons, and under it for the one input. */
const OVER = 46
const UNDER = 84
const LABEL = 34

const EXAMPLES = [
  'A postcard for my pressure washing business. Spring special, 15% off driveways and decks.',
  'Grand opening for Hearth & Crumb, a neighborhood bakery. Free cinnamon roll with every coffee, Saturday 7am to noon.',
  'Summer swim lessons at the city pool, ages 4 to 10. Cheerful, for parents.',
]

const money = (cents: number) => (cents < 100 ? `${Math.round(cents)}¢` : `$${(cents / 100).toFixed(2)}`)
const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.')
const call = <T,>(json: unknown) => api<T & { cents: number }>('/api/mix', { method: 'POST', json })

function save(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}

/** Black or white, whichever reads on this color. */
function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#182023' : '#ffffff'
}

/** The campaign's loudest color, for the page's own buttons. */
function loudest(plan: Plan): string {
  const score = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return Math.max(r, g, b) - Math.min(r, g, b)
  }
  return [...plan.palette].sort((a, b) => score(b.hex) - score(a.hex))[0]?.hex ?? '#d8432a'
}

type Attach = { id: string; url: string; w: number; h: number; alpha: boolean; logo?: boolean }
const LAST_BRAND = 'mix-brand'

/** What a remembered brand tells a new mix: the same things reading its website did. */
function fromBrand(b: PrintBrand): { site: Site; images: Attach[] } {
  const d = b.data
  const pic = (i: BrandKit['assets'][number], logo = false): Attach => ({ id: shortId(), url: i.url, w: i.width ?? 1000, h: i.height ?? 1000, alpha: /\.(png|svg|webp)$/i.test(i.url), ...(logo ? { logo } : {}) })
  return {
    site: {
      name: d.details.business || b.name,
      phone: d.details.phone ?? '',
      web: (d.details.website || d.website || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, ''),
      about: d.details.tagline ?? '',
      text: [d.about, d.voice, d.details.address, d.details.other].filter(Boolean).join('\n'),
      colors: d.colors.map((c) => c.hex),
      fonts: d.fonts ?? [],
    },
    images: [...(d.logo ? [pic(d.logo, true)] : []), ...d.assets.slice(0, 4).map((a) => pic(a))],
  }
}
type Wait = Wave | 'plan' | 'add' | 'site' | 'lift' | 'logo'
const WAITING: Record<Exclude<Wait, Wave>, string> = { plan: '', add: 'yours', site: 'what’s on the website', lift: 'things from your pictures', logo: 'your logo' }
type Sorted = { name: string; role: Role | 'inspiration' | 'junk' }
/** A whole message that is just a web address. */
const ADDRESS = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i

/** Their pictures as pieces. Snapshots stay in the cloud to look at; canvases use what was taken out of them. */
const asPieces = (pics: Attach[], sorted: Sorted[]): Piece[] =>
  pics.flatMap((a, i) => {
    const s = sorted[i] ?? { name: 'Your picture', role: 'photo' }
    if (s.role === 'junk' && !a.logo) return []
    const role: Role | 'inspiration' = a.logo || s.role === 'junk' ? 'logo' : s.role
    return [{ id: a.id, name: s.name, role: role === 'inspiration' ? 'photo' : role, url: a.url, w: a.w, h: a.h, ...(a.alpha ? {} : { opaque: true }), ...(s.role === 'inspiration' ? { source: true } : {}) }]
  })
type Pick = { board: string; el: string | null } | null

export function MixStudio() {
  const { status } = useSession()
  const [mix, setMix] = useState<MixProject | null>(null)
  const [others, setOthers] = useState<MixProject[]>([])
  const [ready, setReady] = useState(false)
  const [fontsFor, setFontsFor] = useState<string | null>(null)
  const [waves, setWaves] = useState<Set<Wait>>(new Set())
  const [missing, setMissing] = useState<Wave[]>([])
  const [busy, setBusy] = useState<Record<string, string>>({})
  const [pick, setPick] = useState<Pick>(null)
  const [piece, setPiece] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [attached, setAttached] = useState<Attach[]>([])
  const [site, setSite] = useState('')
  const [brands, setBrands] = useState<PrintBrand[]>([])
  const [brand, setBrand] = useState<PrintBrand | null>(null)
  /** Pictures taken earlier, on any device, not used yet. */
  const [finds, setFinds] = useState<Attach[]>([])
  /** Photos just brought to an open mix, waiting to hear what they're for. */
  const [snaps, setSnaps] = useState<Attach[]>([])
  const [uploading, setUploading] = useState(false)
  const [wanted, setWanted] = useState<string[]>([])
  const [choosing, setChoosing] = useState(false)
  const [menu, setMenu] = useState<'mixes' | 'board' | 'sizes' | 'facts' | null>(null)
  const [undo, setUndo] = useState<Board[][]>([])
  const [notice, setNotice] = useState<string | null>(null)

  const live = useRef<MixProject | null>(null)
  const dust = useRef<Dust | null>(null)
  const dustEl = useRef<HTMLCanvasElement>(null)
  const sky = useRef<HTMLDivElement>(null)
  /** There only while the ingredients are put away. */
  const strip = useRef<HTMLButtonElement>(null)
  const [away, setAway] = useState(false)
  /** A new mix starts with the whole screen given to its ingredients; canvases come in when they're made. */
  const [stage, setStage] = useState<'making' | 'settling' | null>(null)
  const curtain = useRef<{ id: string; up: Promise<void> | null } | null>(null)
  /** When the last ingredient to turn up will have finished coming together. */
  const landed = useRef(0)
  /** Each canvas is handed a different way in (MOVES in lib/mix/server/bake.ts). */
  const moves = useRef(Math.floor(Math.random() * 8))
  const saving = useRef<ReturnType<typeof setTimeout> | null>(null)

  const say = useCallback((m: string) => setNotice(m), [])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(t)
  }, [notice])

  /** Every change goes through here: newest state in hand for the long calls, saved a moment later. */
  const update = useCallback((id: string, fn: (p: MixProject) => MixProject) => {
    const cur = live.current
    if (!cur || cur.id !== id) {
      // They moved to another mix while this one was still cooking: finish it on disk.
      listMixes().then((all) => {
        const p = all.find((x) => x.id === id)
        if (p) saveMix(fn(p))
      })
      return
    }
    const next = { ...fn(cur), updatedAt: Date.now() }
    live.current = next
    setMix(next)
    if (saving.current) clearTimeout(saving.current)
    saving.current = setTimeout(() => live.current && saveMix(live.current), 400)
  }, [])

  const show = useCallback((p: MixProject | null) => {
    if (live.current) saveMix(live.current)
    live.current = p
    setMix(p)
    setPick(null)
    setPiece(null)
    setUndo([])
    setMenu(null)
    setText('')
    setSnaps([])
    setAway(false)
    setStage(null)
    curtain.current = null
    dust.current?.clear()
    setMissing(p?.plan && p.pieces.length < 20 ? (Object.keys(WAVES) as Wave[]) : [])
    window.history.replaceState(null, '', p ? `/mix?m=${p.id}` : '/mix')
  }, [])

  useEffect(() => {
    listMixes().then((all) => {
      const id = new URLSearchParams(window.location.search).get('m')
      setOthers(all)
      const p = all.find((x) => x.id === id)
      if (p?.plan) show(p)
      else if (p) {
        // Closed before there was anything to show: hand back what was typed, to go again.
        window.history.replaceState(null, '', '/mix')
        if (ADDRESS.test(p.prompt)) setSite(p.prompt)
        else setText(p.prompt)
      }
      setReady(true)
    })
  }, [show])

  // What was taken or made on another device turns up when this one is looked at.
  useEffect(() => {
    if (status !== 'authenticated') return
    let on = true
    const join = async (id: string) => {
      const cur = live.current
      if (cur?.id !== id) return
      const theirs = (await listMixes()).find((x) => x.id === id)
      if (!theirs || live.current?.id !== id) return
      const next = mergeMixes(live.current, theirs)
      live.current = next
      setMix(next)
    }
    onMerged((id) => void join(id))
    const look = async () => {
      if (document.visibilityState !== 'visible') return
      api<{ finds: Attach[] }>('/api/mix/finds').then((r) => on && setFinds(r.finds), () => {})
      await sync()
      const all = await listMixes()
      if (!on) return
      setOthers(all)
      const want = new URLSearchParams(window.location.search).get('m')
      const p = want && !live.current ? all.find((x) => x.id === want) : null
      if (p) show(p)
    }
    void look()
    api<{ brands: PrintBrand[] }>('/api/print/brands').then(
      ({ brands: list }) => {
        if (!on) return
        setBrands(list)
        const last = localStorage.getItem(LAST_BRAND)
        setBrand((b) => b ?? (last === 'none' ? null : list.find((x) => x.id === last) ?? (list.length === 1 ? list[0] : null)))
      },
      () => {},
    )
    document.addEventListener('visibilitychange', look)
    return () => {
      on = false
      onMerged(null)
      document.removeEventListener('visibilitychange', look)
    }
  }, [status, show])

  const chooseBrand = useCallback((b: PrintBrand | null) => {
    setBrand(b)
    localStorage.setItem(LAST_BRAND, b?.id ?? 'none')
    if (b) setBrands((l) => [b, ...l.filter((x) => x.id !== b.id)])
  }, [])

  const used = useCallback((pics: Attach[]) => {
    const ids = pics.map((p) => p.id)
    setFinds((l) => l.filter((f) => !ids.includes(f.id)))
    void api('/api/mix/finds', { method: 'DELETE', json: { ids } }).catch(() => {})
  }, [])

  useEffect(() => {
    const d = new Dust(dustEl.current!)
    dust.current = d
    window.addEventListener('resize', d.resize)
    return () => {
      window.removeEventListener('resize', d.resize)
      d.stop()
    }
  }, [])

  // The first screen offers what's already started, as it is now.
  const open = !!mix
  useEffect(() => {
    if (!open) listMixes().then(setOthers)
  }, [open])

  const plan = mix?.plan
  useEffect(() => {
    if (!plan) return
    dust.current?.palette(plan.palette.map((c) => c.hex))
    let on = true
    loadFonts(plan).then(() => on && setFontsFor(plan.fonts.display + plan.fonts.text))
    return () => {
      on = false
    }
  }, [plan])

  const cooking = waves.size > 0
  useEffect(() => {
    dust.current?.swirlIn(cooking ? () => sky.current?.getBoundingClientRect() ?? null : null)
  }, [cooking])

  // -------------------------------------------------------------------------
  // The cloud
  // -------------------------------------------------------------------------

  const working = (w: Wait, on: boolean) =>
    setWaves((s) => {
      const n = new Set(s)
      if (on) n.add(w)
      else n.delete(w)
      return n
    })

  const addTo = useCallback((id: string, pieces: Piece[], cents: number) => update(id, (p) => ({ ...p, pieces: [...p.pieces, ...pieces], cents: p.cents + cents })), [update])

  const runWave = useCallback(
    async (id: string, plan: Plan, w: Wave, refs: string[]): Promise<boolean> => {
      working(w, true)
      try {
        const r = await call<{ pieces: Piece[] }>({ op: WAVES[w].op, from: WAVES[w].from, plan, refs })
        addTo(id, r.pieces, r.cents)
        setMissing((m) => m.filter((x) => x !== w))
        return true
      } catch (e) {
        console.error('[mix]', w, e)
        setMissing((m) => (m.includes(w) ? m : [...m, w]))
        return false
      } finally {
        working(w, false)
      }
    },
    [addTo],
  )

  // -------------------------------------------------------------------------
  // Baking
  // -------------------------------------------------------------------------

  const setBoard = useCallback((id: string, board: string, fn: (b: Board) => Board) => update(id, (p) => ({ ...p, boards: p.boards.map((b) => (b.id === board ? fn(b) : b)) })), [update])

  /** Ingredients stream from the cloud into their places. */
  const fly = useCallback(async (boardId: string, sides: Side[]) => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const jobs: Promise<void>[] = []
    let order = 0
    sides.forEach((side, i) => {
      const root = document.querySelector<HTMLElement>(`[data-board="${boardId}"][data-side="${i}"]`)
      if (!root) return
      root.classList.add('is-baking')
      const clip = root.getBoundingClientRect()
      const own = side.els.map((el) => {
        const node = root.querySelector<SVGElement>(`[data-el="${el.id}"]`)
        const land = () => node?.classList.add('is-landed')
        const delay = order++ * 85
        const from = el.t !== 'piece' ? null : strip.current ? strip.current.getBoundingClientRect() : document.querySelector(`[data-piece="${el.piece}"] img`)?.getBoundingClientRect()
        const p = el.t === 'piece' ? live.current?.pieces.find((x) => x.id === el.piece) : null
        const to = node?.getBoundingClientRect()
        if (!from || !p || !to || !dust.current) return new Promise<void>((r) => setTimeout(() => (land(), r()), delay + 700))
        // What's cropped off the canvas lands at its edge rather than beside it.
        const left = Math.max(to.left, clip.left)
        const top = Math.max(to.top, clip.top)
        const shown = { left, top, width: Math.min(to.right, clip.right) - left, height: Math.min(to.bottom, clip.bottom) - top }
        return dust.current.send(p.url, from, shown, delay).then(land)
      })
      jobs.push(
        Promise.all(own).then(() => {
          setTimeout(() => {
            root.classList.remove('is-baking')
            root.querySelectorAll('.is-landed').forEach((n) => n.classList.remove('is-landed'))
          }, 260)
        }),
      )
    })
    await Promise.all(jobs)
  }, [])

  /** The ingredients slide up and the canvases come in. Waits for the last arrival; after that it's a no-op. */
  const slideUp = useCallback((id: string): Promise<void> => {
    const c = curtain.current
    if (!c || c.id !== id) return Promise.resolve()
    const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
    c.up ??= (async () => {
      await wait(60)
      while (landed.current > performance.now()) await wait(landed.current - performance.now() + 20)
      await wait(500)
      if (curtain.current !== c) return
      setStage('settling')
      await wait(950)
      if (curtain.current !== c) return
      curtain.current = null
      setStage(null)
    })()
    return c.up
  }, [])

  const bakeBoard = useCallback(
    async (id: string, opts: { format: string; board?: string; note?: string; move?: number; unlike?: Board }) => {
      const p0 = live.current
      if (!p0?.plan || p0.id !== id) return
      const boardId = opts.board ?? shortId()
      const before = p0.boards.find((b) => b.id === boardId)
      if (!before)
        update(id, (p) => {
          // Another take on one that's there goes right beside it.
          const at = opts.unlike ? p.boards.findIndex((b) => b.id === opts.unlike!.id) + 1 || p.boards.length : p.boards.length
          return { ...p, boards: [...p.boards.slice(0, at), { id: boardId, format: opts.format, idea: '', sides: [] }, ...p.boards.slice(at)] }
        })
      else setUndo((u) => [...u.slice(-19), p0.boards])
      const tell = (label: string | null) =>
        setBusy((b) => {
          const n = { ...b }
          if (label) n[boardId] = label
          else delete n[boardId]
          return n
        })
      tell(opts.note ? 'Changing it' : 'Choosing ingredients')
      const common = () => {
        const p = live.current!
        return { op: 'bake', prompt: p.prompt, plan: p.plan, facts: p.facts, pieces: p.pieces.map((x) => ({ ...x, svg: undefined })), format: opts.format }
      }
      try {
        const r = await call<{ idea: string; sides: Side[] }>({
          ...common(),
          note: opts.note,
          move: opts.move ?? moves.current++,
          current: (opts.unlike ?? before)?.sides,
          others: p0.boards.filter((b) => b.id !== boardId && b.idea).map((b) => b.idea),
        })
        await slideUp(id)
        const made = await mend(live.current!, { id: boardId, format: opts.format, idea: r.idea, sides: r.sides })
        update(id, (p) => ({ ...p, boards: p.boards.map((b) => (b.id === boardId ? made : b)), cents: p.cents + r.cents }))
        if (live.current?.id === id) fly(boardId, made.sides)

        // One look at how it really came out, and a fix if it needs one.
        const seen = await look(live.current!, made, 1100)
        if (opts.note && !seen.problems.length) return
        tell('Taking a second look')
        const second = await call<{ idea: string; sides: Side[] }>({ ...common(), current: made.sides, seen })
        const fixed = await mend(live.current!, { ...made, sides: second.sides })
        const now = live.current?.boards.find((b) => b.id === boardId)
        // If they've already moved something, their version wins.
        if (now && now.sides !== made.sides) update(id, (p) => ({ ...p, cents: p.cents + second.cents }))
        else update(id, (p) => ({ ...p, boards: p.boards.map((b) => (b.id === boardId ? { ...b, idea: second.idea || b.idea, sides: fixed.sides } : b)), cents: p.cents + second.cents }))
      } catch (e) {
        const now = live.current?.boards.find((b) => b.id === boardId)
        if (now && !now.sides.length) {
          update(id, (p) => ({ ...p, boards: p.boards.filter((b) => b.id !== boardId) }))
          say(errText(e))
        } else if (before) say(errText(e))
      } finally {
        tell(null)
      }
    },
    [fly, say, slideUp, update],
  )

  const liftFrom = useCallback(
    async (id: string, plan: Plan, images: string[], borrow = false) => {
      working('lift', true)
      try {
        const r = await call<{ pictures: Sorted[]; pieces: Piece[]; style: string; colors: Plan['palette'] }>({ op: 'lift', plan, images: images.slice(0, 4), borrow })
        addTo(id, r.pieces, r.cents)
        return r
      } catch (e) {
        say(errText(e))
        return null
      } finally {
        working('lift', false)
      }
    },
    [addTo, say],
  )

  const begin = useCallback(async () => {
    const typed = text.trim()
    const address = site.trim()
    if (!typed && !address && !attached.length && !brand) return
    const t = Date.now()
    const p: MixProject = { id: shortId(), prompt: typed || address || 'From your pictures', pieces: [], boards: [], facts: { name: '', phone: '', web: '' }, cents: 0, createdAt: t, updatedAt: t }
    const yours = attached
    show(p)
    saveMix(p)
    curtain.current = { id: p.id, up: null }
    landed.current = 0
    setStage('making')
    // What they brought is the first thing on stage, before anyone has looked at it.
    const bring = (pics: Attach[]) =>
      update(p.id, (x) => ({
        ...x,
        pieces: [...x.pieces, ...pics.filter((a) => !x.pieces.some((q) => q.id === a.id)).map((a): Piece => ({ id: a.id, name: 'Your picture', role: a.logo ? 'logo' : 'photo', url: a.url, w: a.w, h: a.h, ...(a.alpha ? {} : { opaque: true }) }))],
      }))
    if (yours.length) setTimeout(() => bring(yours), 700)
    setAttached([])
    setSite('')
    setChoosing(false)
    working(address ? 'site' : 'plan', true)
    try {
      let about: Site | undefined
      let pics = yours
      let kit = address ? null : brand
      if (kit) {
        const b = fromBrand(kit)
        about = b.site
        pics = [...yours, ...b.images].slice(0, 6)
      }
      if (address) {
        try {
          const r = await call<{ site: Site; images: Omit<Attach, 'id'>[]; brand: PrintBrand | null }>({ op: 'site', url: address })
          about = r.site
          kit = r.brand
          if (kit) chooseBrand(kit)
          update(p.id, (x) => ({ ...x, cents: x.cents + r.cents }))
          pics = [...yours, ...r.images.map((i) => ({ ...i, id: shortId() }))].slice(0, 6)
          if (r.site.colors.length > 1) dust.current?.palette(r.site.colors)
        } catch (e) {
          if (!typed && !yours.length) throw e
          say(`${errText(e)} Making it from the rest.`)
        }
        working('plan', true)
        working('site', false)
      }
      if (pics.length > yours.length) bring(pics)
      const r = await call<{ plan: Plan; attached: Sorted[] }>({ op: 'plan', prompt: typed, images: pics.map((a) => a.url), wanted, site: about })
      setWanted([])
      used(yours)
      const mine = asPieces(pics, r.attached)
      const facts = { name: r.plan.facts.name || about?.name || '', phone: r.plan.facts.phone || about?.phone || '', web: r.plan.facts.web || about?.web || '' }
      const brief = [
        typed,
        about && `From their website, as facts only: ${[about.name, about.about, about.text.slice(0, 1800)].filter(Boolean).join('\n')}`,
        !typed && !about && `A collection gathered from pictures of ${r.attached.map((a) => a.name).join(', ')}. There is no business yet, so don’t invent one.`,
      ]
      update(p.id, (x) => ({ ...x, prompt: brief.filter(Boolean).join('\n\n'), plan: r.plan, facts, pieces: mine, brand: kit?.id, cents: x.cents + r.cents }))
      requestAnimationFrame(() => {
        if (live.current?.id === p.id) dust.current?.gather([...document.querySelectorAll('[data-piece]')].map((e) => e.getBoundingClientRect()))
      })
      const refs = mine.filter((m) => m.role !== 'logo').map((m) => m.url)
      const photos = mine.filter((m) => m.opaque && m.role === 'photo').map((m) => m.url).slice(0, 4)
      if (photos.length) void liftFrom(p.id, r.plan, photos)
      const cut = Promise.all([runWave(p.id, r.plan, 'cutouts', refs), runWave(p.id, r.plan, 'more', refs)])
      const rest = Promise.all([runWave(p.id, r.plan, 'graphics', []), runWave(p.id, r.plan, 'marks', []), runWave(p.id, r.plan, 'scenes', refs)])
      working('plan', false)
      // Pictures alone are a collection. With nothing to promote yet, canvases wait to be asked for.
      const keys = r.plan.formats.map((f) => f.key).slice(0, typed || about ? Math.max(FIRST_BAKES, wanted.length) : wanted.length)
      // The first canvas starts as soon as there's enough to bake with; the rest get the whole cloud.
      await cut
      if ((live.current?.pieces.length ?? 0) > 5 && keys[0]) bakeBoard(p.id, { format: keys[0] })
      await rest
      if (!live.current?.pieces.length) throw new Error('The ingredients didn’t come out this time. Try again.')
      void slideUp(p.id)
      keys.slice(1).forEach((format) => bakeBoard(p.id, { format }))
    } catch (e) {
      say(errText(e))
      if (!live.current?.plan && live.current?.id === p.id) {
        deleteMix(p.id)
        show(null)
        setText(typed)
        setSite(address)
        setAttached(yours)
      } else void slideUp(p.id)
    } finally {
      working('plan', false)
      working('site', false)
    }
  }, [attached, bakeBoard, brand, chooseBrand, liftFrom, runWave, say, slideUp, show, site, text, update, used, wanted])

  // -------------------------------------------------------------------------
  // Adding to a mix that already has a look
  // -------------------------------------------------------------------------

  /** Take what's good out of pictures, and let the mix pick up a little of them. */
  const gather = async (id: string, pics: Attach[]) => {
    // The pictures go in first. Close the tab and they're still there, to be finished later.
    const mine: Piece[] = pics.map((a) => ({ id: shortId(), name: 'Your picture', role: 'photo', url: a.url, w: a.w, h: a.h, opaque: true, source: true, todo: Date.now() }))
    addTo(id, mine, 0)
    await finish(id, mine)
  }
  const finish = async (id: string, mine: Piece[]) => {
    const p = live.current
    if (!p?.plan || p.id !== id || !mine.length) return
    const r = await liftFrom(id, p.plan, mine.map((a) => a.url), true)
    if (!r) return
    update(id, (x) => ({
      ...x,
      pieces: x.pieces.map((q) => {
        const i = mine.findIndex((m) => m.id === q.id)
        if (i < 0) return q
        const s = r.pictures[i]
        const { todo: _done, ...rest } = q
        void _done
        return { ...rest, name: s.name, role: s.role === 'logo' ? 'logo' : 'photo', source: s.role === 'photo' || s.role === 'logo' ? undefined : true }
      }),
    }))
    update(id, (x) => {
      if (!x.plan) return x
      const { style, palette } = x.plan
      const fresh = r.colors.filter((c) => !palette.some((o) => o.hex.toLowerCase() === c.hex.toLowerCase())).slice(0, Math.max(0, 8 - palette.length))
      return {
        ...x,
        plan: {
          ...x.plan,
          style: r.style && style.length < 2400 ? `${style} ${r.style}` : style,
          // The lightest color stays last: canvases count on it.
          palette: [...palette.slice(0, -1), ...fresh, ...palette.slice(-1)],
        },
      }
    })
  }

  // Pictures another tab or device started on and never finished.
  const unfinished = plan && waves.size === 0 ? mix!.pieces.filter((p) => p.todo && Date.now() - p.todo > 240_000 && !p.tossed) : []
  const resuming = useRef<string | null>(null)
  const finishRef = useRef(finish)
  useEffect(() => {
    finishRef.current = finish
  })
  const firstUnfinished = unfinished[0]?.id
  useEffect(() => {
    if (!firstUnfinished || resuming.current === firstUnfinished || status !== 'authenticated') return
    resuming.current = firstUnfinished
    const p = live.current!
    void finishRef.current(p.id, p.pieces.filter((x) => x.todo && Date.now() - x.todo > 240_000 && !x.tossed).slice(0, 4))
  }, [firstUnfinished, status])

  const visit = async (address: string) => {
    const id = mix!.id
    working('site', true)
    try {
      const r = await call<{ site: Site; images: Omit<Attach, 'id'>[] }>({ op: 'site', url: address })
      const s = r.site
      update(id, (x) => ({
        ...x,
        prompt: `${x.prompt}\n\nFrom ${s.web}, as facts only: ${[s.name, s.about, s.text.slice(0, 1200)].filter(Boolean).join('\n')}`.slice(0, 3900),
        facts: { name: x.facts.name || s.name, phone: x.facts.phone || s.phone, web: x.facts.web || s.web },
      }))
      working('lift', true)
      working('site', false)
      const got = r.images.map((i) => ({ ...i, id: shortId() }))
      const logo = live.current?.pieces.some((x) => x.role === 'logo' && !x.tossed) ? [] : got.filter((i) => i.logo)
      addTo(id, asPieces(logo, []), r.cents)
      await gather(id, got.filter((i) => !i.logo).slice(0, 4))
    } catch (e) {
      say(errText(e))
    } finally {
      working('site', false)
      working('lift', false)
    }
  }

  const addSnaps = (how: 'mix' | 'new' | 'asis') => {
    const pics = snaps
    setSnaps([])
    if (how === 'asis') addTo(mix!.id, asPieces(pics, []), 0)
    else if (how === 'mix') void gather(mix!.id, pics)
    else {
      show(null)
      setAttached(pics)
      pics.forEach((a) => void find(a))
    }
  }

  /** From the first screen: these pictures belong with something already started. */
  const addToOther = async (o: MixProject) => {
    const pics = attached
    const p = (await listMixes()).find((x) => x.id === o.id)
    if (!p) return
    setAttached([])
    show(p)
    used(pics)
    void gather(p.id, pics)
  }

  // -------------------------------------------------------------------------
  // The one input
  // -------------------------------------------------------------------------

  const board = pick && mix ? mix.boards.find((b) => b.id === pick.board) : undefined
  const boardFormat = board && formatOf(board.format)
  const chosen = board && pick?.el ? board.sides.flatMap((s) => s.els).find((e) => e.id === pick.el) : undefined
  const pickedPiece = piece ? mix?.pieces.find((p) => p.id === piece) : undefined

  const changeEl = useCallback(
    (boardId: string, el: El, remember = true) => {
      const p = live.current
      if (!p) return
      if (remember) setUndo((u) => [...u.slice(-19), p.boards])
      setBoard(p.id, boardId, (b) => ({ ...b, sides: b.sides.map((s) => (s.els.some((x) => x.id === el.id) ? { ...s, els: s.els.map((x) => (x.id === el.id ? el : x)) } : s)) }))
    },
    [setBoard],
  )
  const dropEl = (boardId: string, id: string) => {
    if (!mix) return
    setUndo((u) => [...u.slice(-19), mix.boards])
    setBoard(mix.id, boardId, (b) => ({ ...b, sides: b.sides.map((s) => ({ ...s, els: s.els.filter((x) => x.id !== id) })) }))
    setPick({ board: boardId, el: null })
  }

  /** The chosen thing's canvas with it one step further back or forward, when there's a step to take. */
  const stepped = (by: -1 | 1): Board | null => {
    if (!board || !boardFormat || !plan || !mix || !chosen) return null
    const side = board.sides.findIndex((s) => s.els.some((x) => x.id === chosen.id))
    const els = side < 0 ? null : restack(board.sides[side].els, chosen.id, by, boardFormat.trim, mix.pieces, (x) => boxOf(x, plan, mix.facts))
    return els && { ...board, sides: board.sides.map((s, i) => (i === side ? { ...s, els } : s)) }
  }
  const [behind, inFront] = [stepped(-1), stepped(1)]
  const restackTo = (next: Board | null) => {
    if (!mix || !next) return
    setUndo((u) => [...u.slice(-19), mix.boards])
    setBoard(mix.id, next.id, () => next)
  }

  /** Another ingredient that can do the same job: same role, nearest shape. */
  const standIn = (el: PieceEl, from: Piece[], after?: string): Piece | undefined => {
    const now = mix?.pieces.find((p) => p.id === el.piece)
    const kin = from.filter((p) => !p.tossed && !p.source && p.id !== el.piece && (now ? p.role === now.role : true) && !!p.opaque === !!now?.opaque)
    const pool = (kin.length ? kin : from.filter((p) => !p.tossed && !p.source && p.id !== el.piece && !p.opaque)).sort((a, b) => Math.abs(Math.log(a.w / a.h / (el.w / el.h))) - Math.abs(Math.log(b.w / b.h / (el.w / el.h))))
    if (!after) return pool[0]
    return pool[(pool.findIndex((p) => p.id === after) + 1) % pool.length]
  }
  const swapTo = (el: PieceEl, p: Piece): PieceEl => {
    if (el.cover) return { ...el, piece: p.id }
    // Same center, same amount of canvas, the new piece's own proportions.
    const area = el.w * el.h
    const w = Math.sqrt((area * p.w) / p.h)
    const h = area / w
    return { ...el, piece: p.id, x: el.x + (el.w - w) / 2, y: el.y + (el.h - h) / 2, w, h }
  }

  const swaps = useRef<{ el: string; seen: string[] }>({ el: '', seen: [] })
  const swap = () => {
    if (!mix || !board || chosen?.t !== 'piece') return
    if (swaps.current.el !== chosen.id) swaps.current = { el: chosen.id, seen: [chosen.piece] }
    const { seen } = swaps.current
    const next = standIn(chosen, mix.pieces.filter((p) => !seen.includes(p.id))) ?? mix.pieces.find((p) => p.id === seen[0])
    if (!next) return
    swaps.current.seen = seen.includes(next.id) ? [next.id] : [...seen, next.id]
    changeEl(board.id, swapTo(chosen, next))
  }

  const toss = (id: string) => {
    if (!mix) return
    setUndo((u) => [...u.slice(-19), mix.boards])
    const rest = mix.pieces.filter((p) => p.id !== id)
    update(mix.id, (p) => ({
      ...p,
      pieces: p.pieces.map((x) => (x.id === id ? { ...x, tossed: true } : x)),
      boards: p.boards.map((b) => ({
        ...b,
        sides: b.sides.map((s) => ({
          ...s,
          els: s.els.map((e) => {
            if (e.t !== 'piece' || e.piece !== id) return e
            const other = standIn(e, rest)
            return other ? swapTo(e, other) : e
          }),
        })),
      })),
    }))
    setPiece(null)
  }

  /** Putting a snapshot on a canvas by hand makes it an ingredient like any other. */
  const unsource = (p: Piece) => {
    if (p.source && mix) update(mix.id, (x) => ({ ...x, pieces: x.pieces.map((q) => (q.id === p.id ? { ...q, source: undefined } : q)) }))
  }

  const place = (p: Piece, to?: { board: string; side: number; x: number; y: number }) => {
    const b = to ? mix?.boards.find((x) => x.id === to.board) : board
    const f = b && formatOf(b.format)
    if (!mix || !b || !f) return
    setUndo((u) => [...u.slice(-19), mix.boards])
    unsource(p)
    const { trim } = f
    const side = to?.side ?? Math.max(0, b.sides.findIndex((s) => s.els.some((e) => e.id === pick?.el)))
    const k = placedAt(p, trim)
    const [cx, cy] = to ? [trim.x + to.x * trim.w, trim.y + to.y * trim.h] : [trim.x + trim.w / 2, trim.y + trim.h / 2]
    const el: PieceEl = { id: shortId(), t: 'piece', piece: p.id, w: p.w * k, h: p.h * k, x: cx - (p.w * k) / 2, y: cy - (p.h * k) / 2 }
    setBoard(mix.id, b.id, (x) => ({ ...x, sides: x.sides.map((s, i) => (i === side ? { ...s, els: [...s.els, el] } : s)) }))
    setPick({ board: b.id, el: el.id })
    setPiece(null)
  }

  const askFor = async (request: string, like?: Piece) => {
    if (!mix?.plan) return
    working('add', true)
    setPiece(null)
    try {
      const r = await call<{ pieces: Piece[] }>({ op: 'add', plan: mix.plan, request, like: like?.url })
      addTo(mix.id, r.pieces, r.cents)
    } catch (e) {
      say(errText(e))
    } finally {
      working('add', false)
    }
  }

  /** Kept in the account until it's used, so a picture taken now can be designed with later, anywhere. */
  const find = async (a: Attach) => {
    const r = await api<{ id: string }>('/api/mix/finds', { method: 'POST', json: { url: a.url, w: a.w, h: a.h } }).catch(() => null)
    if (!r) return
    const kept = { ...a, id: r.id }
    setFinds((l) => [kept, ...l])
    setAttached((l) => l.map((x) => (x.id === a.id ? kept : x)))
  }

  const files = async (list: FileList | File[] | null) => {
    const pics = [...(list ?? [])].filter((f) => f.type.startsWith('image/')).slice(0, 6)
    if (!pics.length) return
    setUploading(true)
    for (const f of pics) {
      try {
        const alpha = /png|svg|webp/.test(f.type)
        const up = await uploadImage(f, alpha ? 'logo' : 'asset')
        const one = { id: shortId(), url: up.url, w: up.width, h: up.height, alpha }
        if (live.current && !alpha) setSnaps((s) => [...s, one].slice(-4))
        else if (live.current) {
          const name = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 40)
          addTo(live.current.id, [{ id: one.id, name: name || 'Your picture', role: 'object', url: up.url, w: up.width, h: up.height }], 0)
        } else {
          setAttached((a) => [...a, one].slice(-6))
          if (!alpha) void find(one)
        }
      } catch (e) {
        say(errText(e))
      }
    }
    setUploading(false)
  }

  const addLogo = async (f: File) => {
    const id = mix!.id
    working('logo', true)
    try {
      const up = await uploadImage(f, 'logo')
      const r = await call<{ image: Attach }>({ op: 'logo', url: up.url })
      const logo: Piece = { ...asPieces([{ ...r.image, id: '' }], [])[0], name: 'Your logo' }
      update(id, (p) => {
        const old = p.pieces.filter((x) => x.role === 'logo').map((x) => x.id)
        return {
          ...p,
          cents: p.cents + r.cents,
          pieces: [...p.pieces.map((x) => (x.role === 'logo' ? { ...x, tossed: true } : x)), logo],
          boards: p.boards.map((b) => ({ ...b, sides: b.sides.map((s) => ({ ...s, els: s.els.map((e) => (e.t === 'piece' && old.includes(e.piece) ? { ...e, piece: logo.id } : e)) })) })),
        }
      })
      if (mix!.brand) {
        const kit = brands.find((b) => b.id === mix!.brand)
        if (kit) {
          const next = { ...kit, data: { ...kit.data, logo: { id: logo.id, url: logo.url, width: logo.w, height: logo.h } } }
          await api(`/api/print/brands/${kit.id}`, { method: 'PATCH', json: { data: next.data } })
          setBrands((l) => l.map((b) => (b.id === kit.id ? next : b)))
          setBrand((b) => (b?.id === kit.id ? next : b))
        }
      }
    } catch (e) {
      say(errText(e))
    } finally {
      working('logo', false)
    }
  }

  /** A shop without a website is remembered from what they typed here. */
  const remember = async () => {
    const p = live.current
    if (!p?.plan) return
    const logo = p.pieces.find((x) => x.role === 'logo' && !x.tossed)
    const data: Partial<BrandKit> = {
      website: p.facts.web || undefined,
      logo: logo ? { id: logo.id, url: logo.url, width: logo.w, height: logo.h } : null,
      colors: p.plan.palette.map((c) => ({ hex: c.hex, name: c.name })),
      details: { business: p.facts.name, phone: p.facts.phone || undefined, website: p.facts.web || undefined },
      fonts: [p.plan.fonts.display, p.plan.fonts.text],
    }
    try {
      const { brand: b } = await api<{ brand: PrintBrand }>('/api/print/brands', { method: 'POST', json: { name: p.facts.name, data } })
      chooseBrand(b)
      update(p.id, (x) => ({ ...x, brand: b.id }))
      say(`${b.name} is ready for your next mix.`)
    } catch (e) {
      say(errText(e))
    }
  }

  const submit = () => {
    const t = text.trim()
    if (!mix) return void begin()
    if (!t) return
    setText('')
    if (board && !chosen) return void bakeBoard(mix.id, { format: board.format, board: board.id, note: t })
    if (!board) void (ADDRESS.test(t) ? visit(t) : askFor(t))
  }

  // -------------------------------------------------------------------------
  // Files out
  // -------------------------------------------------------------------------

  const [exporting, setExporting] = useState(false)
  const filesFor = async (b: Board): Promise<{ name: string; blob: Blob }[]> => {
    const f = formatOf(b.format)!
    const base = `${(mix?.plan?.title ?? 'mix').replace(/[^\w ]+/g, '').trim()} - ${f.name}`
    if (!f.spec) return [{ name: `${base}.png`, blob: (await sideImage(mix!, b, 0, 'image/png')).blob }]
    const pages = []
    for (let i = 0; i < b.sides.length; i++) {
      const s = await sideImage(mix!, b, i, 'image/jpeg')
      pages.push({ jpeg: new Uint8Array(await s.blob.arrayBuffer()), width: s.w, height: s.h })
    }
    return [{ name: `${base}.pdf`, blob: new Blob([buildPrintPdf(f.spec, pages, { title: base }) as BlobPart], { type: 'application/pdf' }) }]
  }
  const exportAs = async (fn: () => Promise<void>) => {
    setMenu(null)
    setExporting(true)
    try {
      await fn()
    } catch (e) {
      say(errText(e))
    } finally {
      setExporting(false)
    }
  }
  const downloadBoard = (b: Board, svg: boolean) =>
    exportAs(async () => {
      if (!svg) for (const f of await filesFor(b)) save(f.name, f.blob)
      else for (let i = 0; i < b.sides.length; i++) save(`${formatOf(b.format)!.name}${b.sides.length > 1 ? ` ${b.sides[i].label}` : ''}.svg`, await sideVector(mix!, b, i))
    })
  const downloadAll = () =>
    exportAs(async () => {
      const out: { name: string; data: Uint8Array }[] = []
      for (const b of mix!.boards.filter((x) => x.sides.length)) {
        for (const f of await filesFor(b)) {
          let name = f.name
          for (let n = 2; out.some((o) => o.name === name); n++) name = f.name.replace(/(\.\w+)$/, ` ${n}$1`)
          out.push({ name, data: new Uint8Array(await f.blob.arrayBuffer()) })
        }
      }
      save(`${mix!.plan!.title}.zip`, new Blob([zip(out) as BlobPart], { type: 'application/zip' }))
    })

  // -------------------------------------------------------------------------
  // The row: every canvas side by side at one height, moved left and right. Pinching goes in close.
  // -------------------------------------------------------------------------

  const table = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const view = useRef({ x: 0, y: 0, k: 1 })
  /** The ingredients and the row together, which doesn't change when they trade room. */
  const [space, setSpace] = useState({ w: 1000, h: 800, cloud: 246 })
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sharp = useRef(0)
  const zoomNow = useCallback(() => view.current.k, [])

  const paint = useCallback(() => {
    const w = world.current
    if (!w) return
    const { x, y, k } = view.current
    // A layer of its own, so sliding it around costs no drawing at all.
    w.style.willChange = 'transform'
    w.style.transform = `translate(${x}px, ${y}px) scale(${k})`
    if (settle.current) clearTimeout(settle.current)
    settle.current = setTimeout(() => {
      // Only a new size needs drawing again: let go of the layer for a frame and it comes back sharp.
      if (view.current.k === sharp.current) return
      sharp.current = view.current.k
      w.style.willChange = ''
      requestAnimationFrame(() => requestAnimationFrame(() => (w.style.willChange = 'transform')))
      // Labels keep their size on screen however far out the table is.
      w.style.setProperty('--iz', String(1 / view.current.k))
    }, 160)
  }, [])

  const phone = space.w < 640
  const layout = useMemo(() => {
    const pad = phone ? 20 : 48
    const gap = phone ? 28 : 52
    const high = Math.max(140, space.h - (away ? 46 : space.cloud) - OVER - LABEL - UNDER)
    const wide = phone ? space.w - pad * 2 - 14 : space.w * 0.72
    const at = new Map<string, { x: number; y: number; w: number; h: number; all: number }>()
    const ghosts: { key: string; why: string; x: number; y: number; w: number; h: number }[] = []
    /** The middle of everything there is to stop at: each side of each canvas. */
    const stops: number[] = []
    let x = 0
    const put = (key: string, size: number, sides: number) => {
      const { trim } = formatOf(key)!
      const k = Math.min(high / trim.h, wide / trim.w) * size
      const [w, h] = [trim.w * k, trim.h * k]
      const spot = { x, y: (high - h) / 2, w, h, all: w * sides + 16 * (sides - 1) }
      for (let i = 0; i < sides; i++) stops.push(x + i * (w + 16) + w / 2)
      x += spot.all + gap
      return spot
    }
    for (const b of mix?.boards ?? []) {
      const f = formatOf(b.format)
      if (f) at.set(b.id, put(b.format, 1, f.sides.length))
    }
    const have = new Set((mix?.boards ?? []).map((b) => b.format))
    for (const s of mix?.plan?.formats ?? []) if (!have.has(s.key) && formatOf(s.key)) ghosts.push({ ...s, ...put(s.key, 0.7, 1) })
    return { at, ghosts, stops, pad, w: Math.max(x - gap, 1), h: high + LABEL, floor: space.h - (away ? 46 : space.cloud) - UNDER }
  }, [mix?.boards, mix?.plan, phone, space, away])
  const laid = useRef(layout)

  /** Keeps the row in view: centered while it fits, otherwise no further than its ends. */
  const within = useCallback((v: { x: number; y: number; k: number }) => {
    const l = laid.current
    const axis = (at: number, size: number, from: number, to: number) => (size <= to - from + 1 ? from + (to - from - size) / 2 : Math.max(to - size, Math.min(from, at)))
    const w = table.current?.clientWidth ?? 1000
    return { k: v.k, x: axis(v.x, l.w * v.k, l.pad, w - l.pad), y: axis(v.y, l.h * v.k, OVER, l.floor) }
  }, [])

  const gliding = useRef(0)
  const glide = useCallback(
    (to: { x: number; y: number; k: number }) => {
      cancelAnimationFrame(gliding.current)
      const from = view.current
      const t0 = performance.now()
      const span = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 620
      const tick = (t: number) => {
        const p = Math.max(0, Math.min(1, (t - t0) / span))
        const e = 1 - (1 - p) ** 3
        view.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e }
        paint()
        if (p < 1) gliding.current = requestAnimationFrame(tick)
      }
      gliding.current = requestAnimationFrame(tick)
    },
    [paint],
  )

  /** Brings a canvas to the middle, at its resting size. */
  const bring = useCallback(
    (id: string) => {
      const at = laid.current.at.get(id)
      const w = table.current?.clientWidth
      if (!at || !w) return
      const span = at.all > w - 24 ? at.w : at.all
      glide(within({ k: 1, x: w / 2 - at.x - span / 2, y: 0 }))
    },
    [glide, within],
  )

  /** The ingredients float up out of the way and the table takes the whole screen, or they come back down. */
  const putAway = (on: boolean) => {
    const t = table.current
    const top = sky.current?.parentElement
    if (!t || !top || !mix) return
    const spots = (shift: number) =>
      [...top.querySelectorAll<HTMLElement>('[data-piece]')].flatMap((el) => {
        const url = mix.pieces.find((p) => p.id === el.dataset.piece)?.url
        const r = el.getBoundingClientRect()
        return url && r.right > -60 && r.left < window.innerWidth + 60 ? [{ url, rect: { left: r.left, top: r.top + shift, width: r.width, height: r.height } }] : []
      })
    setMenu(null)
    setPiece(null)
    if (on) {
      const r = top.getBoundingClientRect()
      dust.current?.lift(spots(0), () => ({ left: r.left, top: r.top, width: window.innerWidth, height: 46 }))
    } else dust.current?.lower(spots(0))
    setAway(on)
    // The canvas in hand stays in hand, or whichever one was being looked at.
    const mid = (t.clientWidth / 2 - view.current.x) / view.current.k
    const far = (b: Board) => {
      const at = layout.at.get(b.id)
      return at ? Math.abs(at.x + at.all / 2 - mid) : Infinity
    }
    const focus = board ?? [...mix.boards].sort((a, b) => far(a) - far(b))[0]
    const at = focus && layout.at.get(focus.id)
    if (at) carry.current = { id: focus.id, w: at.w * view.current.k, x: at.x * view.current.k + view.current.x, y: at.y * view.current.k + view.current.y }
  }

  /** Where a canvas was on screen before the row was laid out again, so it grows from there. */
  const carry = useRef<{ id: string; w: number; x: number; y: number } | null>(null)
  /** A piece was just asked for: go to it when it's there. */
  const coming = useRef<string | null>(null)
  useLayoutEffect(() => {
    laid.current = layout
    const was = carry.current
    const at = was && layout.at.get(was.id)
    carry.current = null
    if (was && at) {
      const k = was.w / at.w
      view.current = { k, x: was.x - at.x * k, y: was.y - at.y * k }
      paint()
      return bring(was.id)
    }
    cancelAnimationFrame(gliding.current)
    view.current = within(view.current)
    paint()
    if (coming.current && layout.at.has(coming.current)) {
      bring(coming.current)
      coming.current = null
    }
  }, [layout, paint, within, bring])
  const another = (key: string, unlike?: Board) => {
    if (!mix) return
    coming.current = shortId()
    setMenu(null)
    setPick(null)
    void bakeBoard(mix.id, { format: key, board: coming.current, unlike })
  }

  useEffect(() => {
    const t = table.current
    if (!t) return
    const read = () => {
      const top = t.previousElementSibling as HTMLElement | null
      // Matches --cloud in mix.css, which can't be read while it's still moving.
      const vh = window.innerHeight
      const cloud = 36 + (window.innerWidth <= 640 ? Math.max(vh * 0.27, 170) : Math.max(190, Math.min(vh * 0.33, 380)))
      const next = { w: t.clientWidth, h: t.clientHeight + (top?.offsetHeight ?? 0), cloud }
      setSpace((s) => (s.w === next.w && Math.abs(s.h - next.h) < 3 && Math.abs(s.cloud - cloud) < 1 ? s : next))
    }
    const ro = new ResizeObserver(read)
    ro.observe(t)
    return () => ro.disconnect()
  }, [mix?.id])
  const mixId = mix?.id
  useEffect(() => {
    view.current = within({ x: Infinity, y: 0, k: 1 })
    paint()
  }, [mixId, within, paint])

  useEffect(() => {
    const t = table.current
    if (!t) return
    const set = (v: { x: number; y: number; k: number }) => {
      view.current = within(v)
      paint()
    }
    const at = (cx: number, cy: number, k: number) => {
      const r = t.getBoundingClientRect()
      const v = view.current
      const out = Math.max(0.15, Math.min(0.5, (t.clientWidth - 40) / laid.current.w))
      const nk = Math.min(4, Math.max(out, k))
      const px = cx - r.left
      const py = cy - r.top
      set({ k: nk, x: px - ((px - v.x) * nk) / v.k, y: py - ((py - v.y) * nk) / v.k })
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      cancelAnimationFrame(gliding.current)
      if (e.ctrlKey || e.metaKey) at(e.clientX, e.clientY, view.current.k * Math.exp(-e.deltaY * 0.006))
      else {
        // At rest there's only left and right, so an ordinary wheel moves along it too.
        const v = view.current
        const flat = v.k < 1.02 || e.shiftKey
        const along = flat && Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
        set({ ...v, x: v.x - along, y: v.y - (flat ? 0 : e.deltaY) })
      }
    }
    const touches = new Map<number, { x: number; y: number }>()
    let travel = 0
    let speed = 0
    let last = 0
    const down = (e: PointerEvent) => {
      if (e.button > 1) return
      cancelAnimationFrame(gliding.current)
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touches.size === 1) travel = speed = 0
    }
    const move = (e: PointerEvent) => {
      const was = touches.get(e.pointerId)
      if (!was || document.body.dataset.mixHeld) return
      const dx = e.clientX - was.x
      const dy = e.clientY - was.y
      if (touches.size === 1) {
        travel += Math.hypot(dx, dy)
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (travel < 6) return
        t.classList.add('is-panning')
        speed = speed * 0.6 + (dx / Math.max(8, e.timeStamp - last)) * 0.4
        last = e.timeStamp
        set({ ...view.current, x: view.current.x + dx, y: view.current.y + dy })
      } else {
        const other = [...touches].find(([id]) => id !== e.pointerId)?.[1]
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
        travel = 99
        if (!other) return
        const d0 = Math.hypot(was.x - other.x, was.y - other.y)
        const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y)
        view.current = { ...view.current, x: view.current.x + dx / 2, y: view.current.y + dy / 2 }
        at((e.clientX + other.x) / 2, (e.clientY + other.y) / 2, (view.current.k * d1) / Math.max(1, d0))
      }
    }
    const up = (e: PointerEvent) => {
      if (!touches.delete(e.pointerId) || touches.size) return
      t.classList.remove('is-panning')
      const v = view.current
      if (travel < 6 || document.body.dataset.mixHeld) return
      // Close to its resting size it goes back to it, so the row is never left a little off.
      if (v.k !== 1 && v.k > 0.85 && v.k < 1.12) {
        const c = t.clientWidth / 2
        return glide(within({ k: 1, x: c - (c - v.x) / v.k, y: 0 }))
      }
      const thrown = e.timeStamp - last < 80 ? Math.max(-3, Math.min(3, speed)) * 260 : 0
      if (v.k !== 1 || e.pointerType !== 'touch') return void (Math.abs(thrown) > 12 && glide(within({ ...v, x: v.x + thrown })))
      // A swipe always lands with a canvas in the middle, and moves at least one along.
      const c = t.clientWidth / 2
      const { stops } = laid.current
      const near = (x: number) => stops.reduce((a, b) => (Math.abs(b - (c - x)) < Math.abs(a - (c - x)) ? b : a), stops[0] ?? 0)
      let to = near(v.x + thrown)
      if (Math.abs(speed) > 0.25 && to === near(v.x)) {
        const i = stops.indexOf(to)
        const ahead = speed < 0 ? c - v.x > to : c - v.x < to
        if (ahead) to = stops[i + (speed < 0 ? 1 : -1)] ?? to
      }
      glide(within({ ...v, x: c - to }))
    }
    // A drag that ends over a canvas isn't a tap on it.
    const click = (e: MouseEvent) => {
      if (travel >= 6) {
        e.stopPropagation()
        e.preventDefault()
        travel = 0
      }
    }
    t.addEventListener('wheel', wheel, { passive: false })
    t.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    t.addEventListener('click', click, true)
    return () => {
      t.removeEventListener('wheel', wheel)
      t.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      t.removeEventListener('click', click, true)
    }
  }, [paint, mixId, within, glide])

  const onSelect = useCallback((b: string, el: string | null) => {
    // One that was only peeking in comes all the way.
    const r = document.querySelector(`[data-board="${b}"]`)?.getBoundingClientRect()
    if (!el && r && view.current.k === 1 && (r.left < -4 || r.right > window.innerWidth + 4)) bring(b)
    setPick({ board: b, el })
    setPiece(null)
    setMenu(null)
  }, [bring])
  const onChange = useCallback((b: string, _side: number, el: El, more?: boolean) => changeEl(b, el, !more), [changeEl])
  const dropNow = useRef(dropEl)
  useEffect(() => {
    dropNow.current = dropEl
  })
  const onDropEl = useCallback((b: string, id: string) => dropNow.current(b, id), [])

  // Typing on a canvas. A phone's keyboard covers half the screen, so the words move up above it.
  const typeNow = useRef<(() => void) | null>(null)
  const [typing, setTyping] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    const t = table.current
    if (!typing || !vv || !t) return
    const before = view.current
    let raised: number | null = null
    const raise = () => {
      const r = typing.closest('[data-board]')?.querySelector('.mix-sel')?.getBoundingClientRect()
      if (!r) return
      const bar = t.querySelector('[data-bar]')?.getBoundingClientRect().top ?? Infinity
      const floor = Math.min(vv.offsetTop + vv.height, bar) - 16
      const by = Math.max(t.getBoundingClientRect().top + 12 - r.top, Math.min(0, floor - r.bottom))
      if (Math.abs(by) < 2) return
      raised = view.current.y + by
      glide({ ...view.current, y: raised })
    }
    vv.addEventListener('resize', raise)
    return () => {
      vv.removeEventListener('resize', raise)
      if (raised != null && Math.abs(view.current.y - raised) < 1) glide(before)
    }
  }, [typing, glide])

  // Touching anything else lets go of a picked ingredient.
  useEffect(() => {
    if (!piece) return
    const off = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('[data-piece], [data-piecebar]')) setPiece(null)
    }
    window.addEventListener('pointerdown', off)
    return () => window.removeEventListener('pointerdown', off)
  }, [piece])

  // Specks at the ready, once the pictures themselves have had their turn.
  const sampled = mix?.pieces.length ?? 0
  useEffect(() => {
    if (!sampled || away) return
    const t = setTimeout(() => dust.current?.ready(live.current?.pieces.filter((p) => !p.tossed).map((p) => p.url) ?? []), 2500)
    return () => clearTimeout(t)
  }, [sampled, away])

  /** Pulled out of the cloud and let go over a canvas: it lands right there, about the size it looked. */
  const drop = useRef(place)
  useEffect(() => {
    drop.current = place
  })
  const onGrab = useCallback(
    (p: Piece, from: HTMLElement, e: PointerEvent) => {
      const t = table.current
      if (!t) return
      setPiece(null)
      setMenu(null)
      document.body.dataset.mixHeld = '1'
      const img = from.querySelector('img')!
      const r = from.getBoundingClientRect()
      const copy = img.cloneNode() as HTMLImageElement
      copy.removeAttribute('class')
      copy.className = 'mix-carried'
      copy.style.cssText = ''
      copy.style.width = `${r.width}px`
      copy.style.height = `${r.height}px`
      document.querySelector('.mix')!.append(copy)
      from.classList.add('is-out')
      // The sharp one, the size a canvas draws it.
      const big = new Image()
      big.src = sized(p.url, 900)
      const ready = big.decode().catch(() => {})
      let [x, y, scale] = [e.clientX, e.clientY, 1.15]
      let over: HTMLElement | null = null
      let frame = 0
      const tick = () => {
        // Held near an edge, the row comes along.
        const box = t.getBoundingClientRect()
        const push = y < box.top ? 0 : x < 44 ? 44 - x : x > window.innerWidth - 44 ? window.innerWidth - 44 - x : 0
        if (push) {
          view.current = within({ ...view.current, x: view.current.x + push * 0.16 })
          paint()
        }
        const now = (document.elementFromPoint(x, y)?.closest('.mix-board:not(.is-empty)') as HTMLElement | null) ?? null
        if (now !== over) {
          over?.classList.remove('is-over')
          now?.classList.add('is-over')
          over = now
          const b = now && live.current?.boards.find((v) => v.id === now.dataset.board)
          const f = b && formatOf(b.format)
          scale = now && f ? (p.w * placedAt(p, f.trim) * now.getBoundingClientRect().width) / f.trim.w / r.width : 1.15
        }
        copy.style.transform = `translate(${x - r.width / 2}px, ${y - r.height / 2}px) scale(${scale})`
        frame = requestAnimationFrame(tick)
      }
      tick()
      const move = (m: PointerEvent) => {
        if (m.pointerId === e.pointerId) [x, y] = [m.clientX, m.clientY]
      }
      const end = (u: PointerEvent) => {
        if (u.pointerId !== e.pointerId) return
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', end)
        window.removeEventListener('pointercancel', end)
        cancelAnimationFrame(frame)
        delete document.body.dataset.mixHeld
        over?.classList.remove('is-over')
        from.classList.remove('is-out')
        if (over && u.type === 'pointerup') {
          const o = over.getBoundingClientRect()
          // Stays put until the real one has something to show.
          void Promise.race([ready, new Promise((r) => setTimeout(r, 2500))]).then(() => setTimeout(() => copy.remove(), 60))
          return drop.current(p, { board: over.dataset.board!, side: Number(over.dataset.side), x: (x - o.left) / o.width, y: (y - o.top) / o.height })
        }
        // Nowhere to land: back to where it came from.
        const home = from.getBoundingClientRect()
        copy.classList.add('is-home')
        copy.style.transform = `translate(${home.left}px, ${home.top}px)`
        setTimeout(() => copy.remove(), 260)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', end)
      window.addEventListener('pointercancel', end)
    },
    [paint, within],
  )

  const onPick = useCallback((id: string | null) => {
    setPiece(id)
    setMenu(null)
  }, [])
  const onArrive = useCallback((p: Piece, el: HTMLElement, delay: number) => {
    const r = sky.current?.getBoundingClientRect()
    if (!r || !dust.current) return
    const s = strip.current
    if (s) return dust.current.lift([{ url: p.url, rect: { left: r.width * 0.4, top: r.top + 160, width: r.width * 0.2, height: 80 } }], () => s.getBoundingClientRect())
    const to = el.getBoundingClientRect()
    landed.current = Math.max(landed.current, performance.now() + delay + 1250)
    // Specks come out of the clump waiting nearby, or else the middle of the sky.
    dust.current.send(p.url, dust.current.take(to, delay) ?? { left: r.left + r.width * (0.25 + Math.random() * 0.4), top: r.top + r.height * 0.3, width: r.width * 0.1, height: r.height * 0.4 }, to, delay)
  }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)
      if (e.key === 'Escape') {
        setMenu(null)
        setPiece(null)
        setPick((p) => (p?.el ? { ...p, el: null } : null))
      } else if (!typing && (e.key === 'Delete' || e.key === 'Backspace') && pick?.el) dropEl(pick.board, pick.el)
      else if (!typing && (e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault()
        goBack()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const goBack = () => {
    const last = undo[undo.length - 1]
    if (!last || !mix) return
    setUndo((u) => u.slice(0, -1))
    update(mix.id, (p) => ({ ...p, boards: last, pieces: p.pieces.map((x) => (x.tossed && last.some((b) => b.sides.some((s) => s.els.some((e) => e.t === 'piece' && e.piece === x.id))) ? { ...x, tossed: false } : x)) }))
  }

  // -------------------------------------------------------------------------

  const pop = plan ? loudest(plan) : null
  const fontsOk = !!plan && fontsFor === plan.fonts.display + plan.fonts.text
  const inCloud = mix?.pieces.filter((p) => !p.tossed).length ?? 0
  const blank = mix && plan && (['name', 'phone', 'web'] as (keyof Facts)[]).some((k) => !mix.facts[k].trim())
  const theme = pop ? ({ '--pop': pop, '--pop-ink': inkOn(pop) } as React.CSSProperties) : undefined

  const firstBakes = text.trim() || site.trim() || brand || !attached.length ? Math.max(FIRST_BAKES, wanted.length) : wanted.length
  const signedOut = status === 'unauthenticated'

  const pictures = (e: React.ChangeEvent<HTMLInputElement>) => {
    void files(e.target.files ? [...e.target.files] : null)
    e.target.value = ''
  }
  const tray = [...attached.filter((a) => !finds.some((f) => f.id === a.id)), ...finds]
  const pictureButtons = (
    <>
      <label className="mix-btn mix-camera cursor-pointer" style={{ padding: '0 8px' }}>
        <Camera size={17} aria-hidden style={{ color: 'var(--soft)' }} /> Take a picture
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={pictures} />
      </label>
      <label className="mix-btn cursor-pointer" style={{ padding: '0 8px' }}>
        <ImagePlus size={17} aria-hidden style={{ color: 'var(--soft)' }} /> {finds.length || attached.length ? 'Add pictures' : 'Add pictures you like'}
        <input type="file" accept="image/*" multiple className="sr-only" onChange={pictures} />
      </label>
    </>
  )
  const fileButton = (
    <>
    <label className="mix-btn is-icon mix-camera cursor-pointer" title="Take a picture of something you like">
      <Camera size={19} aria-hidden />
      <span className="sr-only">Take a picture of something you like</span>
      <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={pictures} />
    </label>
    <label className="mix-btn is-icon cursor-pointer" title="Add your own pictures or logo">
      <ImagePlus size={19} aria-hidden />
      <span className="sr-only">Add your own pictures or logo</span>
      <input type="file" accept="image/*" multiple className="sr-only" onChange={pictures} />
    </label>
    </>
  )

  return (
    <div
      className="contents"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        void files(e.dataTransfer.files)
      }}
      onPaste={(e) => {
        if (e.clipboardData.files.length) void files(e.clipboardData.files)
      }}
    >
      <div className="flex flex-col h-full" style={theme}>
        {/* Top */}
        <header className="relative z-30 flex items-center gap-1 px-3 h-[54px] shrink-0">
          <button type="button" className="mix-btn" onClick={() => setMenu(menu === 'mixes' ? null : 'mixes')} aria-expanded={menu === 'mixes'}>
            <span className="truncate max-w-[46vw]">{plan?.title ?? 'The Mix'}</span>
            <ChevronDown size={15} aria-hidden />
          </button>
          <span className="flex-1" />
          {mix && !stage && mix.cents > 0 && (
            <span className="text-[13px] px-2" style={{ color: 'var(--soft)' }} title="What this mix has cost so far">
              {money(mix.cents)}
            </span>
          )}
          {undo.length > 0 && (
            <button type="button" className="mix-btn is-icon" onClick={goBack} title="Undo" aria-label="Undo">
              <Undo2 size={18} />
            </button>
          )}
          {mix && mix.boards.some((b) => b.sides.length) && (
            <button type="button" className="mix-btn" onClick={downloadAll} disabled={exporting} title="Download pack">
              <Download size={17} aria-hidden />
              {exporting ? 'Packing' : phone ? 'Pack' : 'Download pack'}
            </button>
          )}
          {menu === 'mixes' && (
            <div className="mix-panel absolute left-3 top-[52px] w-[290px] p-1.5 max-h-[60vh] overflow-auto">
              <button type="button" className="mix-btn w-full" onClick={() => show(null)}>
                <Plus size={17} aria-hidden /> New mix
              </button>
              {[...(mix ? [mix] : []), ...others.filter((o) => o.id !== mix?.id)].map((o) => (
                <div key={o.id} className="flex items-center">
                  <button
                    type="button"
                    className="mix-btn flex-1 min-w-0"
                    onClick={async () => {
                      const all = await listMixes()
                      setOthers(all)
                      const p = o.id === mix?.id ? mix : all.find((x) => x.id === o.id)
                      if (p) show(p)
                    }}
                  >
                    <span className="truncate">{o.plan?.title ?? o.prompt}</span>
                  </button>
                  <button
                    type="button"
                    className="mix-btn is-icon"
                    aria-label={`Delete ${o.plan?.title ?? 'this mix'}`}
                    title="Delete"
                    onClick={() => {
                      if (!window.confirm(`Delete “${o.plan?.title ?? o.prompt.slice(0, 40)}”? This can’t be undone.`)) return
                      deleteMix(o.id)
                      setOthers((l) => l.filter((x) => x.id !== o.id))
                      if (o.id === mix?.id) {
                        live.current = null
                        show(null)
                      }
                    }}
                  >
                    <Trash2 size={16} style={{ color: 'var(--soft)' }} />
                  </button>
                </div>
              ))}
              <Link href="/print" className="mix-btn w-full" style={{ color: 'var(--soft)' }}>
                Print studio
              </Link>
            </div>
          )}
        </header>

        {!mix ? (
          /* Start */
          <main className="flex-1 min-h-0 overflow-auto grid place-items-center px-5 pb-[12vh]">
            <div className="w-full max-w-[620px]">
              <h1 className="text-[clamp(28px,5.4vw,44px)] leading-[1.06] font-semibold tracking-[-0.025em] text-balance">Say what you’re promoting. Get everything to promote it with.</h1>
              <div className="mix-panel mt-7 p-3">
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !signedOut) {
                      e.preventDefault()
                      submit()
                    }
                  }}
                  rows={3}
                  autoFocus
                  aria-label="What are you promoting?"
                  placeholder="A postcard for my pressure washing business…"
                  className="w-full resize-none text-[17px] leading-snug px-2 pt-1.5"
                />
                {brand ? (
                  <div className="flex items-center gap-2 px-2 pb-1.5 text-[15px]">
                    {brand.data.logo ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={sized(brand.data.logo.url, 160)} alt="" className="h-8 max-w-[110px] object-contain rounded" style={{ background: 'var(--table)' }} />
                    ) : (
                      <span className="flex -space-x-1.5" aria-hidden>
                        {brand.data.colors.slice(0, 4).map((c) => (
                          <span key={c.hex} className="h-5 w-5 rounded-full border-2 border-white" style={{ background: c.hex }} />
                        ))}
                      </span>
                    )}
                    <span className="font-medium truncate">{brand.name}</span>
                    <span className="flex-1" />
                    <button type="button" className="mix-btn is-icon" onClick={() => chooseBrand(null)} aria-label={`Not for ${brand.name}`} title={`Not for ${brand.name}`}>
                      <X size={16} style={{ color: 'var(--soft)' }} />
                    </button>
                  </div>
                ) : (
                  <>
                    <label className="flex items-center gap-2 px-2 pb-1.5 text-[15px]" style={{ color: 'var(--soft)' }}>
                      <Globe size={16} aria-hidden className="shrink-0" />
                      <input
                        value={site}
                        onChange={(e) => setSite(e.target.value.slice(0, 300))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !signedOut && !uploading && ready) submit()
                        }}
                        type="text"
                        inputMode="url"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-label="Website to pull from, optional"
                        placeholder="Website to pull from, if there is one"
                        className="flex-1 min-w-0 h-8 bg-transparent"
                        style={{ color: 'var(--ink)' }}
                      />
                    </label>
                    {brands.length > 0 && !site && (
                      <div className="flex flex-wrap items-center gap-x-1 px-2 pb-1 text-[13.5px]" style={{ color: 'var(--soft)' }}>
                        Or it’s for
                        {brands.slice(0, 4).map((b) => (
                          <button key={b.id} type="button" className="mix-btn" style={{ height: 32, padding: '0 8px' }} onClick={() => chooseBrand(b)}>
                            {b.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
                <div className="flex items-center gap-1 px-0.5 pb-2">{pictureButtons}</div>
                {tray.length > 0 && (
                  <div className="px-2 pb-3">
                    <div className="flex gap-2.5 flex-wrap">
                      {tray.slice(0, 18).map((a) => {
                        const on = attached.some((x) => x.id === a.id)
                        return (
                          <div key={a.id} className="relative">
                            <button
                              type="button"
                              aria-pressed={on}
                              aria-label={on ? 'Using this picture' : 'Use this picture'}
                              onClick={() => setAttached((l) => (on ? l.filter((x) => x.id !== a.id) : [...l, a].slice(-6)))}
                              className="block rounded-xl overflow-hidden"
                              style={{ boxShadow: on ? '0 0 0 3px var(--ink)' : undefined, opacity: on ? 1 : 0.55 }}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={sized(a.url, 200)} alt="" className={`h-16 w-16 ${a.alpha ? 'object-contain' : 'object-cover'}`} style={{ background: 'var(--table)' }} />
                            </button>
                            <button
                              type="button"
                              aria-label="Delete this picture"
                              title="Delete"
                              onClick={() => {
                                setAttached((l) => l.filter((x) => x.id !== a.id))
                                used([a])
                              }}
                              className="absolute -right-2 -top-2 h-6 w-6 grid place-items-center rounded-full"
                              style={{ background: 'var(--sheet)', boxShadow: '0 1px 4px rgba(24,32,35,.35)' }}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                    {attached.length === 0 && <p className="text-[13px] pt-2" style={{ color: 'var(--soft)' }}>Pictures you’ve collected. Tap the ones to use.</p>}
                  </div>
                )}
                {choosing && (
                  <div className="flex flex-wrap gap-1.5 px-2 pb-3 pt-1">
                    {FORMATS.map((f) => {
                      const on = wanted.includes(f.key)
                      return (
                        <button
                          key={f.key}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setWanted((w) => (on ? w.filter((k) => k !== f.key) : [...w, f.key]))}
                          className="h-8 px-3 rounded-full text-[13px]"
                          style={on ? { background: 'var(--ink)', color: '#fff' } : { background: 'var(--table)' }}
                        >
                          {f.name}
                        </button>
                      )
                    })}
                  </div>
                )}
                <div className="flex items-center gap-1">
                  <button type="button" className="mix-btn" style={{ color: 'var(--soft)' }} onClick={() => setChoosing((c) => !c)} aria-expanded={choosing}>
                    {wanted.length ? `${wanted.length} to make` : 'Choose what to make'}
                  </button>
                  <span className="flex-1" />
                  {uploading && <span className="text-[13px] px-2" style={{ color: 'var(--soft)' }}>Adding…</span>}
                  {signedOut ? (
                    <button type="button" className="mix-btn is-main" onClick={() => signIn('google', { callbackUrl: '/mix' })}>
                      Sign in to start
                    </button>
                  ) : (
                    <button type="button" className="mix-btn is-main" disabled={!(text.trim() || site.trim() || attached.length || brand) || uploading || !ready} onClick={submit}>
                      Make the mix
                    </button>
                  )}
                </div>
              </div>
              {attached.length > 0 && !text.trim() && !site.trim() && others.some((o) => o.plan) && (
                <div className="mt-4 px-1">
                  <p className="text-[14px] mb-1.5">Or add {attached.length > 1 ? 'these' : 'this'} to one you’ve started, about 25¢:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {others.filter((o) => o.plan).slice(0, 6).map((o) => (
                      <button key={o.id} type="button" disabled={uploading} className="mix-btn mix-panel" onClick={() => void addToOther(o)}>
                        {o.plan!.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-[13px] mt-3 px-1" style={{ color: 'var(--soft)' }}>
                {firstBakes
                  ? `About $${(0.9 + 0.14 * firstBakes + (attached.length || site.trim() || brand ? 0.13 : 0)).toFixed(2)} for around 65 ingredients and your first ${firstBakes} pieces. More pieces are about 14¢ each.`
                  : 'About $1.05 for around 65 ingredients in the look of your pictures. Pieces you make from them are about 14¢ each.'}
              </p>
              {!text && !site && !attached.length && !brand && (
                <ul className="mt-7 grid gap-1">
                  {EXAMPLES.map((e) => (
                    <li key={e}>
                      <button type="button" className="text-left text-[14.5px] leading-snug py-1.5 px-1 rounded hover:underline underline-offset-4" onClick={() => setText(e)}>
                        {e}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </main>
        ) : (
          <>
            {/* The cloud */}
            <div className={`mix-top${away ? ' is-away' : ''}${stage ? (stage === 'making' ? ' is-stage' : ' is-settling') : ''}`}>
            {away && (
              <button ref={strip} type="button" className="mix-strip" onClick={() => putAway(false)} title="Bring the ingredients back" aria-label="Bring the ingredients back">
                {cooking && 'Adding more'}
              </button>
            )}
            <div ref={sky} className="mix-sky relative shrink-0">
              <Cloud key={mix.id} pieces={mix.pieces} stage={stage === 'making'} picked={piece} onPick={onPick} onGrab={onGrab} onArrive={onArrive} />
              {(!inCloud || (stage === 'making' && inCloud < 7)) && (
                <p className="mix-making" role="status">
                  {waves.has('site') ? 'Reading the website' : waves.has('plan') ? 'Working out the look, the words and what to draw' : cooking ? 'Drawing your ingredients' : ''}
                </p>
              )}
            </div>
            <div className="relative z-20 flex items-center justify-center gap-1 h-9 shrink-0 text-[13px] px-3" style={{ color: 'var(--soft)' }} aria-live="polite">
              {pickedPiece ? (
                <div data-piecebar className="mix-panel flex items-center pl-3 pr-1 h-11 max-w-full" style={{ color: 'var(--ink)' }}>
                  <span className="truncate pr-1 font-medium">{pickedPiece.name}</span>
                  {board && chosen?.t === 'piece' && chosen.piece !== pickedPiece.id && (
                    <button type="button" className="mix-btn" onClick={() => { unsource(pickedPiece); changeEl(board.id, swapTo(chosen, pickedPiece)); setPiece(null) }}>
                      Swap in
                    </button>
                  )}
                  {board && (
                    <button type="button" className="mix-btn" onClick={() => place(pickedPiece)}>
                      Add to {boardFormat?.name.toLowerCase()}
                    </button>
                  )}
                  <button type="button" className="mix-btn" onClick={() => void askFor(`more like this: ${pickedPiece.name}`, pickedPiece)}>
                    More like it
                  </button>
                  <button type="button" className="mix-btn" onClick={() => toss(pickedPiece.id)}>
                    Toss
                  </button>
                </div>
              ) : inCloud > 0 && !stage ? (
                <>
                  <span>{inCloud} ingredients</span>
                  {cooking && <span>· still adding {[...waves].map((w) => (w in WAVES ? WAVES[w as Wave].label : WAITING[w as Exclude<Wait, Wave>])).filter(Boolean).join(', ')}</span>}
                  {!cooking && missing.length > 0 && plan && (
                    <button type="button" className="mix-btn" style={{ height: 30 }} onClick={() => missing.forEach((w) => void runWave(mix.id, plan, w, mix.pieces.filter((p) => p.role === 'photo').map((p) => p.url).slice(0, 4)))}>
                      {phone ? 'Add what didn’t come out' : `Add the ${missing.map((w) => WAVES[w].label).join(' and ')} that didn’t come out`}
                    </button>
                  )}
                </>
              ) : null}
            </div>
            </div>

            {/* The row of canvases */}
            <main
              ref={table}
              className="mix-table"
              onClick={(e) => {
                if ((e.target as Element).closest('[data-keep], .mix-board')) return
                setPick(null)
                setMenu(null)
              }}
            >
              <div ref={world} className="mix-world" style={{ width: layout.w, height: layout.h }}>
                {plan &&
                  fontsOk &&
                  mix.boards.map((b) => {
                    const f = formatOf(b.format)
                    const at = layout.at.get(b.id)
                    if (!f || !at) return null
                    return (
                      <div key={b.id} className="absolute" style={{ left: at.x, top: at.y, zIndex: menu === 'board' && pick?.board === b.id ? 5 : undefined }}>
                        <button
                          type="button"
                          data-keep
                          className="mix-label"
                          style={{ maxWidth: Math.max(at.all, 150) }}
                          disabled={!b.sides.length}
                          aria-expanded={menu === 'board' && pick?.board === b.id}
                          aria-label={`${f.name} menu`}
                          onClick={() => {
                            const open = menu === 'board' && pick?.board === b.id
                            onSelect(b.id, null)
                            if (!open) setMenu('board')
                          }}
                        >
                          <span className="font-semibold" style={{ color: 'var(--ink)' }}>
                            {f.name}
                          </span>
                          {b.sides.length > 0 && <ChevronDown className="mix-label-arrow" aria-hidden />}
                          <span className="truncate">{busy[b.id] && b.sides.length ? busy[b.id] : at.all > 200 ? f.size : ''}</span>
                        </button>
                        {menu === 'board' && pick?.board === b.id && (
                          <div data-keep className="mix-panel mix-label-menu" style={{ top: Math.min(LABEL, layout.h - at.y - 176) }}>
                            <button type="button" className="mix-btn" disabled={!!busy[b.id]} onClick={() => another(b.format, b)}>
                              <RefreshCw size={16} aria-hidden /> Make a different one
                            </button>
                            <button type="button" className="mix-btn" disabled={exporting} onClick={() => downloadBoard(b, false)}>
                              <Download size={16} aria-hidden /> {f.spec ? 'Print PDF, with bleed' : 'PNG, ready to post'}
                            </button>
                            <button type="button" className="mix-btn" disabled={exporting} onClick={() => downloadBoard(b, true)}>
                              <PenLine size={16} aria-hidden /> SVG, to keep editing
                            </button>
                            <button
                              type="button"
                              className="mix-btn"
                              onClick={() => {
                                setUndo((u) => [...u.slice(-19), mix.boards])
                                update(mix.id, (p) => ({ ...p, boards: p.boards.filter((x) => x.id !== b.id) }))
                                setMenu(null)
                                setPick(null)
                              }}
                            >
                              <Trash2 size={16} aria-hidden /> Remove
                            </button>
                          </div>
                        )}
                        <BoardView
                          board={b}
                          format={f}
                          plan={plan}
                          pieces={mix.pieces}
                          facts={mix.facts}
                          width={at.w}
                          selected={pick?.board === b.id}
                          el={pick?.board === b.id ? pick.el : null}
                          busy={busy[b.id] ?? null}
                          zoom={zoomNow}
                          onSelect={onSelect}
                          onChange={onChange}
                          onDrop={onDropEl}
                          direct={away}
                          onWriting={setTyping}
                          typeNow={typeNow}
                        />
                      </div>
                    )
                  })}
                {!waves.has('plan') &&
                  (mix.boards.length > 0 || !cooking) &&
                  layout.ghosts.map((g) => (
                    <button key={g.key} type="button" data-keep className="mix-ghost absolute" style={{ left: g.x, top: g.y + LABEL, width: g.w, height: g.h }} onClick={() => another(g.key)} title={g.why}>
                      <span>
                        <span className="mix-ghost-name">{formatOf(g.key)!.name}</span>
                        {g.w > 170 && g.h > 120 && <span className="mix-ghost-why">{g.why}</span>}
                      </span>
                    </button>
                  ))}
              </div>

              {/* Over the table */}
              <div data-keep className="absolute right-3 top-2 flex gap-1 z-10">
                {blank && mix.boards.length > 0 && (
                  <button type="button" className="mix-btn mix-panel" onClick={() => setMenu(menu === 'facts' ? null : 'facts')}>
                    {mix.facts.name.trim() ? 'Business details' : 'Add your name and phone'}
                  </button>
                )}
                <button type="button" className="mix-btn is-icon mix-panel" onClick={() => setMenu(menu === 'sizes' ? null : 'sizes')} title="Make another piece" aria-label="Make another piece">
                  <Plus size={18} />
                </button>
                <button type="button" className="mix-btn is-icon mix-panel" onClick={() => putAway(!away)} title={away ? 'Bring the ingredients back' : 'Full screen'} aria-label={away ? 'Bring the ingredients back' : 'Full screen'}>
                  {away ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
              </div>
              {menu === 'sizes' && (
                <div data-keep className="mix-panel absolute right-3 top-[52px] z-20 p-1.5 w-[250px] max-h-[calc(100%-130px)] overflow-auto" style={{ touchAction: 'pan-y' }}>
                  {FORMATS.map((f) => (
                    <button key={f.key} type="button" className="mix-btn w-full justify-between" disabled={!inCloud} onClick={() => another(f.key)}>
                      {f.name}
                      <span className="text-[12.5px] font-normal" style={{ color: 'var(--soft)' }}>{f.size}</span>
                    </button>
                  ))}
                </div>
              )}
              {menu === 'facts' && (
                <div data-keep className="mix-panel absolute right-3 top-[52px] z-20 p-4 w-[280px] grid gap-3">
                  {([['name', 'Business name'], ['phone', 'Phone'], ['web', 'Website']] as [keyof Facts, string][]).map(([k, label]) => (
                    <label key={k} className="grid gap-1 text-[13px]" style={{ color: 'var(--soft)' }}>
                      {label}
                      <input
                        value={mix.facts[k]}
                        placeholder={FACT_BLANKS[k]}
                        onChange={(e) => { const v = e.target.value.slice(0, 60); update(mix.id, (p) => ({ ...p, facts: { ...p.facts, [k]: v } })) }}
                        className="h-10 rounded-lg px-3 text-[15px]"
                        style={{ background: 'var(--table)' }}
                      />
                    </label>
                  ))}
                  <div className="flex flex-wrap items-center gap-1">
                    <label className="mix-btn cursor-pointer" style={{ background: 'var(--table)' }}>
                      {waves.has('logo') ? 'Adding your logo…' : mix.pieces.some((p) => p.role === 'logo' && !p.tossed) ? 'Change logo' : 'Add your logo'}
                      <input type="file" accept="image/*" className="sr-only" disabled={waves.has('logo')} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addLogo(f) }} />
                    </label>
                    {!mix.brand && mix.facts.name.trim() && (
                      <button type="button" className="mix-btn" onClick={() => void remember()}>
                        Remember for next time
                      </button>
                    )}
                  </div>
                  <p className="text-[13px]" style={{ color: 'var(--soft)' }}>Every piece updates as you type.</p>
                </div>
              )}

              {/* The one input */}
              <div data-keep className="absolute inset-x-0 bottom-0 z-10 px-3 pointer-events-none" style={{ paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}>
                {(snaps.length > 0 || uploading) && (
                  <div className="mix-panel pointer-events-auto mx-auto mb-2 w-fit max-w-full p-2.5 flex items-center gap-3 flex-wrap justify-center" role="group" aria-label="Your pictures">
                    {snaps.map((a) => (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img key={a.id} src={sized(a.url, 200)} alt="" className="h-16 w-16 object-cover rounded-lg" />
                    ))}
                    {uploading ? (
                      <span className="text-[14px] px-2" style={{ color: 'var(--soft)' }}>Adding…</span>
                    ) : (
                      <div className="flex flex-wrap justify-center gap-1">
                        <button type="button" className="mix-btn is-main" disabled={!plan || waves.has('lift')} title="Cuts out what’s good and picks up the style, about 25¢" onClick={() => addSnaps('mix')}>
                          Add to this mix
                        </button>
                        <button type="button" className="mix-btn" onClick={() => addSnaps('new')}>
                          Start a new mix
                        </button>
                        <button type="button" className="mix-btn" onClick={() => addSnaps('asis')}>
                          Just the picture
                        </button>
                        <button type="button" className="mix-btn is-icon" aria-label="Never mind" title="Never mind" onClick={() => setSnaps([])}>
                          <X size={17} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <div data-bar className="mix-panel pointer-events-auto mx-auto max-w-[660px] flex items-end gap-1 p-1.5">
                  {board && boardFormat ? (
                    <>
                      <button type="button" className="mix-btn is-icon" onClick={() => setPick(chosen ? { board: board.id, el: null } : null)} title="Done" aria-label="Done">
                        <X size={18} />
                      </button>
                      {chosen?.t === 'words' ? (
                        <>
                          <span className="flex-1 min-w-0 truncate text-[15px] px-1.5 h-[38px] leading-[38px]">{fillFacts(chosen.text, mix.facts).replace(/\s+/g, ' ')}</span>
                          {!typing && (
                            <button type="button" className="mix-btn" onClick={() => typeNow.current?.()}>
                              <PenLine size={16} aria-hidden /> Edit
                            </button>
                          )}
                        </>
                      ) : chosen ? (
                        <span className="flex-1 min-w-0 truncate text-[15px] px-1.5 h-[38px] leading-[38px]">
                          {chosen.t === 'piece' ? mix.pieces.find((p) => p.id === chosen.piece)?.name : 'Color shape'}
                        </span>
                      ) : (
                        <textarea
                          value={text}
                          rows={1}
                          onChange={(e) => setText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              submit()
                            }
                          }}
                          aria-label={`Change this ${boardFormat.name.toLowerCase()}`}
                          placeholder={`Change this ${boardFormat.name.toLowerCase()}…`}
                          disabled={!!busy[board.id]}
                          className="flex-1 min-w-0 resize-none text-[16px] leading-snug px-1.5 py-2"
                        />
                      )}
                      {chosen?.t === 'piece' && (
                        <button type="button" className="mix-btn" onClick={swap}>
                          <Replace size={17} aria-hidden /> Swap
                        </button>
                      )}
                      {chosen && !typing && (
                        <>
                          <button type="button" className="mix-btn is-icon" disabled={!behind} onClick={() => restackTo(behind)} title="Send back" aria-label="Send back">
                            <Order back />
                          </button>
                          <button type="button" className="mix-btn is-icon" disabled={!inFront} onClick={() => restackTo(inFront)} title="Bring forward" aria-label="Bring forward">
                            <Order />
                          </button>
                        </>
                      )}
                      {chosen ? (
                        <button type="button" className="mix-btn is-icon" onClick={() => dropEl(board.id, chosen.id)} title="Take it off" aria-label="Take it off">
                          <Trash2 size={17} />
                        </button>
                      ) : (
                        <button type="button" className="mix-btn is-icon is-main" disabled={!text.trim() || !!busy[board.id]} onClick={submit} aria-label="Change it">
                          <ArrowUp size={19} />
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {fileButton}
                      <textarea
                        value={text}
                        rows={1}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            submit()
                          }
                        }}
                        aria-label="Add to the cloud"
                        placeholder={phone ? 'Add anything, or a website…' : 'Add anything: more splashes, a golden retriever, a website…'}
                        disabled={!plan || waves.has('add') || waves.has('site')}
                        className="flex-1 min-w-0 resize-none text-[16px] leading-snug px-1 py-2"
                      />
                      <button type="button" className="mix-btn is-icon is-main" disabled={!text.trim() || !plan || waves.has('add')} onClick={submit} aria-label="Add it">
                        <ArrowUp size={19} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </main>
          </>
        )}

        {notice && (
          <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 w-[min(480px,calc(100vw-32px))] rounded-xl px-4 py-3 text-[14.5px]" style={{ background: 'var(--ink)', color: '#fff' }}>
            {notice}
          </div>
        )}
      </div>
      <canvas ref={dustEl} className="mix-dust" aria-hidden />
    </div>
  )
}
