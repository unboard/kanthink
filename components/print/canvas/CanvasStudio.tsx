'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { formatCents } from '@/lib/print/models'
import { CATALOG, catalogProduct, formatSize } from '@/lib/print/spec'
import { api, ApiError, shortId, thumb, uploadImage } from '../api'
import { Notice, ProductGlyph, SignInGate, useNotice } from '../ui'
import { useSvgUrl } from '../layers/LiveType'
import { deleteBoard, listBoards, saveBoard, type Board, type Item } from './boards'

/**
 * Canvas: an infinite board for making things with Nano Banana 3.
 *
 * Everything is an image on the board, and every capability is something you do to one:
 * select images and they become the references for the next thing you make (up to 14);
 * change one by asking and it continues that image's own conversation with the model;
 * lift a thing off it, paint over part of it, split it into layers, cut it out, upscale
 * it to 8K, or rebuild it as live-type SVG. Results land next to what they came from,
 * with a line back to it, and you keep working while they draw.
 */

const now = () => Math.floor(Date.now() / 1000)
const RATIOS = ['1:1', '4:5', '3:4', '2:3', '9:16', '5:4', '4:3', '3:2', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1']
const ratioValue = (r: string) => {
  const [a, b] = r.split(':').map(Number)
  return a / b
}
const nearestRatio = (v: number) => RATIOS.reduce((best, r) => (Math.abs(Math.log(ratioValue(r) / v)) < Math.abs(Math.log(ratioValue(best) / v)) ? r : best), '1:1')
const GAP = 48
const newBoard = (): Board => ({ id: shortId(), name: 'Untitled board', items: [], view: { x: 0, y: 0, k: 1 }, cents: 0, createdAt: now(), updatedAt: now() })
const BASE = 520

type CanvasImage = { url: string; width: number; height: number; interactionId: string | null; alpha: boolean }
type Mode = 'select' | 'lift' | 'paint'
type Stroke = { r: number; pts: [number, number][] }

const EXAMPLES = [
  'A risograph poster for a neighborhood bike night, two inks — fluorescent pink and blue — a cyclist drawn in one bold line, the words “Bike Night” huge and cropped off the right edge',
  'Top-down photo of a cinnamon roll on raw butcher paper, hard morning light, deep shadows, nothing else',
  'A sticker of a grinning mushroom wearing a tiny chef hat, thick white die-cut border',
]

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export function CanvasStudio() {
  const [boards, setBoards] = useState<Board[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('b')))
  const [authed, setAuthed] = useState<boolean | null>(null)
  const { notice, notify } = useNotice()

  useEffect(() => {
    // An empty list starts a first board, so there's always somewhere to put things.
    listBoards().then((list) => {
      if (list.length) return setBoards(list)
      const b = newBoard()
      saveBoard(b)
      setBoards([b])
    })
    fetch('/api/print/presets').then((r) => setAuthed(r.status !== 401)).catch(() => setAuthed(true))
  }, [])

  const open = useCallback((id: string) => {
    setOpenId(id)
    window.history.replaceState(null, '', `/print/canvas?b=${id}`)
  }, [])

  const create = useCallback(() => {
    const b = newBoard()
    setBoards((list) => [b, ...(list ?? [])])
    saveBoard(b)
    open(b.id)
  }, [open])

  // With nothing chosen, open the most recent board.
  const current = boards?.find((b) => b.id === openId) ?? boards?.[0] ?? null

  const persist = useCallback((b: Board) => {
    setBoards((list) => (list ?? []).map((x) => (x.id === b.id ? b : x)))
    saveBoard(b)
  }, [])

  const remove = useCallback(
    (id: string) => {
      deleteBoard(id)
      const rest = (boards ?? []).filter((x) => x.id !== id)
      if (!rest.length) {
        const b = newBoard()
        saveBoard(b)
        rest.push(b)
      }
      setBoards(rest)
      setOpenId(rest[0].id)
      window.history.replaceState(null, '', `/print/canvas?b=${rest[0].id}`)
    },
    [boards],
  )

  if (authed === false) return <SignInGate callbackUrl="/print/canvas" />
  return (
    <div className="h-full flex flex-col" style={{ background: 'var(--mat)' }}>
      {current && boards && <BoardView key={current.id} initial={current} boards={boards} persist={persist} open={open} create={create} remove={remove} notify={notify} />}
      <Notice notice={notice} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

function BoardView({
  initial,
  boards,
  persist,
  open,
  create,
  remove,
  notify,
}: {
  initial: Board
  boards: Board[]
  persist: (b: Board) => void
  open: (id: string) => void
  create: () => void
  remove: (id: string) => void
  notify: (m: string) => void
}) {
  const [board, setBoard] = useState<Board>(initial)
  const boardRef = useRef(board)
  boardRef.current = board
  const [selected, setSelected] = useState<string[]>([])
  const [mode, setMode] = useState<Mode>('select')
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [brush, setBrush] = useState(0.06)
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [menu, setMenu] = useState<'boards' | 'frame' | null>(null)
  const history = useRef<Item[][]>([])
  const future = useRef<Item[][]>([])
  const viewportRef = useRef<HTMLDivElement>(null)
  const space = useRef(false)

  // Save shortly after things settle.
  useEffect(() => {
    const t = setTimeout(() => persist({ ...board, updatedAt: now() }), 400)
    return () => clearTimeout(t)
  }, [board, persist])

  const { view, items } = board
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const sel = selected.map((id) => byId.get(id)).filter((i): i is Item => !!i)
  const one = sel.length === 1 ? sel[0] : null

  // ---- state helpers ---------------------------------------------------------

  const setItems = useCallback((fn: (items: Item[]) => Item[], remember = true) => {
    setBoard((b) => {
      if (remember) {
        history.current = [...history.current.slice(-60), b.items]
        future.current = []
      }
      return { ...b, items: fn(b.items) }
    })
  }, [])

  const addCents = useCallback((c: number | undefined) => {
    if (c) setBoard((b) => ({ ...b, cents: b.cents + c }))
  }, [])

  const undo = useCallback(() => {
    const last = history.current.pop()
    if (!last) return
    setBoard((b) => {
      future.current.push(b.items)
      return { ...b, items: last }
    })
  }, [])
  const redo = useCallback(() => {
    const next = future.current.pop()
    if (!next) return
    setBoard((b) => {
      history.current.push(b.items)
      return { ...b, items: next }
    })
  }, [])

  const setView = useCallback((fn: (v: Board['view']) => Board['view']) => setBoard((b) => ({ ...b, view: fn(b.view) })), [])

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const r = viewportRef.current!.getBoundingClientRect()
      const v = boardRef.current.view
      return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k }
    },
    [],
  )

  /** The center of what's on screen, in board units. */
  const viewCenter = useCallback(() => {
    const r = viewportRef.current?.getBoundingClientRect()
    const v = boardRef.current.view
    return r ? { x: (r.width / 2 - v.x) / v.k, y: (r.height / 2 - v.y) / v.k } : { x: 0, y: 0 }
  }, [])

  /** Where `n` new things of this shape go: in a row to the right of `near`, or mid-screen. */
  const slots = useCallback(
    (n: number, w: number, h: number, near?: Item[]) => {
      if (near && near.length) {
        const right = Math.max(...near.map((i) => i.x + i.w))
        const top = Math.min(...near.map((i) => i.y))
        // Step down past anything already sitting in that column.
        let y = top
        const taken = (yy: number) =>
          boardRef.current.items.some((i) => i.x < right + GAP + n * (w + GAP) && i.x + i.w > right + GAP && i.y < yy + h && i.y + i.h > yy)
        for (let guard = 0; guard < 20 && taken(y); guard++) y += h + GAP
        return Array.from({ length: n }, (_, k) => ({ x: right + GAP + k * (w + GAP), y }))
      }
      const c = viewCenter()
      const total = n * w + (n - 1) * GAP
      return Array.from({ length: n }, (_, k) => ({ x: c.x - total / 2 + k * (w + GAP), y: c.y - h / 2 }))
    },
    [viewCenter],
  )

  const sizeFor = (iw: number, ih: number, long = BASE) => (iw >= ih ? { w: long, h: (long * ih) / iw } : { w: (long * iw) / ih, h: long })

  /**
   * Run one model call with placeholders on the board: the board stays usable, other
   * calls can run at the same time, and each result replaces its own placeholder.
   */
  const job = useCallback(
    async <T extends { cents?: number }>(
      placeholders: Omit<Item, 'id' | 'pending'>[],
      label: string,
      body: Record<string, unknown>,
      land: (r: T, ids: string[]) => Item[] | null,
    ) => {
      const ids = placeholders.map(() => shortId())
      const at = Date.now()
      setItems((list) => [...list, ...placeholders.map((p, k) => ({ ...p, id: ids[k], pending: { label, at } }))], false)
      try {
        const r = await api<T>('/api/print/canvas', { method: 'POST', json: body })
        addCents(r.cents)
        const landed = land(r, ids)
        setItems((list) => [...list.filter((i) => !ids.includes(i.id)), ...(landed ?? [])])
        if (landed?.length) setSelected(landed.map((i) => i.id).slice(0, 1))
        return r
      } catch (err) {
        setItems((list) => list.filter((i) => !ids.includes(i.id)), false)
        notify(err instanceof ApiError ? err.message : 'That didn’t work. Try again.')
        return null
      }
    },
    [setItems, addCents, notify],
  )

  const imageItem = (img: CanvasImage, pos: { x: number; y: number; w: number; h: number }, extra: Partial<Item>): Item => ({
    id: shortId(),
    kind: 'image',
    ...pos,
    url: img.url,
    iw: img.width,
    ih: img.height,
    alpha: img.alpha,
    interactionId: img.interactionId,
    ...extra,
  })

  // ---- make ----------------------------------------------------------------

  const [prompt, setPrompt] = useState('')
  const [aspect, setAspect] = useState('4:5')
  const [count, setCount] = useState(2)
  const [size, setSize] = useState<'1K' | '2K'>('2K')
  const [transparent, setTransparent] = useState(false)
  const [thinking, setThinking] = useState<'minimal' | 'medium' | 'high'>('medium')
  const [sharpening, setSharpening] = useState(false)

  const frame = sel.find((i) => i.kind === 'frame') ?? null
  const refs = sel.filter((i) => i.kind === 'image' && i.url && !i.pending)
  const effAspect = frame ? nearestRatio(frame.w / frame.h) : aspect

  const make = async () => {
    const text = prompt.trim()
    if (!text) return
    const product = frame?.productKey ? catalogProduct(frame.productKey) : undefined
    const full = product
      ? `${text}\n\nThis is flat print artwork for a ${product.name.toLowerCase()} (${formatSize(product.spec)}), edge to edge, exactly as it will be printed — not a mockup, no table or hands.`
      : text
    const n = frame ? 1 : count
    const r = ratioValue(effAspect)
    const shape = frame ? { w: frame.w, h: frame.w / r } : sizeFor(r, 1)
    const pos = frame ? [{ x: frame.x, y: frame.y }] : slots(n, shape.w, shape.h, refs.length ? refs : undefined)
    const parents = refs.map((i) => i.id)
    await job<{ images: CanvasImage[]; text: string; cents: number }>(
      pos.map((p) => ({ kind: 'image', ...p, ...shape })),
      'Drawing',
      { op: 'generate', prompt: full, refs: refs.map((i) => i.url), aspect: effAspect, size, count: n, transparent, thinking },
      (res, ids) =>
        res.images.map((img, k) => {
          const p = pos[k] ?? pos[0]
          const fit = frame ? { w: frame.w, h: (frame.w * img.height) / img.width } : sizeFor(img.width, img.height)
          return { ...imageItem(img, { ...p, ...fit }, { parents, label: text }), id: ids[k] ?? shortId() }
        }),
    )
  }

  const sharpen = async () => {
    const text = prompt.trim()
    if (!text) return
    setSharpening(true)
    try {
      const r = await api<{ prompt: string; cents: number }>('/api/print/canvas', { method: 'POST', json: { op: 'sharpen', prompt: text, refCount: refs.length } })
      setPrompt(r.prompt)
      addCents(r.cents)
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Couldn’t sharpen that.')
    } finally {
      setSharpening(false)
    }
  }

  // ---- act on one image ------------------------------------------------------

  const [changeText, setChangeText] = useState('')

  const change = async (it: Item, instruction: string, others: Item[] = []) => {
    const text = instruction.trim()
    if (!text || !it.url) return
    const [p] = slots(1, it.w, it.h, [it])
    await job<{ image: CanvasImage; continued: boolean; cents: number }>(
      [{ kind: 'image', ...p, w: it.w, h: it.h }],
      'Changing',
      { op: 'edit', url: it.url, instruction: text, previousId: it.interactionId ?? null, refs: others.map((o) => o.url), alpha: !!it.alpha },
      (r, ids) => [{ ...imageItem(r.image, { ...p, w: it.w, h: (it.w * r.image.height) / r.image.width }, { parents: [it.id, ...others.map((o) => o.id)], label: text }), id: ids[0] }],
    )
  }

  const variations = (it: Item) => {
    if (!it.url) return
    const pos = slots(3, it.w, it.h, [it])
    return job<{ images: CanvasImage[]; cents: number }>(
      pos.map((p) => ({ kind: 'image', ...p, w: it.w, h: it.h })),
      'Varying',
      {
        op: 'generate',
        prompt: 'A new take on Image 1: the same subject, idea and purpose, but a distinctly different composition, palette and treatment. Keep any words exactly as they are spelled.',
        refs: [it.url],
        aspect: nearestRatio((it.iw ?? it.w) / (it.ih ?? it.h)),
        size: '2K',
        count: 3,
        transparent: !!it.alpha,
        thinking: 'medium',
      },
      (r, ids) => r.images.map((img, k) => ({ ...imageItem(img, { ...pos[k], w: it.w, h: (it.w * img.height) / img.width }, { parents: [it.id], label: 'Variation' }), id: ids[k] ?? shortId() })),
    )
  }

  const cutout = (it: Item) => {
    if (!it.url) return
    const [p] = slots(1, it.w, it.h, [it])
    return job<{ image: CanvasImage; cents: number }>([{ kind: 'image', ...p, w: it.w, h: it.h }], 'Cutting out', { op: 'cutout', url: it.url }, (r, ids) => [
      { ...imageItem(r.image, { ...p, w: it.w, h: (it.w * r.image.height) / r.image.width }, { parents: [it.id], label: 'Cut out' }), id: ids[0] },
    ])
  }

  const splitIt = (it: Item) => {
    if (!it.url) return
    const pos = slots(4, it.w, it.h, [it])
    return job<{ layers: (CanvasImage & { name: string })[]; cents: number }>(
      pos.map((p) => ({ kind: 'image', ...p, w: it.w, h: it.h })),
      'Splitting',
      { op: 'split', url: it.url },
      (r) => {
        const row = slots(r.layers.length, it.w, it.h, [it])
        return r.layers.map((l, k) => imageItem(l, { ...row[k], w: it.w, h: it.h }, { parents: [it.id], label: `Layer: ${l.name}` }))
      },
    )
  }

  const upscale = (it: Item, s: '4K' | '8K') => {
    if (!it.url) return
    const [p] = slots(1, it.w, it.h, [it])
    return job<{ image: CanvasImage; cents: number }>([{ kind: 'image', ...p, w: it.w, h: it.h }], `Upscaling to ${s}`, { op: 'upscale', url: it.url, size: s }, (r, ids) => [
      { ...imageItem(r.image, { ...p, w: it.w, h: it.h }, { parents: [it.id], label: `${s} · ${r.image.width}×${r.image.height}` }), id: ids[0] },
    ])
  }

  const toSvg = (it: Item) => {
    if (!it.url) return
    const [p] = slots(1, it.w, it.h, [it])
    return job<{ svg: string; width: number; height: number; cents: number }>([{ kind: 'svg', ...p, w: it.w, h: it.h }], 'Rebuilding as live type', { op: 'svg', url: it.url }, (r, ids) => [
      { id: ids[0], kind: 'svg', ...p, w: it.w, h: (it.w * r.height) / r.width, svg: r.svg, iw: r.width, ih: r.height, parents: [it.id], label: 'Live type (SVG)' },
    ])
  }

  const liftAt = (it: Item, fx: number, fy: number) => {
    if (!it.url) return
    setMode('select')
    const [p] = slots(1, it.w, it.h, [it])
    return job<{ piece: { url: string; box: { x: number; y: number; w: number; h: number }; name: string }; backgroundUrl: string; width: number; height: number; cents: number }>(
      [{ kind: 'image', ...p, w: it.w, h: it.h }],
      'Lifting',
      { op: 'lift', url: it.url, point: { x: fx, y: fy } },
      (r, ids) => {
        // The page without it, and the piece sitting on top exactly where it was — drag it off.
        const bg: Item = { ...imageItem({ url: r.backgroundUrl, width: r.width, height: r.height, interactionId: null, alpha: false }, { ...p, w: it.w, h: it.h }, { parents: [it.id], label: `Without the ${r.piece.name.toLowerCase()}` }), id: ids[0] }
        const piece: Item = {
          id: shortId(),
          kind: 'image',
          x: p.x + r.piece.box.x * it.w,
          y: p.y + r.piece.box.y * it.h,
          w: r.piece.box.w * it.w,
          h: r.piece.box.h * it.h,
          url: r.piece.url,
          iw: Math.round(r.piece.box.w * r.width),
          ih: Math.round(r.piece.box.h * r.height),
          alpha: true,
          parents: [it.id],
          label: r.piece.name,
        }
        return [bg, piece]
      },
    )
  }

  const paintIt = (it: Item, instruction: string) => {
    if (!it.url || !strokes.length || !instruction.trim()) return
    const mask = strokesToMask(strokes, it.iw ?? 1024, it.ih ?? 1024)
    setStrokes([])
    setMode('select')
    const [p] = slots(1, it.w, it.h, [it])
    return job<{ image: CanvasImage; cents: number }>([{ kind: 'image', ...p, w: it.w, h: it.h }], 'Painting', { op: 'paint', url: it.url, mask, instruction: instruction.trim() }, (r, ids) => [
      { ...imageItem(r.image, { ...p, w: it.w, h: it.h }, { parents: [it.id], label: instruction.trim() }), id: ids[0] },
    ])
  }

  // ---- add things -------------------------------------------------------------

  const addFiles = useCallback(
    async (files: File[], at?: { x: number; y: number }) => {
      const imgs = files.filter((f) => f.type.startsWith('image/')).slice(0, 14)
      if (!imgs.length) return
      const c = at ?? viewCenter()
      const ids = imgs.map(() => shortId())
      setItems((list) => [...list, ...imgs.map((_, k) => ({ id: ids[k], kind: 'image' as const, x: c.x + k * 40, y: c.y + k * 40, w: 360, h: 360, pending: { label: 'Uploading', at: Date.now() } }))], false)
      await Promise.all(
        imgs.map(async (f, k) => {
          try {
            const up = await uploadImage(f, f.type === 'image/png' ? 'logo' : 'inspiration')
            const s = sizeFor(up.width, up.height, 420)
            setItems((list) =>
              list.map((i) =>
                i.id === ids[k] ? { id: ids[k], kind: 'image', x: c.x + k * 40, y: c.y + k * 40, ...s, url: up.url, iw: up.width, ih: up.height, alpha: f.type === 'image/png', label: f.name } : i,
              ),
            )
          } catch (err) {
            setItems((list) => list.filter((i) => i.id !== ids[k]), false)
            notify(err instanceof ApiError ? err.message : `Couldn’t upload ${f.name}.`)
          }
        }),
      )
    },
    [setItems, viewCenter, notify],
  )

  const addFrame = (key: string) => {
    setMenu(null)
    const p = catalogProduct(key)
    if (!p) return
    const w0 = p.spec.widthIn + 2 * p.spec.bleedIn
    const h0 = p.spec.heightIn + 2 * p.spec.bleedIn
    const s = sizeFor(w0, h0, 560)
    const c = viewCenter()
    const f: Item = { id: shortId(), kind: 'frame', x: c.x - s.w / 2, y: c.y - s.h / 2, ...s, productKey: key, label: `${p.name} · ${formatSize(p.spec)}` }
    setItems((list) => [...list, f])
    setSelected([f.id])
  }

  // Paste and drop.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea')) return
      const files = Array.from(e.clipboardData?.files ?? [])
      if (files.length) {
        e.preventDefault()
        addFiles(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addFiles])

  // ---- keyboard ----------------------------------------------------------------

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select')
      if (e.code === 'Space' && !typing) {
        space.current = true
        e.preventDefault()
      }
      if (typing) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelected(boardRef.current.items.map((i) => i.id))
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        const copies = boardRef.current.items.filter((i) => selected.includes(i.id) && !i.pending).map((i) => ({ ...i, id: shortId(), x: i.x + 32, y: i.y + 32 }))
        setItems((list) => [...list, ...copies])
        setSelected(copies.map((c) => c.id))
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected.length) {
          e.preventDefault()
          setItems((list) => list.filter((i) => !selected.includes(i.id)))
          setSelected([])
        }
      } else if (e.key === 'Escape') {
        setMode('select')
        setStrokes([])
        setSelected([])
      } else if (e.key === '0' && mod) {
        e.preventDefault()
        zoomToFit()
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') space.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  })

  // ---- pan and zoom ----------------------------------------------------------------

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const mx = e.clientX - r.left
      const my = e.clientY - r.top
      if (e.ctrlKey || e.metaKey) {
        // Pinch on a trackpad, or ctrl + wheel: zoom about the cursor.
        setView((v) => {
          const k = Math.min(8, Math.max(0.05, v.k * Math.exp(-e.deltaY * 0.01)))
          return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
        })
      } else {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [setView])

  const zoomBy = (f: number) => {
    const r = viewportRef.current?.getBoundingClientRect()
    if (!r) return
    setView((v) => {
      const k = Math.min(8, Math.max(0.05, v.k * f))
      return { k, x: r.width / 2 - ((r.width / 2 - v.x) * k) / v.k, y: r.height / 2 - ((r.height / 2 - v.y) * k) / v.k }
    })
  }

  const zoomToFit = useCallback(() => {
    const r = viewportRef.current?.getBoundingClientRect()
    const list = boardRef.current.items
    if (!r || !list.length) return setView(() => ({ x: (r?.width ?? 0) / 2, y: (r?.height ?? 0) / 2, k: 1 }))
    const x0 = Math.min(...list.map((i) => i.x))
    const y0 = Math.min(...list.map((i) => i.y))
    const x1 = Math.max(...list.map((i) => i.x + i.w))
    const y1 = Math.max(...list.map((i) => i.y + i.h))
    const k = Math.min(2, Math.max(0.05, Math.min((r.width - 160) / (x1 - x0), (r.height - 260) / (y1 - y0))))
    setView(() => ({ k, x: r.width / 2 - ((x0 + x1) / 2) * k, y: (r.height - 120) / 2 - ((y0 + y1) / 2) * k }))
  }, [setView])

  // First open: center the board's content (or the origin) on screen.
  const centered = useRef(false)
  useEffect(() => {
    if (centered.current) return
    centered.current = true
    if (initial.view.x === 0 && initial.view.y === 0) zoomToFit()
  }, [initial.view, zoomToFit])

  // ---- pointer ----------------------------------------------------------------------

  const gesture = useRef<
    | { type: 'pan'; sx: number; sy: number; vx: number; vy: number }
    | { type: 'move'; sx: number; sy: number; start: Map<string, { x: number; y: number }>; moved: boolean }
    | { type: 'resize'; id: string; sx: number; sy: number; w: number; h: number; moved: boolean }
    | { type: 'marquee'; wx: number; wy: number; add: boolean }
    | { type: 'paint'; id: string }
    | null
  >(null)

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) return
    const target = e.target as HTMLElement
    const handle = target.closest('[data-handle]') as HTMLElement | null
    const itemEl = target.closest('[data-item]') as HTMLElement | null
    if (target.closest('[data-ui]')) return
    const v = boardRef.current.view
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)

    if (e.button === 1 || space.current || (!itemEl && !handle && e.pointerType === 'touch')) {
      gesture.current = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y }
      return
    }
    if (handle) {
      const it = byId.get(handle.dataset.handle!)
      if (it) gesture.current = { type: 'resize', id: it.id, sx: e.clientX, sy: e.clientY, w: it.w, h: it.h, moved: false }
      return
    }
    if (itemEl) {
      const id = itemEl.dataset.item!
      const it = byId.get(id)
      if (!it) return
      if ((mode === 'lift' || mode === 'paint') && one && id === one.id && it.kind === 'image') {
        const w = toWorld(e.clientX, e.clientY)
        const fx = (w.x - it.x) / it.w
        const fy = (w.y - it.y) / it.h
        if (mode === 'lift') liftAt(it, fx, fy)
        else {
          gesture.current = { type: 'paint', id }
          setStrokes((s) => [...s, { r: brush, pts: [[fx, fy]] }])
        }
        return
      }
      let next = selected
      if (e.shiftKey) next = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
      else if (!selected.includes(id)) next = [id]
      setSelected(next)
      if (mode !== 'select') {
        setMode('select')
        setStrokes([])
      }
      const start = new Map(next.map((sid) => [sid, { x: byId.get(sid)!.x, y: byId.get(sid)!.y }]))
      // A frame carries what sits inside it.
      for (const sid of next) {
        const f = byId.get(sid)
        if (f?.kind !== 'frame') continue
        for (const i of boardRef.current.items) if (i.id !== f.id && i.x >= f.x - 1 && i.y >= f.y - 1 && i.x + i.w <= f.x + f.w + 1 && i.y + i.h <= f.y + f.h + 1) start.set(i.id, { x: i.x, y: i.y })
      }
      gesture.current = { type: 'move', sx: e.clientX, sy: e.clientY, start, moved: false }
      return
    }
    // Empty board: marquee select.
    const w = toWorld(e.clientX, e.clientY)
    gesture.current = { type: 'marquee', wx: w.x, wy: w.y, add: e.shiftKey }
    if (!e.shiftKey) setSelected([])
    if (mode !== 'select') {
      setMode('select')
      setStrokes([])
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current
    if (!g) return
    const k = boardRef.current.view.k
    if (g.type === 'pan') {
      setView((v) => ({ ...v, x: g.vx + (e.clientX - g.sx), y: g.vy + (e.clientY - g.sy) }))
    } else if (g.type === 'move') {
      const dx = (e.clientX - g.sx) / k
      const dy = (e.clientY - g.sy) / k
      if (!g.moved && Math.abs(dx) + Math.abs(dy) < 3 / k) return
      setItems((list) => list.map((i) => (g.start.has(i.id) ? { ...i, x: g.start.get(i.id)!.x + dx, y: g.start.get(i.id)!.y + dy } : i)), !g.moved)
      g.moved = true
    } else if (g.type === 'resize') {
      const dx = (e.clientX - g.sx) / k
      const w = Math.max(24, g.w + dx)
      setItems((list) => list.map((i) => (i.id === g.id ? { ...i, w, h: (w * g.h) / g.w } : i)), !g.moved)
      g.moved = true
    } else if (g.type === 'marquee') {
      const w = toWorld(e.clientX, e.clientY)
      setMarquee({ x0: Math.min(g.wx, w.x), y0: Math.min(g.wy, w.y), x1: Math.max(g.wx, w.x), y1: Math.max(g.wy, w.y) })
    } else if (g.type === 'paint') {
      const it = byId.get(g.id)
      if (!it) return
      const w = toWorld(e.clientX, e.clientY)
      const p: [number, number] = [(w.x - it.x) / it.w, (w.y - it.y) / it.h]
      setStrokes((s) => (s.length ? [...s.slice(0, -1), { ...s[s.length - 1], pts: [...s[s.length - 1].pts, p] }] : s))
    }
  }

  const onPointerUp = () => {
    const g = gesture.current
    gesture.current = null
    if (g?.type === 'marquee' && marquee) {
      const inside = boardRef.current.items.filter((i) => i.x < marquee.x1 && i.x + i.w > marquee.x0 && i.y < marquee.y1 && i.y + i.h > marquee.y0).map((i) => i.id)
      setSelected((s) => (g.add ? [...new Set([...s, ...inside])] : inside))
    }
    setMarquee(null)
  }

  // ---- render -------------------------------------------------------------------------

  const k = view.k
  const showPaint = mode === 'paint' && one
  const [paintText, setPaintText] = useState('')

  // Lines from each image back to what made it.
  const links = items.flatMap((i) =>
    (i.parents ?? []).map((pid) => {
      const p = byId.get(pid)
      if (!p) return null
      const x1 = p.x + p.w
      const y1 = p.y + Math.min(p.h, 80)
      const x2 = i.x
      const y2 = i.y + Math.min(i.h, 80)
      if (x2 <= x1 + 4) return null
      const mid = (x1 + x2) / 2
      return { id: `${pid}-${i.id}`, d: `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`, hot: selected.includes(i.id) || selected.includes(pid) }
    }),
  )

  const selBox = sel.length
    ? { x0: Math.min(...sel.map((i) => i.x)), y0: Math.min(...sel.map((i) => i.y)), x1: Math.max(...sel.map((i) => i.x + i.w)), y1: Math.max(...sel.map((i) => i.y + i.h)) }
    : null

  return (
    <>
      {/* Top bar */}
      <header data-ui className="absolute top-0 left-0 right-0 z-30 h-14 px-3 flex items-center gap-2 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border px-2 h-10" style={{ background: 'rgba(19,24,22,.92)', borderColor: 'var(--line)' }}>
          <Link href="/print" className="text-[13px] px-1.5" style={{ color: 'var(--muted)' }} title="Back to the print studio">
            ← Print
          </Link>
          <span className="w-px h-5" style={{ background: 'var(--line)' }} />
          <div className="relative">
            <button type="button" onClick={() => setMenu(menu === 'boards' ? null : 'boards')} className="text-[14px] font-medium px-1.5 max-w-[220px] truncate">
              {board.name} ▾
            </button>
            {menu === 'boards' && (
              <div className="absolute top-9 left-0 w-[280px] rounded-xl border p-1.5 shadow-2xl" style={{ background: 'var(--chrome)', borderColor: 'var(--line)' }}>
                <input
                  value={board.name}
                  onChange={(e) => setBoard((b) => ({ ...b, name: e.target.value.slice(0, 80) }))}
                  className="w-full h-9 rounded-lg border px-2.5 text-[13.5px] outline-none mb-1.5"
                  style={{ background: 'var(--chrome-2)', borderColor: 'var(--line)' }}
                  aria-label="Board name"
                />
                <div className="max-h-[300px] overflow-y-auto">
                  {boards.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        setMenu(null)
                        if (b.id !== board.id) open(b.id)
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg text-[13.5px] flex justify-between hover:bg-[var(--raise)]"
                      style={{ color: b.id === board.id ? 'var(--ink)' : 'var(--ink-2)' }}
                    >
                      <span className="truncate">{b.name}</span>
                      <span style={{ color: 'var(--muted)' }}>{b.items.length}</span>
                    </button>
                  ))}
                </div>
                <div className="flex gap-1.5 mt-1.5 pt-1.5 border-t" style={{ borderColor: 'var(--line)' }}>
                  <button type="button" onClick={create} className="flex-1 h-9 rounded-lg text-[13px] font-semibold text-white" style={{ background: 'var(--magenta)' }}>
                    New board
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Delete “${board.name}”? Its images stay stored; the board is gone.`)) remove(board.id)
                    }}
                    className="h-9 px-3 rounded-lg border text-[13px]"
                    style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}
          </div>
          <span className="text-[12px] hidden sm:inline" style={{ color: 'var(--muted)' }}>
            {formatCents(board.cents)}
          </span>
        </div>
        <div className="flex-1" />
        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border px-1.5 h-10" style={{ background: 'rgba(19,24,22,.92)', borderColor: 'var(--line)' }}>
          <div className="relative">
            <BarButton onClick={() => setMenu(menu === 'frame' ? null : 'frame')} title="A print product, at its real proportions, to make into">
              + Frame
            </BarButton>
            {menu === 'frame' && (
              <div className="absolute top-9 right-0 w-[340px] rounded-xl border p-2 shadow-2xl grid grid-cols-4 gap-1.5 max-h-[60vh] overflow-y-auto" style={{ background: 'var(--chrome)', borderColor: 'var(--line)' }}>
                {CATALOG.map((p) => (
                  <button key={p.key} type="button" onClick={() => addFrame(p.key)} className="rounded-lg border pt-1.5 pb-1 flex flex-col items-center gap-1" style={{ borderColor: 'var(--line)', background: 'var(--chrome-2)' }}>
                    <ProductGlyph spec={p.spec} box={34} />
                    <span className="text-[10.5px] leading-tight text-center px-0.5" style={{ color: 'var(--ink-2)' }}>
                      {p.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <label className="h-8 px-2.5 rounded-lg text-[13px] inline-flex items-center cursor-pointer hover:bg-[var(--raise)]" style={{ color: 'var(--ink-2)' }} title="Add images from your computer (or paste, or drop them)">
            + Image
            <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []))
              e.target.value = ''
            }} />
          </label>
          <span className="w-px h-5 mx-0.5" style={{ background: 'var(--line)' }} />
          <BarButton onClick={undo} title="Undo (Ctrl+Z)">↶</BarButton>
          <BarButton onClick={redo} title="Redo (Ctrl+Shift+Z)">↷</BarButton>
          <span className="w-px h-5 mx-0.5" style={{ background: 'var(--line)' }} />
          <BarButton onClick={() => zoomBy(1 / 1.25)} title="Zoom out">−</BarButton>
          <button type="button" onClick={zoomToFit} className="text-[12px] w-12 text-center" style={{ color: 'var(--ink-2)' }} title="Fit everything (Ctrl+0)">
            {Math.round(k * 100)}%
          </button>
          <BarButton onClick={() => zoomBy(1.25)} title="Zoom in">+</BarButton>
        </div>
      </header>

      {/* The board */}
      <div
        ref={viewportRef}
        className="relative flex-1 overflow-hidden select-none"
        style={{
          touchAction: 'none',
          cursor: gesture.current?.type === 'pan' ? 'grabbing' : mode === 'lift' ? 'crosshair' : mode === 'paint' ? 'cell' : 'default',
          backgroundImage: 'radial-gradient(var(--mat-grid-major) 1px, transparent 1px)',
          backgroundSize: `${24 * k}px ${24 * k}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          addFiles(Array.from(e.dataTransfer.files), toWorld(e.clientX, e.clientY))
        }}
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${k})` }}>
          <svg className="absolute overflow-visible pointer-events-none" style={{ left: 0, top: 0, width: 1, height: 1 }}>
            {links.map(
              (l) =>
                l && <path key={l.id} d={l.d} fill="none" stroke={l.hot ? 'var(--magenta)' : 'rgba(180,194,187,.28)'} strokeWidth={1.5 / k} strokeDasharray={l.hot ? undefined : `${4 / k} ${4 / k}`} />,
            )}
          </svg>
          {items.map((it) => (
            <ItemView key={it.id} it={it} k={k} selected={selected.includes(it.id)} only={one?.id === it.id} paint={showPaint && one?.id === it.id ? strokes : null} />
          ))}
          {selBox && sel.length > 1 && (
            <div className="absolute pointer-events-none" style={{ left: selBox.x0 - 6 / k, top: selBox.y0 - 6 / k, width: selBox.x1 - selBox.x0 + 12 / k, height: selBox.y1 - selBox.y0 + 12 / k, outline: `${1 / k}px dashed var(--magenta)` }} />
          )}
          {marquee && (
            <div className="absolute pointer-events-none" style={{ left: marquee.x0, top: marquee.y0, width: marquee.x1 - marquee.x0, height: marquee.y1 - marquee.y0, background: 'rgba(229,0,126,.08)', outline: `${1 / k}px solid var(--magenta)` }} />
          )}
        </div>

        {items.length === 0 && <EmptyHint onPick={(p) => setPrompt(p)} />}

        {/* Toolbar for one selected image */}
        {one && !one.pending && selBox && (one.kind === 'image' || one.kind === 'svg') && (
          <div
            data-ui
            className="absolute z-20 -translate-x-1/2 flex flex-col items-center gap-1.5"
            style={{ left: view.x + ((selBox.x0 + selBox.x1) / 2) * k, top: Math.max(64, view.y + selBox.y0 * k - (mode === 'paint' ? 138 : 98)) }}
          >
            {one.kind === 'image' && mode === 'select' && (
              <div className="flex items-center gap-1 rounded-xl border p-1 shadow-2xl" style={{ background: 'rgba(19,24,22,.96)', borderColor: 'var(--line)' }}>
                <input
                  value={changeText}
                  onChange={(e) => setChangeText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && changeText.trim()) {
                      change(one, changeText)
                      setChangeText('')
                    }
                  }}
                  placeholder={one.interactionId ? 'Change it… (continues its conversation)' : 'Change it…'}
                  className="w-[260px] h-8 rounded-lg px-2.5 text-[13px] outline-none"
                  style={{ background: 'var(--chrome-2)' }}
                />
                <ToolChip onClick={() => setChangeText('Make it Spanish')} title="Translate every word, keep the design">ES</ToolChip>
              </div>
            )}
            {one.kind === 'image' && mode === 'paint' && (
              <div className="flex items-center gap-1.5 rounded-xl border p-1 shadow-2xl" style={{ background: 'rgba(19,24,22,.96)', borderColor: 'var(--line)' }}>
                <input type="range" min={0.015} max={0.2} step={0.005} value={brush} onChange={(e) => setBrush(Number(e.target.value))} className="w-20" aria-label="Brush size" />
                <input
                  value={paintText}
                  onChange={(e) => setPaintText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      paintIt(one, paintText)
                      setPaintText('')
                    }
                  }}
                  placeholder={strokes.length ? 'What goes in the painted part?' : 'Brush over what should change'}
                  className="w-[240px] h-8 rounded-lg px-2.5 text-[13px] outline-none"
                  style={{ background: 'var(--chrome-2)' }}
                  autoFocus
                />
                <ToolChip onClick={() => setStrokes([])} title="Clear the strokes">Clear</ToolChip>
                <ToolChip
                  onClick={() => {
                    paintIt(one, paintText)
                    setPaintText('')
                  }}
                  title="Only the painted part can change"
                  strong
                >
                  Paint
                </ToolChip>
              </div>
            )}
            <div className="flex items-center gap-0.5 rounded-xl border p-1 shadow-2xl" style={{ background: 'rgba(19,24,22,.96)', borderColor: 'var(--line)' }}>
              {one.kind === 'image' && (
                <>
                  <ToolChip onClick={() => variations(one)} title="Three new takes on this">Variations</ToolChip>
                  <ToolChip active={mode === 'lift'} onClick={() => setMode(mode === 'lift' ? 'select' : 'lift')} title="Tap anything in it to lift it off onto its own layer">
                    Lift
                  </ToolChip>
                  <ToolChip
                    active={mode === 'paint'}
                    onClick={() => {
                      setStrokes([])
                      setMode(mode === 'paint' ? 'select' : 'paint')
                    }}
                    title="Brush over a part; only that part can change"
                  >
                    Paint
                  </ToolChip>
                  <ToolChip onClick={() => cutout(one)} title="The subject on a real transparent background">Cut out</ToolChip>
                  <ToolChip onClick={() => splitIt(one)} title="Background, objects and text, each on its own layer">Split</ToolChip>
                  <ToolChip onClick={() => upscale(one, '4K')} title="Upscale to 4K">4K</ToolChip>
                  <ToolChip onClick={() => upscale(one, '8K')} title="Upscale to 8K (from a 2K image)">8K</ToolChip>
                  <ToolChip onClick={() => toSvg(one)} title="Rebuild as SVG with live, editable text">SVG</ToolChip>
                </>
              )}
              {one.kind === 'svg' && <SvgTools it={one} onChange={(svg) => setItems((list) => list.map((i) => (i.id === one.id ? { ...i, svg } : i)))} />}
              <a
                href={one.kind === 'svg' ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(one.svg ?? '')}` : one.url}
                download={one.kind === 'svg' ? 'design.svg' : undefined}
                target="_blank"
                rel="noreferrer"
                className="h-8 px-2.5 rounded-lg text-[13px] inline-flex items-center hover:bg-[var(--raise)]"
                style={{ color: 'var(--ink-2)' }}
                title="Open the full-size file"
              >
                ↗
              </a>
            </div>
            {mode === 'lift' && (
              <div className="text-[12px] px-2.5 py-1 rounded-md" style={{ background: 'rgba(19,24,22,.85)', color: 'var(--ink-2)' }}>
                Tap the thing to lift — the cup, the headline, the logo
              </div>
            )}
          </div>
        )}
      </div>

      {/* Make */}
      <div data-ui className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-[min(860px,calc(100%-24px))]">
        <div className="rounded-2xl border shadow-2xl p-2.5" style={{ background: 'rgba(19,24,22,.96)', borderColor: 'var(--line)' }}>
          {(refs.length > 0 || frame) && (
            <div className="flex items-center gap-1.5 mb-2 px-1 overflow-x-auto">
              {frame && (
                <span className="shrink-0 text-[12px] px-2 h-7 rounded-md inline-flex items-center border" style={{ borderColor: 'var(--magenta)', color: 'var(--ink)' }}>
                  Into: {frame.label}
                </span>
              )}
              {refs.map((r, i) => (
                <span key={r.id} className="shrink-0 flex items-center gap-1 rounded-md border pl-0.5 pr-1.5 h-7" style={{ borderColor: 'var(--line)' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumb(r.url!, 80)} alt="" className="w-6 h-6 object-cover rounded" />
                  <span className="text-[11.5px]" style={{ color: 'var(--ink-2)' }}>
                    Image {i + 1}
                  </span>
                </span>
              ))}
              {refs.length > 0 && (
                <span className="shrink-0 text-[11.5px]" style={{ color: 'var(--muted)' }}>
                  call them “Image 1”, “Image 2”… in your prompt
                </span>
              )}
            </div>
          )}
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                make()
              }
            }}
            rows={prompt.length > 160 ? 4 : 2}
            placeholder={refs.length ? 'What to make from the selected images…' : 'Describe anything. Select images on the board to use them as references.'}
            className="w-full resize-none bg-transparent outline-none text-[14.5px] leading-relaxed px-1.5"
          />
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            <Select value={effAspect} onChange={setAspect} disabled={!!frame} options={RATIOS} label="Shape" />
            {!frame && <Select value={String(count)} onChange={(v) => setCount(Number(v))} options={['1', '2', '3', '4']} label="How many" suffix="×" />}
            <Select value={size} onChange={(v) => setSize(v as '1K' | '2K')} options={['1K', '2K']} label="Size" />
            <Select value={thinking} onChange={(v) => setThinking(v as typeof thinking)} options={['minimal', 'medium', 'high']} label="Thinking" prefix="think " />
            <button
              type="button"
              onClick={() => setTransparent((t) => !t)}
              className="h-8 px-2.5 rounded-lg border text-[12.5px]"
              style={{ borderColor: transparent ? 'var(--cyan)' : 'var(--line)', color: transparent ? 'var(--cyan)' : 'var(--ink-2)' }}
              title="A real transparent background (stickers, logos, cut-outs)"
            >
              Transparent
            </button>
            <div className="flex-1" />
            <button
              type="button"
              onClick={sharpen}
              disabled={!prompt.trim() || sharpening}
              className="h-9 px-3 rounded-lg border text-[13px] disabled:opacity-50"
              style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }}
              title="Rewrite this the way an art director briefs a designer: exact type, crop, colors"
            >
              {sharpening ? 'Sharpening…' : 'Sharpen ✦'}
            </button>
            <button type="button" onClick={make} disabled={!prompt.trim()} className="h-9 px-5 rounded-lg text-[14px] font-semibold text-white disabled:opacity-50" style={{ background: 'var(--magenta)' }}>
              {frame ? 'Make it' : `Make ${count > 1 ? count : ''}`.trim()}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function ItemView({ it, k, selected, only, paint }: { it: Item; k: number; selected: boolean; only: boolean; paint: Stroke[] | null }) {
  const px = it.w * k * (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
  const tw = px <= 400 ? 400 : px <= 800 ? 800 : px <= 1600 ? 1600 : 2600
  const svgUrl = useSvgUrl(it.kind === 'svg' ? it.svg : undefined)
  return (
    <div data-item={it.id} className="absolute" style={{ left: it.x, top: it.y, width: it.w, height: it.h }}>
      {it.kind === 'frame' && (
        <>
          <div className="absolute inset-0" style={{ background: 'rgba(246,245,241,.05)', outline: `${1.5 / k}px dashed ${selected ? 'var(--magenta)' : 'rgba(180,194,187,.5)'}` }} />
          <div className="absolute left-0 whitespace-nowrap" style={{ top: -22 / k, fontSize: 12 / k, color: selected ? 'var(--magenta)' : 'var(--muted)' }}>
            {it.label}
          </div>
        </>
      )}
      {it.kind === 'image' && it.url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={thumb(it.url, tw)}
          alt={it.label ?? ''}
          draggable={false}
          className={`absolute inset-0 w-full h-full ${it.alpha ? '' : 'shadow-[0_8px_24px_rgba(0,0,0,.35)]'}`}
          style={it.alpha ? { filter: 'drop-shadow(0 6px 14px rgba(0,0,0,.35))' } : undefined}
        />
      )}
      {it.kind === 'svg' && svgUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={svgUrl} alt="" draggable={false} className="absolute inset-0 w-full h-full bg-white shadow-[0_8px_24px_rgba(0,0,0,.35)]" />
      )}
      {it.pending && <Pending label={it.pending.label} at={it.pending.at} k={k} />}
      {paint && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${it.w} ${it.h}`} preserveAspectRatio="none">
          {paint.map((s, i) => (
            <polyline key={i} points={s.pts.map(([x, y]) => `${x * it.w},${y * it.h}`).join(' ')} fill="none" stroke="rgba(229,0,126,.45)" strokeWidth={s.r * it.w} strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </svg>
      )}
      {selected && it.kind !== 'frame' && <div className="absolute inset-0 pointer-events-none" style={{ outline: `${2 / k}px solid var(--magenta)`, outlineOffset: 2 / k }} />}
      {selected && only && !it.pending && (
        <div
          data-handle={it.id}
          className="absolute rounded-full cursor-nwse-resize"
          style={{ right: -7 / k, bottom: -7 / k, width: 14 / k, height: 14 / k, background: 'var(--paper)', border: `${2 / k}px solid var(--magenta)` }}
        />
      )}
      {it.label && it.kind !== 'frame' && k > 0.35 && (
        <div className="absolute left-0 right-0 truncate pointer-events-none" style={{ top: it.h + 6 / k, fontSize: 11.5 / k, color: selected ? 'var(--ink-2)' : 'var(--muted)' }}>
          {it.label}
        </div>
      )}
    </div>
  )
}

function Pending({ label, at, k }: { label: string; at: number; k: number }) {
  const [s, setS] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setS(Math.round((Date.now() - at) / 1000)), 1000)
    return () => clearInterval(t)
  }, [at])
  return (
    <div className="absolute inset-0 overflow-hidden rounded-sm flex items-center justify-center" style={{ background: 'rgba(34,43,39,.85)', outline: `${1 / k}px solid var(--line)` }}>
      <div className="layers-scan" />
      <span style={{ fontSize: 13 / k, color: 'var(--ink-2)' }}>
        {label}… {s}s
      </span>
    </div>
  )
}

function EmptyHint({ onPick }: { onPick: (p: string) => void }) {
  return (
    <div data-ui className="absolute inset-0 flex items-center justify-center pointer-events-none pb-40">
      <div className="max-w-[560px] text-center px-6 pointer-events-auto">
        <h1 className="text-[28px] font-semibold tracking-tight">A blank board.</h1>
        <p className="mt-3 text-[14.5px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
          Describe something below, or drop in your logo, a product photo, a design you love. Select images to make from them; tap one to change it, lift a thing off
          it, paint over part of it, split it, or take it to 8K. Everything lands next to what it came from.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" onClick={() => onPick(e)} className="text-left text-[13px] rounded-xl border px-3.5 py-2.5 hover:border-[var(--magenta)]" style={{ borderColor: 'var(--line)', color: 'var(--ink-2)', background: 'var(--chrome-2)' }}>
              {e}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Edit the words of a live-type SVG right on the board. */
function SvgTools({ it, onChange }: { it: Item; onChange: (svg: string) => void }) {
  const [open, setOpen] = useState(false)
  const texts = useMemo(() => {
    if (!open || !it.svg) return []
    const doc = new DOMParser().parseFromString(it.svg, 'image/svg+xml')
    return Array.from(doc.querySelectorAll('text')).map((t, i) => ({ i, text: t.textContent ?? '' }))
  }, [open, it.svg])
  const set = (index: number, value: string) => {
    if (!it.svg) return
    const doc = new DOMParser().parseFromString(it.svg, 'image/svg+xml')
    const el = doc.querySelectorAll('text')[index]
    if (!el) return
    const spans = el.querySelectorAll('tspan')
    if (spans.length) {
      spans[0].textContent = value
      for (let s = 1; s < spans.length; s++) spans[s].textContent = ''
    } else el.textContent = value
    onChange(new XMLSerializer().serializeToString(doc))
  }
  return (
    <div className="relative">
      <ToolChip active={open} onClick={() => setOpen((o) => !o)} title="Every word is live text: edit it without redrawing anything">
        Edit words
      </ToolChip>
      {open && (
        <div className="absolute top-10 left-0 w-[320px] rounded-xl border p-2 shadow-2xl flex flex-col gap-1.5 max-h-[50vh] overflow-y-auto" style={{ background: 'var(--chrome)', borderColor: 'var(--line)' }}>
          {texts.length === 0 && (
            <span className="text-[12.5px] p-1" style={{ color: 'var(--muted)' }}>
              No text found in this SVG.
            </span>
          )}
          {texts.map((t) => (
            <input
              key={t.i}
              defaultValue={t.text}
              onBlur={(e) => e.target.value !== t.text && set(t.i, e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              className="h-8 rounded-lg border px-2 text-[13px] outline-none"
              style={{ background: 'var(--chrome-2)', borderColor: 'var(--line)' }}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function BarButton({ children, onClick, title }: { children: React.ReactNode; onClick: () => void; title: string }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} className="h-8 min-w-8 px-2 rounded-lg text-[13px] hover:bg-[var(--raise)]" style={{ color: 'var(--ink-2)' }}>
      {children}
    </button>
  )
}

function ToolChip({ children, onClick, title, active, strong }: { children: React.ReactNode; onClick: () => void; title: string; active?: boolean; strong?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="h-8 px-2.5 rounded-lg text-[13px] whitespace-nowrap"
      style={{ background: active || strong ? 'var(--magenta)' : 'transparent', color: active || strong ? 'white' : 'var(--ink-2)' }}
    >
      {children}
    </button>
  )
}

function Select({
  value,
  onChange,
  options,
  label,
  disabled,
  prefix = '',
  suffix = '',
}: {
  value: string
  onChange: (v: string) => void
  options: string[]
  label: string
  disabled?: boolean
  prefix?: string
  suffix?: string
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="h-8 rounded-lg border px-1.5 text-[12.5px] outline-none disabled:opacity-60"
      style={{ background: 'var(--chrome-2)', borderColor: 'var(--line)', color: 'var(--ink-2)' }}
    >
      {options.map((o) => (
        <option key={o} value={o}>
          {prefix}
          {o}
          {suffix}
        </option>
      ))}
    </select>
  )
}

/** Paint strokes as a hard mask at the image's own size: white may change, black may not. */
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
