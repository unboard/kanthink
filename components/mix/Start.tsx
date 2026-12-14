'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Camera, Check, Globe, Images, Store, X } from 'lucide-react'
import { sized } from '@/lib/mix/browser'
import { FORMATS, formatOf, type Format } from '@/lib/mix/formats'
import type { MixProject } from '@/lib/mix/types'
import type { PrintBrand } from '@/lib/print/types'
import { FORMS, FORM_SIZE, formFor } from './forms'
import { PixelCloud, type Shape } from './pixels'
import { FormatPick, Sheet } from './Sheet'

/**
 * The way in: a cloud of pixels that listens, a box to write in, and the three things that
 * can go in with the words. Left alone, the cloud drifts and turns into one idea after
 * another. Once there are words it turns into what they're about, and a picture or a logo
 * put in shows up in it too.
 */

type Pic = { id: string; url: string; w: number; h: number; alpha: boolean; logo?: boolean }
const IDEAS = FORMS.flatMap((f, i) => (f.say ? [i] : []))
/** Shown for the pieces it would pick by itself. */
const USUAL = ['flyer-letter', 'postcard-6x4', 'social-square'].map(formatOf).filter((f): f is Format => !!f)

const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => ok(img)
    img.onerror = no
    img.src = src
  })

export function Start({
  text,
  setText,
  site,
  setSite,
  brand,
  brands,
  chooseBrand,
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
  others,
  addToOther,
  cost,
}: {
  text: string
  setText: (v: string) => void
  site: string
  setSite: (v: string) => void
  brand: PrintBrand | null
  brands: PrintBrand[]
  chooseBrand: (b: PrintBrand | null) => void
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
  go: () => void
  others: MixProject[]
  addToOther: (o: MixProject) => void
  cost: string
}) {
  const [sheet, setSheet] = useState<'business' | 'pictures' | 'pieces' | null>(null)
  const [off, setOff] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const set = !!(text.trim() || site.trim() || attached.length || brand) && !uploading && ready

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
  const cloud = useRef<PixelCloud | null>(null)
  const sprite = useRef<HTMLImageElement | null>(null)
  const still = useRef(false)
  const [up, setUp] = useState(false)
  /** The idea it's on. */
  const [idea, setIdea] = useState(() => (Math.random() * IDEAS.length) | 0)
  /** Something they just did, shown for a few seconds before it goes back to the words. */
  const [moment, setMoment] = useState<Shape | null>(null)
  const about = useMemo(() => formFor(text), [text])
  const mine = !!text.trim()

  useEffect(() => {
    let gone = false
    still.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const box = new ResizeObserver(() => {
      const m = main.current?.getBoundingClientRect()
      const a = air.current?.getBoundingClientRect()
      if (m && a) cloud.current?.fit(m.width, m.height, { x: a.left - m.left, y: a.top - m.top, w: a.width, h: a.height })
    })
    load('/mix/forms.webp')
      .then((img) => {
        if (gone || !canvas.current) return
        sprite.current = img
        cloud.current = new PixelCloud(canvas.current, { img, x: 0, y: 0, w: img.width, h: img.height }, still.current)
        box.observe(main.current!)
        box.observe(air.current!)
        setUp(true)
      })
      // Without it there's still a box to write in.
      .catch(() => {})
    return () => {
      gone = true
      box.disconnect()
      cloud.current?.stop()
      cloud.current = null
    }
  }, [])

  const form = useCallback((i: number): Shape | null => {
    const img = sprite.current
    return img && i >= 0 ? { img, x: (i % 8) * FORM_SIZE, y: Math.floor(i / 8) * FORM_SIZE, w: FORM_SIZE, h: FORM_SIZE } : null
  }, [])

  // What it's being right now. It never holds still for long.
  useEffect(() => {
    const c = cloud.current
    if (!up || !c || off) return
    if (moment) {
      c.show(moment)
      const t = setTimeout(() => setMoment(null), 4200)
      return () => clearTimeout(t)
    }
    if (still.current) return c.show(form(mine ? about : IDEAS[idea]))
    const timers: ReturnType<typeof setTimeout>[] = []
    const after = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms))
    if (mine) {
      const again = () => {
        c.show(form(about))
        after(11000, () => {
          c.show(null)
          after(1500, again)
        })
      }
      again()
    } else {
      c.show(null)
      after(1500, () => c.show(form(IDEAS[idea])))
      after(7200, () => setIdea((i) => (i + 1 + ((Math.random() * (IDEAS.length - 2)) | 0)) % IDEAS.length))
    }
    return () => timers.forEach(clearTimeout)
  }, [up, mine, about, idea, moment, off, form])

  useEffect(() => cloud.current?.churn(uploading), [uploading, up])

  // A picture put in, or a business picked, turns up in the cloud.
  const newest = attached[attached.length - 1]?.url
  const logo = brand?.data.logo?.url
  const seen = useRef<{ pic?: string; logo?: string } | null>(null)
  useEffect(() => {
    if (!up) return
    const was = seen.current
    seen.current = { pic: newest, logo }
    // Not for what was already there when the page opened.
    const src = !was ? null : newest && newest !== was.pic ? newest : logo && logo !== was.logo ? logo : null
    if (!src) return
    let gone = false
    load(sized(src, 300))
      .then((img) => !gone && setMoment({ img, x: 0, y: 0, w: img.naturalWidth || 300, h: img.naturalHeight || 300, flat: true }))
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [newest, logo, up])

  const write = (v: string) => {
    if (!still.current) cloud.current?.nudge(0.55)
    setText(v)
  }
  const use = () => {
    if (mine) return cloud.current?.nudge(still.current ? 0 : 2.4)
    setText(FORMS[IDEAS[idea]].say!)
    if (!still.current) cloud.current?.nudge(1.6)
  }
  const start = () => {
    if (signedOut) return signIn()
    if (!set || off) return
    field.current?.blur()
    if (still.current || !cloud.current) return go()
    setOff(true)
    cloud.current.leave()
    setTimeout(go, 620)
  }
  const reach = (e: React.PointerEvent) => {
    const m = main.current!.getBoundingClientRect()
    cloud.current?.touch({ x: e.clientX - m.left, y: e.clientY - m.top })
  }

  const made = wanted.map(formatOf).filter((f): f is Format => !!f)
  const address = site.trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')
  const started = others.filter((o) => o.plan).slice(0, 8)

  return (
    <main
      ref={main}
      className={`mix-start${off ? ' is-off' : ''}${kb ? ' is-typing' : ''}`}
      style={kb ?? undefined}
      onPointerMove={reach}
      onPointerDown={reach}
      onPointerUp={(e) => e.pointerType !== 'mouse' && cloud.current?.touch(null)}
      onPointerCancel={() => cloud.current?.touch(null)}
      onPointerLeave={() => cloud.current?.touch(null)}
    >
      <h1 className="sr-only">Start a mix</h1>
      <canvas ref={canvas} className={`mix-pixels${up ? ' is-up' : ''}`} aria-hidden />
      <div ref={air} className="mix-air" onClick={use} aria-hidden />

      <div className="mix-desk">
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
            placeholder={FORMS[IDEAS[idea]].say}
          />
          <span className="flex items-center gap-2">
            {!mine && (
              <button type="button" className="mix-idea" onMouseDown={(e) => e.preventDefault()} onClick={use}>
                Use this idea
              </button>
            )}
            <span className="flex-1" />
            {!signedOut && <small>{uploading ? 'Adding your picture' : cost}</small>}
            <button type="button" className="mix-start-go" disabled={!signedOut && !set} onMouseDown={(e) => e.preventDefault()} onClick={start}>
              {signedOut ? 'Sign in to start' : 'Mix it'}
              {!signedOut && <ArrowUp size={18} strokeWidth={2.4} aria-hidden />}
            </button>
          </span>
        </label>

        <div className="mix-cards" role="group" aria-label="What goes in with it">
          <button type="button" className="mix-card" onClick={() => setSheet('business')}>
            <span className="mix-card-show" aria-hidden>
              {brand?.data.logo ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={sized(brand.data.logo.url, 200)} alt="" className="mix-card-logo" />
              ) : brand?.data.colors.length ? (
                <span className="flex -space-x-2">
                  {brand.data.colors.slice(0, 4).map((c) => (
                    <span key={c.hex} className="h-7 w-7 rounded-full border-2 border-white" style={{ background: c.hex }} />
                  ))}
                </span>
              ) : address ? (
                <Globe size={24} />
              ) : (
                <Store size={24} />
              )}
            </span>
            <span className="min-w-0">
              <b>Business</b>
              <small>{brand?.name ?? (address || 'Add yours')}</small>
            </span>
          </button>
          <button type="button" className="mix-card" onClick={() => setSheet('pictures')}>
            <span className="mix-card-show" aria-hidden>
              {attached.length ? (
                <span className="flex -space-x-4">
                  {attached.slice(-2).map((a, i) => (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img key={a.id} src={sized(a.url, 160)} alt="" className="mix-card-pic" style={{ rotate: `${i ? 5 : -6}deg` }} />
                  ))}
                </span>
              ) : (
                <Camera size={24} />
              )}
            </span>
            <span className="min-w-0">
              <b>Pictures</b>
              <small>{attached.length ? `${attached.length} going in` : tray.length ? `${tray.length} to pick from` : 'Add some'}</small>
            </span>
          </button>
          <button type="button" className="mix-card" onClick={() => setSheet('pieces')}>
            <span className="mix-card-show gap-1" aria-hidden>
              {(made.length ? made.slice(-3) : USUAL).map((f) => {
                const k = 27 / Math.max(f.trim.w, f.trim.h)
                return <span key={f.key} className="mix-card-shape" data-on={made.length > 0 || undefined} style={{ width: Math.max(6, f.trim.w * k), height: Math.max(6, f.trim.h * k), borderRadius: f.spec?.guide?.kind === 'circle' ? '50%' : 2 }} />
              })}
            </span>
            <span className="min-w-0">
              <b>Designs</b>
              <small>{made.length === 1 ? made[0].name : made.length ? `${made.length} picked` : 'Best fit'}</small>
            </span>
          </button>
        </div>
      </div>

      {sheet === 'business' && (
        <Sheet title="Your business" onClose={() => setSheet(null)}>
          {brands.length > 0 && (
            <div className="grid gap-1 -mx-2">
              {brands.slice(0, 8).map((b) => {
                const on = brand?.id === b.id && !address
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={on}
                    className="mix-row flex items-center gap-3 min-h-[58px] px-3 rounded-2xl text-left"
                    onClick={() => {
                      setSite('')
                      chooseBrand(on ? null : b)
                    }}
                  >
                    <span className="flex -space-x-2 w-[60px] shrink-0 items-center" aria-hidden>
                      {b.data.logo ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={sized(b.data.logo.url, 160)} alt="" className="h-10 w-[60px] object-contain" />
                      ) : (
                        b.data.colors.slice(0, 4).map((c) => <span key={c.hex} className="h-6 w-6 rounded-full border-2 border-white" style={{ background: c.hex }} />)
                      )}
                    </span>
                    <span className="flex-1 min-w-0 truncate font-semibold text-[16px]">{b.name}</span>
                    {on && <Check size={20} aria-hidden />}
                  </button>
                )
              })}
            </div>
          )}
          <form
            className="grid gap-2.5"
            onSubmit={(e) => {
              e.preventDefault()
              setSheet(null)
            }}
          >
            <label className="grid gap-1.5 text-[15px] font-semibold">
              {brands.length ? 'Or read another website' : 'Read it from a website'}
              <input
                value={site}
                onChange={(e) => {
                  setSite(e.target.value.slice(0, 300))
                  if (e.target.value.trim() && brand) chooseBrand(null)
                }}
                type="text"
                inputMode="url"
                enterKeyHint="done"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="yourshop.com"
                className="mix-field font-normal"
              />
            </label>
            <p className="text-[14.5px] leading-snug" style={{ color: 'var(--soft)' }}>
              Picks up the logo, colors, phone number and photos, and remembers them for next time. No website? Skip this and add a logo later.
            </p>
            <button type="submit" className="mix-go mt-1">
              Done
            </button>
          </form>
        </Sheet>
      )}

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
          {attached.length > 0 && !text.trim() && !address && started.length > 0 && (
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
          {(['Print', 'Social', 'Ads'] as const).map((g) => (
            <div key={g}>
              <h3 className="text-[15px] font-semibold mb-1">{g}</h3>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1 -mx-1">
                {FORMATS.filter((f) => f.group === g).map((f) => (
                  <FormatPick key={f.key} format={f} on={wanted.includes(f.key)} onPick={() => setWanted((w) => (w.includes(f.key) ? w.filter((k) => k !== f.key) : [...w, f.key].slice(-8)))} />
                ))}
              </div>
            </div>
          ))}
          <button type="button" className="mix-go mix-sheet-foot" onClick={() => setSheet(null)}>
            {made.length ? 'Done' : 'Pick for me'}
          </button>
        </Sheet>
      )}
    </main>
  )
}
