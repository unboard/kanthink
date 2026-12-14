'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, Check, Globe, Images, LayoutGrid, Store, X } from 'lucide-react'
import { sized } from '@/lib/mix/browser'
import { FORMATS, formatOf, type Format } from '@/lib/mix/formats'
import type { MixProject } from '@/lib/mix/types'
import type { PrintBrand } from '@/lib/print/types'
import { FormatPick, Sheet } from './Sheet'

/**
 * The way in. One golden ticket to write on, whose stub tears off to start. What can go in
 * with the words (a business, pictures, which pieces) sits under it as three things to drop
 * in, each showing what's already there. The treats floating about are the examples.
 */

type Pic = { id: string; url: string; w: number; h: number; alpha: boolean; logo?: boolean }
type Spot = [x: number, y: number, size: number, turn: number]

/** Where each floats: on a phone, in the band over the ticket; on a laptop, all around it. Middles, in percent. */
const TREATS: { file: string; name: string; say: string; phone?: Spot; desk: Spot }[] = [
  { file: 'cupcake', name: 'Bakery', say: 'Grand opening for our bakery. Free cupcake with every coffee, Saturday 7am to noon.', phone: [13, 27, 88, -8], desk: [12, 19, 150, -9] },
  { file: 'washer', name: 'Pressure washing', say: 'Pressure washing. Spring special, 15% off driveways and decks.', phone: [39, 22, 84, 6], desk: [33, 12, 124, 5] },
  { file: 'soccer', name: 'Soccer camp', say: 'Summer soccer camp for kids ages 6 to 12. Sign up by June 1.', desk: [52, 9, 92, 8] },
  { file: 'taco', name: 'Taco truck', say: 'Our taco truck is at the park every Friday night, 5 to 9.', phone: [66, 27, 92, 10], desk: [71, 13, 138, 9] },
  { file: 'dog', name: 'Dog grooming', say: 'Dog grooming. New customers get half off the first bath.', phone: [90, 25, 88, 5], desk: [90, 21, 156, 6] },
  { file: 'roller', name: 'House painting', say: 'Interior house painting with free estimates.', desk: [5, 49, 118, -12] },
  { file: 'lantern', name: 'Holiday market', say: 'Downtown holiday market, the first weekend of December.', phone: [9, 76, 84, 6], desk: [16, 78, 132, 7] },
  { file: 'guitar', name: 'Live music', say: 'Live music on the patio every Thursday at 7.', desk: [95, 53, 126, 14] },
  { file: 'duck', name: 'Swim lessons', say: 'Swim lessons at the city pool, ages 4 to 10. Cheerful, for parents.', phone: [35, 74, 88, -6], desk: [85, 80, 146, -5] },
  { file: 'key', name: 'Open house', say: 'Open house this Sunday from 1 to 3.', phone: [63, 78, 80, 8], desk: [30, 91, 108, -8] },
  { file: 'cone', name: 'Ice cream social', say: 'Ice cream social for our school, Friday after the last bell.', phone: [89, 73, 94, 12], desk: [69, 91, 124, 10] },
  { file: 'megaphone', name: 'Fundraiser', say: 'A 5K fundraiser for the fire department. Run it or walk it.', desk: [50, 91, 98, -6] },
]

const candy = (c: string) => ({ '--candy': `var(--${c})` }) as React.CSSProperties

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
  const [torn, setTorn] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const set = !!(text.trim() || site.trim() || attached.length || brand) && !uploading && ready

  // A keyboard leaves about half a phone, so the ticket gets all of it.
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

  const tear = () => {
    if (signedOut) return signIn()
    if (!set || torn) return
    field.current?.blur()
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return go()
    setTorn(true)
    setTimeout(go, 620)
  }
  const tap = (say: string, el: HTMLElement) => {
    // Never over something they wrote themselves.
    if (!text.trim() || TREATS.some((t) => t.say === text)) setText(say)
    el.firstElementChild?.animate(
      [{ transform: 'none' }, { transform: 'scale(1.22) rotate(-9deg)' }, { transform: 'scale(.94) rotate(5deg)' }, { transform: 'none' }],
      { duration: 480, easing: 'cubic-bezier(.3,.7,.3,1)' },
    )
  }

  const made = wanted.map(formatOf).filter((f): f is Format => !!f)
  const address = site.trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')
  const started = others.filter((o) => o.plan).slice(0, 8)

  return (
    <main className={`mix-start${torn ? ' is-torn' : ''}${kb ? ' is-typing' : ''}`} style={kb ?? undefined}>
      <div className="mix-treats">
        {TREATS.map((t, i) => (
          <button
            key={t.file}
            type="button"
            aria-label={`Example: ${t.name}`}
            title={t.name}
            className={`mix-treat${t.phone ? '' : ' is-wide'}`}
            style={{ '--px': t.phone?.[0], '--py': t.phone?.[1], '--ps': t.phone?.[2], '--pr': t.phone?.[3], '--dx': t.desk[0], '--dy': t.desk[1], '--ds': t.desk[2], '--dr': t.desk[3], '--i': i } as React.CSSProperties}
            onClick={(e) => tap(t.say, e.currentTarget)}
          >
            <span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/mix/${t.file}.webp`} alt="" draggable={false} />
            </span>
          </button>
        ))}
      </div>

      <div className="mix-desk">
        <h1 className="mix-show mix-ask">What are you promoting?</h1>

        <div className="mix-ticket">
          <label className="mix-ticket-body">
            <textarea
              ref={field}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  tear()
                }
              }}
              rows={2}
              enterKeyHint="go"
              aria-label="What are you promoting?"
              placeholder="Type it here, or tap a treat for an idea"
            />
          </label>
          <button type="button" className="mix-stub" disabled={!signedOut && !set} onMouseDown={(e) => e.preventDefault()} onClick={tear}>
            <span className="mix-show">{signedOut ? 'Sign in to start' : 'Mix it'}</span>
            {!signedOut && <small>{uploading ? 'Adding your picture' : cost}</small>}
          </button>
        </div>

        <div className="mix-drops" role="group" aria-label="Put in too, if you like">
          <button type="button" className="mix-drop" style={candy('mint')} onClick={() => setSheet('business')}>
            <span className="mix-drop-in" data-full={!!(brand || address) || undefined}>
              {brand?.data.logo ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={sized(brand.data.logo.url, 160)} alt="" style={{ objectFit: 'contain', padding: 9 }} />
              ) : brand?.data.colors.length ? (
                <span className="h-full w-full" style={{ background: `conic-gradient(${brand.data.colors.slice(0, 5).map((c, i, l) => `${c.hex} ${(i / l.length) * 360}deg ${((i + 1) / l.length) * 360}deg`).join(', ')})` }} />
              ) : address ? (
                <Globe size={25} aria-hidden />
              ) : (
                <Store size={25} aria-hidden />
              )}
            </span>
            <b>Your business</b>
            <small>{brand?.name ?? (address || 'Logo, colors, facts')}</small>
          </button>
          <button type="button" className="mix-drop" style={candy('bubblegum')} onClick={() => setSheet('pictures')}>
            <span className="mix-drop-in" data-full={attached.length > 0 || undefined}>
              {attached.length ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={sized(attached[attached.length - 1].url, 200)} alt="" />
              ) : (
                <Camera size={25} aria-hidden />
              )}
            </span>
            <b>Pictures</b>
            <small>{attached.length ? `${attached.length} going in` : tray.length ? `${tray.length} collected` : 'Things you like'}</small>
          </button>
          <button type="button" className="mix-drop" style={candy('tangerine')} onClick={() => setSheet('pieces')}>
            <span className="mix-drop-in">
              <LayoutGrid size={25} aria-hidden />
            </span>
            <b>What to make</b>
            <small>{made.length === 1 ? made[0].name : made.length ? `${made.length} pieces` : 'Picked for you'}</small>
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
