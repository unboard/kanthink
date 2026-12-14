'use client'

import { useState } from 'react'
import { ChevronRight, ImagePlus, Scissors } from 'lucide-react'
import { sized } from '@/lib/mix/browser'
import { FORMATS } from '@/lib/mix/formats'
import { FormatPick, Sheet } from './Sheet'

type Pic = { id: string; url: string; w: number; h: number; alpha: boolean }

/**
 * A picture handed to a mix that's under way. What it's for comes first, because mostly
 * it isn't an ingredient: it's something they saw and want one of.
 */
export function Snap({
  pics,
  uploading,
  first,
  busy,
  onLike,
  onTake,
  onAsIs,
  onNew,
  onClose,
}: {
  pics: Pic[]
  uploading: boolean
  /** The format it starts out as. */
  first: string
  /** The mix is still being made, so there's no look to work in yet. */
  busy: boolean
  onLike: (formats: string[], say: string) => void
  onTake: (say: string) => void
  onAsIs: () => void
  onNew: () => void
  onClose: () => void
}) {
  const [say, setSay] = useState('')
  const [formats, setFormats] = useState([first])
  // The one that's already picked leads the row.
  const [order] = useState(() => [...FORMATS].sort((a, b) => Number(b.key === first) - Number(a.key === first)))
  const many = pics.length > 1
  const none = uploading || !pics.length
  const it = many ? 'them' : 'it'
  const row = (icon: React.ReactNode, name: string, what: string, fn: () => void, off: boolean) => (
    <button type="button" className="mix-row flex items-center gap-3.5 min-h-[64px] px-3 py-2 rounded-2xl text-left" disabled={off} onClick={fn}>
      {icon}
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-[16px]">{name}</span>
        <span className="block text-[14px] leading-snug" style={{ color: 'var(--soft)' }}>
          {what}
        </span>
      </span>
      <ChevronRight size={18} aria-hidden style={{ color: 'var(--soft)' }} />
    </button>
  )
  return (
    <Sheet title={many ? 'Make some like these' : 'Make one like this'} onClose={onClose}>
      <div className="flex gap-2.5 overflow-x-auto -mx-5 px-5" style={{ scrollbarWidth: 'none' }}>
        {pics.map((a) => (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img key={a.id} src={sized(a.url, 700)} alt="Your picture" className="mix-snap w-auto" />
        ))}
        {uploading && <div className="mix-snap w-[130px] grid place-items-center text-[14px]">Adding…</div>}
      </div>
      <p className="text-[15px] leading-snug" style={{ color: 'var(--soft)' }}>
        A new design that works the way {many ? 'they do' : 'it does'}, with this mix’s colors, type and words.
      </p>
      <div className="flex gap-1 overflow-x-auto -mx-5 px-4" style={{ scrollbarWidth: 'none' }} role="group" aria-label="Make it as">
        {order.map((f) => (
          <div key={f.key} className="shrink-0 w-[94px]">
            <FormatPick format={f} on={formats.includes(f.key)} onPick={() => setFormats((l) => (l.includes(f.key) ? l.filter((k) => k !== f.key) : [...l, f.key].slice(-4)))} />
          </div>
        ))}
      </div>
      <input
        value={say}
        onChange={(e) => setSay(e.target.value.slice(0, 300))}
        aria-label={`What do you like about ${it}? Optional`}
        placeholder={`What do you like about ${it}? (optional)`}
        enterKeyHint="done"
        className="mix-field"
      />
      <button type="button" className="mix-go" disabled={none || busy || !formats.length} onClick={() => onLike(formats, say.trim())}>
        {busy ? 'Ready when the mix is' : formats.length > 1 ? `Make ${formats.length} designs` : 'Make the design'}
        {!busy && <span className="font-normal">about {22 + 14 * Math.max(1, formats.length)}¢</span>}
      </button>
      <div className="grid -mx-3 pt-2" style={{ borderTop: '1px solid var(--line)' }}>
        {row(<Scissors size={21} aria-hidden />, 'Only take ingredients', `Cuts out what’s good in ${it} and draws more in this mix’s style, about 25¢.`, () => onTake(say.trim()), none || busy)}
        {row(<ImagePlus size={21} aria-hidden />, `Use the ${many ? 'pictures' : 'picture'}`, 'Goes in with your ingredients just as it is.', onAsIs, none)}
      </div>
      <button type="button" className="mix-btn justify-self-start -ml-3.5 -mt-2" style={{ color: 'var(--soft)' }} disabled={none} onClick={onNew}>
        Start a new mix from {it} instead
      </button>
    </Sheet>
  )
}
