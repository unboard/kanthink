'use client'

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { loadFonts, measure, sized } from '@/lib/mix/browser'
import { formatOf } from '@/lib/mix/formats'
import { sideSvg } from '@/lib/mix/render'
import { sideways } from './Sheet'
import type { MixProject } from '@/lib/mix/types'

/** What's been made so far: each mix as a few of its real designs, fanned out. */

const TILT = [-4, 2.5, 6]

const Made = memo(function Made({ mix, open, remove }: { mix: MixProject; open: () => void; remove: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const { plan } = mix
  useEffect(() => {
    if (!plan || !box.current) return
    const seen = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return
        seen.disconnect()
        void loadFonts(plan).then(() => setReady(true))
      },
      { rootMargin: '200px' },
    )
    seen.observe(box.current)
    return () => seen.disconnect()
  }, [plan])
  const boards = useMemo(() => mix.boards.filter((b) => b.sides.length && formatOf(b.format)).slice(0, 3), [mix.boards])
  const title = plan?.title ?? mix.prompt.slice(0, 40)
  return (
    <div ref={box} className="mix-made">
      <button type="button" onClick={open} aria-label={`Open ${title}`}>
        <span className="mix-made-fan" aria-hidden>
          {boards.length
            ? boards.map((b, i) => {
                const f = formatOf(b.format)!
                // About the same amount of paper each, whatever its shape.
                const k = Math.min(Math.sqrt(9200 / (f.trim.w * f.trim.h)), 104 / f.trim.h, 150 / f.trim.w)
                return (
                  <span
                    key={b.id}
                    className={`mix-made-one${f.spec?.guide ? ' is-shaped' : ''}`}
                    style={{ width: f.trim.w * k, height: f.trim.h * k, rotate: `${boards.length > 1 ? TILT[i] : 0}deg`, zIndex: 3 - i }}
                    // Built and escaped in lib/mix/render.ts, the same as on the table.
                    dangerouslySetInnerHTML={ready && plan ? { __html: sideSvg(b.sides[0], f, plan, mix.pieces, mix.facts, measure, { uid: `sh${b.id}`, clip: true, src: (p, k) => sized(k == null ? p.url : p.inks![k].url, 260) }) } : undefined}
                  />
                )
              })
            : mix.pieces
                .filter((p) => !p.tossed && !p.opaque)
                .slice(0, 4)
                .map((p) => (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img key={p.id} src={sized(p.url, 160)} alt="" loading="lazy" />
                ))}
        </span>
        <span className="mix-made-name">{title}</span>
      </button>
      <button type="button" className="mix-made-x" aria-label={`Delete ${title}`} title="Delete" onClick={remove}>
        <Trash2 size={15} />
      </button>
    </div>
  )
})

export function Shelf({ mixes, open, remove }: { mixes: MixProject[]; open: (m: MixProject) => void; remove: (m: MixProject) => void }) {
  return (
    <section className="mix-shelf" onWheel={sideways} aria-label="Your mixes">
      {mixes.map((m) => (
        <Made key={m.id} mix={m} open={() => open(m)} remove={() => remove(m)} />
      ))}
    </section>
  )
}
