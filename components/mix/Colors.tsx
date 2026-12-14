'use client'

import { Check } from 'lucide-react'
import { COLORS, SWATCHES, tintOf, type Tint } from '@/lib/mix/tint'
import { Sheet } from './Sheet'

export const Dots = ({ hexes }: { hexes: string[] }) => (
  <span className="mix-dots" aria-hidden>
    {hexes.slice(0, 3).map((h, i) => (
      <i key={i} style={{ background: h }} />
    ))}
  </span>
)

/** Whose colors this one is in: the business's, the ones its words call for, or any. */
export function Colors({ tint, own, ideas, pick, onClose }: { tint: Tint | null; own: Tint; ideas: Tint[]; pick: (t: Tint | null) => void; onClose: () => void }) {
  const done = (t: Tint | null) => {
    pick(t)
    onClose()
  }
  // Tapped colors add up, so two or three make a pair or a trio.
  const on = SWATCHES.filter((s) => tint && !ideas.some((i) => i.name === tint.name) && new RegExp(`\\b${s}\\b`, 'i').test(tint.name))
  return (
    <Sheet title="Colors for this one" onClose={onClose}>
      <div className="grid gap-1 -mx-2">
        {[own, ...ideas].map((t, i) => {
          const chosen = i ? tint?.name === t.name : !tint
          return (
            <button key={t.name} type="button" aria-pressed={chosen} className="mix-row flex items-center gap-3 min-h-[58px] px-3 rounded-2xl text-left text-[17px] font-semibold" onClick={() => done(i ? t : null)}>
              <span className="w-16 shrink-0 flex">
                <Dots hexes={t.hexes} />
              </span>
              <span className="flex-1 min-w-0 truncate">{t.name}</span>
              {chosen && <Check size={19} aria-hidden />}
            </button>
          )
        })}
      </div>
      <div className="mix-swatches" role="group" aria-label="Pick up to three colors">
        {SWATCHES.map((s) => (
          <button key={s} type="button" aria-pressed={on.includes(s)} aria-label={s} title={s} style={{ background: COLORS[s] }} onClick={() => pick(tintOf(on.includes(s) ? on.filter((x) => x !== s) : [...on, s].slice(-3)))} />
        ))}
      </div>
      <button type="button" className="mix-go" onClick={onClose}>
        Done
      </button>
    </Sheet>
  )
}
