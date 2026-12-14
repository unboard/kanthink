'use client'

import { useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { sized } from '@/lib/mix/browser'
import type { PrintBrand } from '@/lib/print/types'
import { Sheet } from './Sheet'

/** A business by its logo, or by its colors when there isn't one. */
export function Mark({ brand }: { brand: PrintBrand }) {
  return brand.data.logo ? (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img src={sized(brand.data.logo.url, 160)} alt="" className="mix-mark" />
  ) : (
    <span className="flex -space-x-2" aria-hidden>
      {brand.data.colors.slice(0, 3).map((c) => (
        <span key={c.hex} className="h-6 w-6 rounded-full border-2 border-white" style={{ background: c.hex }} />
      ))}
    </span>
  )
}

/** Whose designs these are. Picking one is all it takes; a website adds another. */
export function Business({ brand, brands, count, choose, read, onClose }: { brand: PrintBrand | null; brands: PrintBrand[]; count: (b: PrintBrand) => number; choose: (b: PrintBrand | null) => void; read: (address: string) => void; onClose: () => void }) {
  const [site, setSite] = useState('')
  const pick = (b: PrintBrand | null) => {
    choose(b)
    onClose()
  }
  return (
    <Sheet title={brands.length ? 'Businesses' : 'Your business'} onClose={onClose}>
      {brands.length > 0 && (
        <div className="grid gap-1 -mx-2">
          {brands.slice(0, 30).map((b) => {
            const n = count(b)
            return (
              <button key={b.id} type="button" aria-pressed={brand?.id === b.id} className="mix-row flex items-center gap-3 min-h-[60px] px-3 rounded-2xl text-left" onClick={() => pick(b)}>
                <span className="w-[64px] shrink-0 flex items-center">
                  <Mark brand={b} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate font-semibold text-[16px]">{b.name}</span>
                  {n > 0 && <span className="block text-[14px]" style={{ color: 'var(--soft)' }}>{n === 1 ? '1 mix' : `${n} mixes`}</span>}
                </span>
                {brand?.id === b.id && <Check size={20} aria-hidden />}
              </button>
            )
          })}
          {brand && (
            <button type="button" className="mix-row flex items-center gap-3 min-h-[52px] px-3 rounded-2xl text-left text-[16px]" onClick={() => pick(null)}>
              <span className="w-[64px] shrink-0">
                <Plus size={20} aria-hidden />
              </span>
              Something for someone new
            </button>
          )}
        </div>
      )}
      <form
        className="grid gap-2.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (site.trim()) read(site.trim())
          onClose()
        }}
      >
        <label className="grid gap-1.5 text-[15px] font-semibold">
          {brands.length ? 'Add one from its website' : 'Read it from your website'}
          <input value={site} onChange={(e) => setSite(e.target.value.slice(0, 300))} type="text" inputMode="url" enterKeyHint="done" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="yourshop.com" className="mix-field font-normal" />
        </label>
        <p className="text-[14.5px] leading-snug" style={{ color: 'var(--soft)' }}>
          Picks up the logo, colors, phone number and photos, and keeps them for every mix. No website? Just say the name when you write what you need.
        </p>
        <button type="submit" className="mix-go mt-1" disabled={!site.trim()}>
          Add it
        </button>
      </form>
    </Sheet>
  )
}
