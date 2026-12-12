import type { MixProject } from './types'

/**
 * Two devices changed the same mix. The one touched last decides everything that can only
 * be one way (words, layout, look). Ingredients and canvases only ever add up, so a photo
 * taken on the phone and a postcard made on the laptop both survive.
 */
export function mergeMixes(a: MixProject, b: MixProject): MixProject {
  const [late, early] = a.updatedAt >= b.updatedAt ? [a, b] : [b, a]
  const other = new Map(early.pieces.map((p) => [p.id, p]))
  const has = new Set(late.pieces.map((p) => p.id))
  const boards = new Set(late.boards.map((x) => x.id))
  return {
    ...late,
    pieces: [
      ...late.pieces.map((p) => {
        const o = other.get(p.id)
        if (!o) return p
        // Finished or tossed on either device is finished or tossed.
        const base = p.todo && !o.todo ? o : p
        return p.tossed || o.tossed ? { ...base, tossed: true } : base
      }),
      ...early.pieces.filter((p) => !has.has(p.id)),
    ],
    boards: [...late.boards, ...early.boards.filter((x) => !boards.has(x.id))],
    plan: late.plan ?? early.plan,
    cents: Math.max(late.cents, early.cents),
  }
}
