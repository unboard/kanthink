'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Camera, Check, Images, LayoutTemplate, Palette, X } from 'lucide-react'
import { sized } from '@/lib/mix/browser'
import { formatOf, type Format } from '@/lib/mix/formats'
import { occasions } from '@/lib/mix/occasions'
import { offer, tintIn, type Tint } from '@/lib/mix/tint'
import type { MixProject } from '@/lib/mix/types'
import type { PrintBrand } from '@/lib/print/types'
import { Colors, Dots } from './Colors'
import { Flock } from './flock'
import { IDEAS } from './ideas'
import { Formats, Sheet } from './Sheet'
import { Shelf } from './Shelf'

/**
 * Home, for one business at a time: a flock of pixels in its colors, a box to say what's
 * next in, what's coming up on the calendar, and everything it has made so far.
 */

type Pic = { id: string; url: string; w: number; h: number; alpha: boolean; logo?: boolean }

const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => ok(img)
    img.onerror = no
    img.src = src
  })

/** The few colors a picture is mostly made of, strongest first. */
function colorsOf(img: HTMLImageElement): string[] {
  const c = document.createElement('canvas')
  c.width = c.height = 40
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0, 40, 40)
  const d = g.getImageData(0, 0, 40, 40).data
  const bins = new Map<number, number[]>()
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue
    const key = ((d[i] >> 5) << 6) | ((d[i + 1] >> 5) << 3) | (d[i + 2] >> 5)
    const b = bins.get(key) ?? [0, 0, 0, 0]
    const vivid = 1 + (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 60
    bins.set(key, [b[0] + d[i] * vivid, b[1] + d[i + 1] * vivid, b[2] + d[i + 2] * vivid, b[3] + vivid])
  }
  return [...bins.values()]
    .sort((a, b) => b[3] - a[3])
    .slice(0, 7)
    .map((b) => '#' + [0, 1, 2].map((i) => Math.round(b[i] / b[3]).toString(16).padStart(2, '0')).join(''))
}

export function Start({
  text,
  setText,
  brand,
  reading,
  tray,
  attached,
  setAttached,
  forget,
  uploading,
  pictures,
  wanted,
  setWanted,
  signedOut,
  signIn,
  ready,
  go,
  mixes,
  openMix,
  removeMix,
  addToOther,
  cost,
}: {
  text: string
  setText: (v: string) => void
  brand: PrintBrand | null
  /** The website being read right now. */
  reading: string | null
  /** Everything there is to choose from: just added, and collected earlier. */
  tray: Pic[]
  /** The ones going in. */
  attached: Pic[]
  setAttached: React.Dispatch<React.SetStateAction<Pic[]>>
  forget: (p: Pic) => void
  uploading: boolean
  pictures: (e: React.ChangeEvent<HTMLInputElement>) => void
  wanted: string[]
  setWanted: React.Dispatch<React.SetStateAction<string[]>>
  signedOut: boolean
  signIn: () => void
  ready: boolean
  /** Off to the making, in the colors the flock was flying. */
  go: (colors: string[], tint: Tint | null) => void
  /** This business's first, then the rest. */
  mixes: MixProject[]
  openMix: (m: MixProject) => void
  removeMix: (m: MixProject) => void
  addToOther: (o: MixProject) => void
  cost: string
}) {
  const [sheet, setSheet] = useState<'pictures' | 'pieces' | 'colors' | null>(null)
  const coloring = sheet === 'colors'
  const [off, setOff] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  // Its own colors, unless the words ask for others or somebody picks. Picking settles it.
  const [picked, setPicked] = useState<Tint | null | undefined>(undefined)
  const said = tintIn(text)
  const tint = picked === undefined ? said : picked
  const hexes = brand?.data.colors.map((c) => c.hex) ?? []
  const set = !!(text.trim() || attached.length || brand) && !uploading && !reading && ready

  // A keyboard leaves about half a phone: the cloud and the box share what's left.
  const [kb, setKb] = useState<{ top: number; height: number } | null>(null)
  useEffect(() => {
    const v = window.visualViewport
    if (!v) return
    const read = () => setKb(document.activeElement === field.current && window.innerHeight - v.height > 120 ? { top: v.offsetTop, height: v.height } : null)
    v.addEventListener('resize', read)
    v.addEventListener('scroll', read)
    return () => {
      v.removeEventListener('resize', read)
      v.removeEventListener('scroll', read)
    }
  }, [])
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) field.current?.focus()
  }, [])

  const main = useRef<HTMLElement>(null)
  const air = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const flock = useRef<Flock | null>(null)
  const still = useRef(false)
  const [up, setUp] = useState(false)
  const [idea, setIdea] = useState(() => (Math.random() * IDEAS.length) | 0)
  const [soon] = useState(() => occasions())
  const mine = !!text.trim()

  useEffect(() => {
    still.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let f: Flock
    try {
      f = flock.current = new Flock(canvas.current!, still.current)
    } catch (e) {
      // Without it there's still everything else.
      return console.error('[mix]', e)
    }
    const box = new ResizeObserver(() => {
      const m = main.current?.getBoundingClientRect()
      const a = air.current?.getBoundingClientRect()
      if (m && a) f.fit(m.width, m.height, { x: a.left - m.left, y: a.top - m.top, w: a.width, h: a.height })
      setUp(true)
    })
    box.observe(main.current!)
    box.observe(air.current!)
    return () => {
      box.disconnect()
      f.stop()
      flock.current = null
    }
  }, [])

  // It flies in the colors of whatever was brought last: a picture, or the business.
  const newest = attached[attached.length - 1]?.url
  const feathers = (tint?.hexes ?? hexes).join()
  const tinted = !!tint
  useEffect(() => {
    if (!up) return
    const own = feathers ? feathers.split(',') : null
    if (!newest || tinted) return flock.current?.colors(own)
    let gone = false
    load(sized(newest, 160))
      .then((img) => !gone && flock.current?.colors(colorsOf(img)))
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [newest, feathers, tinted, up])
  useEffect(() => flock.current?.churn(uploading || !!reading), [uploading, reading, up])

  useEffect(() => {
    if (mine || brand) return
    const t = setInterval(() => setIdea((i) => (i + 1) % IDEAS.length), 6500)
    return () => clearInterval(t)
  }, [mine, brand])

  const write = (v: string) => {
    flock.current?.nudge()
    setText(v)
  }
  const fill = (v: string) => {
    flock.current?.nudge(4)
    setText(v)
    const f = field.current
    if (!f) return
    f.focus()
    requestAnimationFrame(() => f.setSelectionRange(v.length, v.length))
  }
  const start = () => {
    if (signedOut) return signIn()
    if (!set || off) return
    field.current?.blur()
    const colors = tint?.hexes ?? flock.current?.feathers ?? hexes
    if (still.current || !flock.current) return go(colors, tint)
    setOff(true)
    flock.current.leave()
    setTimeout(() => go(colors, tint), 620)
  }
  const reach = (e: React.PointerEvent) => {
    const m = main.current!.getBoundingClientRect()
    flock.current?.touch({ x: e.clientX - m.left, y: e.clientY - m.top })
  }

  const made = wanted.map(formatOf).filter((f): f is Format => !!f)
  const started = mixes.filter((o) => o.plan).slice(0, 8)

  return (
    <main
      ref={main}
      className={`mix-start${off ? ' is-off' : ''}${kb ? ' is-typing' : ''}`}
      style={kb ?? undefined}
      onPointerMove={reach}
      onPointerDown={reach}
      onPointerUp={(e) => e.pointerType !== 'mouse' && flock.current?.touch(null)}
      onPointerCancel={() => flock.current?.touch(null)}
      onPointerLeave={() => flock.current?.touch(null)}
    >
      <canvas ref={canvas} className={`mix-pixels${up ? ' is-up' : ''}`} aria-hidden />
      <div ref={air} className="mix-air" aria-hidden />

      {coloring && (
        <Colors
          tint={tint}
          own={{ name: hexes.length ? `${brand!.name}’s colors` : 'Pick for me', hexes: hexes.length ? hexes : ['#1f6f8b', '#f2b233', '#e5484d'] }}
          words={text}
          said={[said, offer(text)].filter((t): t is Tint => !!t)}
          pick={(t) => {
            flock.current?.nudge(3)
            setPicked(t)
          }}
          onClose={() => setSheet(null)}
        />
      )}
      <div className="mix-desk" hidden={coloring}>
        <h1>{brand ? `What’s next for ${brand.name}?` : 'What are we making?'}</h1>
        <label className="mix-ask">
          <textarea
            ref={field}
            value={text}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                start()
              }
            }}
            rows={2}
            enterKeyHint="go"
            aria-label="What the designs are for"
            placeholder={brand ? 'A sale, an event, a new season, a thank-you…' : IDEAS[idea]}
          />
          <span className="flex items-center gap-1.5">
            <button type="button" className="mix-add" onClick={() => setSheet('pictures')} aria-label={attached.length ? `Pictures, ${attached.length} going in` : 'Add pictures'}>
              {attached.length ? (
                <span className="flex -space-x-3" aria-hidden>
                  {attached.slice(-3).map((a) => (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img key={a.id} src={sized(a.url, 120)} alt="" />
                  ))}
                </span>
              ) : (
                <Images size={19} aria-hidden />
              )}
              <span className="mix-add-name">Pictures</span>
            </button>
            <button type="button" className="mix-add" onClick={() => setSheet('pieces')} aria-label={made.length ? `Designs, ${made.length} picked` : 'Pick what to make'}>
              <LayoutTemplate size={19} aria-hidden />
              <span className={made.length ? '' : 'mix-add-name'}>{made.length === 1 ? made[0].name : made.length ? `${made.length} designs` : 'Designs'}</span>
            </button>
            <button type="button" className="mix-add" onClick={() => setSheet('colors')} aria-label={`Colors: ${tint?.name ?? brand?.name ?? 'picked for you'}`}>
              {tint || hexes.length ? <Dots hexes={tint?.hexes ?? hexes} /> : <Palette size={19} aria-hidden />}
              <span className="mix-add-name">{tint?.name ?? 'Colors'}</span>
            </button>
            <span className="flex-1" />
            {!signedOut && <small>{uploading ? 'Adding' : <><span className="mix-add-name">About </span>{cost}</>}</small>}
            <button type="button" className="mix-start-go" disabled={!signedOut && !set} onMouseDown={(e) => e.preventDefault()} onClick={start}>
              {signedOut ? 'Sign in to start' : 'Mix it'}
              {!signedOut && <ArrowUp size={18} strokeWidth={2.4} aria-hidden />}
            </button>
          </span>
        </label>
        <div className="mix-soon" role="group" aria-label="Ideas to start from">
          {!brand && !mine && (
            <button type="button" onClick={() => fill(IDEAS[idea])}>
              Use this idea
            </button>
          )}
          {soon.map((o) => (
            <button key={o.name} type="button" onClick={() => fill(o.say(!!brand))}>
              {o.name}
            </button>
          ))}
        </div>
      </div>
      {mixes.length > 0 && !coloring && <Shelf mixes={mixes} open={openMix} remove={removeMix} />}

      {sheet === 'pictures' && (
        <Sheet title="Pictures" onClose={() => setSheet(null)}>
          <p className="text-[15px] leading-snug -mt-1" style={{ color: 'var(--soft)' }}>
            Your work, your shop, or anything that caught your eye: a wall, a menu, somebody’s flyer. The mix takes its look and ingredients from them.
          </p>
          <div className="flex gap-2">
            <label className="mix-go is-quiet flex-1 mix-camera">
              <Camera size={19} aria-hidden /> Take one
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={pictures} />
            </label>
            <label className="mix-go is-quiet flex-1">
              <Images size={19} aria-hidden /> Choose
              <input type="file" accept="image/*" multiple className="sr-only" onChange={pictures} />
            </label>
          </div>
          {(tray.length > 0 || uploading) && (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
              {uploading && <div className="mix-pic !grid place-items-center text-[14px]">Adding…</div>}
              {tray.slice(0, 24).map((a) => {
                const on = attached.some((x) => x.id === a.id)
                return (
                  <div key={a.id} className="relative">
                    <button
                      type="button"
                      className="mix-pic"
                      aria-pressed={on}
                      aria-label={on ? 'Going in. Tap to leave it out' : 'Put this picture in'}
                      onClick={() => setAttached((l) => (on ? l.filter((x) => x.id !== a.id) : [...l, a].slice(-6)))}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={sized(a.url, 300)} alt="" style={{ objectFit: a.alpha ? 'contain' : 'cover' }} />
                      {on && <Check size={17} aria-hidden />}
                    </button>
                    <button type="button" className="mix-pic-x" aria-label="Delete this picture" title="Delete" onClick={() => forget(a)}>
                      <X size={14} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          {attached.length > 0 && !text.trim() && started.length > 0 && (
            <div className="grid gap-1.5">
              <p className="text-[15px] font-semibold">Or take {attached.length > 1 ? 'these' : 'this'} to a mix you’ve started</p>
              <div className="flex gap-2 overflow-x-auto -mx-5 px-5 pb-1" style={{ scrollbarWidth: 'none' }}>
                {started.map((o) => (
                  <button key={o.id} type="button" disabled={uploading} className="mix-chip" onClick={() => addToOther(o)}>
                    {o.plan!.title}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button type="button" className="mix-go" disabled={uploading} onClick={() => setSheet(null)}>
            {attached.length ? `Put ${attached.length === 1 ? 'it' : `all ${attached.length}`} in` : 'Done'}
          </button>
        </Sheet>
      )}

      {sheet === 'pieces' && (
        <Sheet title="What to make" onClose={() => setSheet(null)}>
          <p className="text-[15px] leading-snug -mt-1" style={{ color: 'var(--soft)' }}>
            {!made.length ? 'Pick what you need, or leave it and get four that suit the job.' : made.length < 4 ? `Plus ${4 - made.length} more that suit the job.` : 'You can always make more after.'}
          </p>
          <Formats on={wanted} onPick={(key) => setWanted((w) => (w.includes(key) ? w.filter((k) => k !== key) : [...w, key].slice(-8)))} />
          <button type="button" className="mix-go mix-sheet-foot" onClick={() => setSheet(null)}>
            {made.length ? 'Done' : 'Pick for me'}
          </button>
        </Sheet>
      )}
    </main>
  )
}
