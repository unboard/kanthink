'use client'

import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { FORMATS, GROUPS, type Format } from '@/lib/mix/formats'

/** An ordinary mouse wheel moves a row along too. */
export const sideways = (e: React.WheelEvent<HTMLElement>) => {
  if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY
}

/** A sheet that comes up from the bottom of a phone, and sits in the middle of anything bigger. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = box.current!
    if (!d.open) d.showModal()
    // Otherwise the close button lights up as if it had been chosen.
    d.focus()
  }, [])
  return (
    <dialog ref={box} tabIndex={-1} className="mix-sheet" aria-label={title} onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div className="mix-sheet-in">
        <div className="flex items-center gap-2">
          <h2 className="mix-show flex-1">{title}</h2>
          <button type="button" className="mix-btn is-icon -mr-1.5" aria-label="Close" onClick={() => box.current?.close()}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

/** A format as the shape it really is. */
export function FormatPick({ format: f, on, onPick }: { format: Format; on: boolean; onPick: () => void }) {
  const k = 44 / Math.max(f.trim.w, f.trim.h)
  const guide = f.spec?.guide?.kind
  return (
    <button type="button" className="mix-format" aria-pressed={on} onClick={onPick}>
      <span className="grid h-12 place-items-center" aria-hidden>
        <span className="mix-format-shape" style={{ width: Math.max(7, f.trim.w * k), height: Math.max(7, f.trim.h * k), borderRadius: guide === 'circle' ? '50%' : 2.5 }}>
          {guide === 'doorhanger' && <span />}
        </span>
      </span>
      <span>{f.name}</span>
      <small>{f.size}</small>
    </button>
  )
}

/** Everything a mix can be, under the names people ask a print shop for. */
export function Formats({ on, onPick }: { on: string[]; onPick: (key: string) => void }) {
  return GROUPS.map((g) => (
    <div key={g}>
      <h3 className="text-[15px] font-semibold mb-1">{g}</h3>
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1 -mx-1">
        {FORMATS.filter((f) => f.group === g).map((f) => (
          <FormatPick key={f.key} format={f} on={on.includes(f.key)} onPick={() => onPick(f.key)} />
        ))}
      </div>
    </div>
  ))
}
