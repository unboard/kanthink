import type { Box, El, Piece } from './types'

/** What an element takes up on the sheet, turned pieces included. */
const spread = (b: Box, rot = 0): Box => {
  const a = (rot * Math.PI) / 180
  const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))]
  const [w, h] = [b.w * c + b.h * s, b.w * s + b.h * c]
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h }
}

const shared = (a: Box, b: Box): Box => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)]
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y }
}

/** Solid and filling the sheet: anything put behind it would be gone, so it's where the canvas starts. */
const isFloor = (el: El, trim: Box, pieces: Piece[]) => {
  if ((el.opacity ?? 1) < 1 || el.rot) return false
  const solid = el.t === 'shape' ? el.shape === 'rect' && !el.radius : el.t === 'piece' && !!pieces.find((p) => p.id === el.piece)?.opaque
  const s = shared(el, trim)
  return solid && s.w >= trim.w * 0.99 && s.h >= trim.h * 0.99
}

/**
 * One step back (-1) or forward (1), past the next thing it actually touches, so every step can
 * be seen. Null when there's nothing left to pass that way.
 */
export function restack(els: El[], id: string, by: -1 | 1, trim: Box, pieces: Piece[], boxOf: (el: El) => Box): El[] | null {
  const i = els.findIndex((x) => x.id === id)
  if (i < 0) return null
  const mine = shared(spread(boxOf(els[i]), els[i].rot), trim)
  for (let j = i + by; j >= 0 && j < els.length; j += by) {
    if (by < 0 && isFloor(els[j], trim, pieces)) return null
    const s = shared(mine, spread(boxOf(els[j]), els[j].rot))
    if (s.w <= 1 || s.h <= 1) continue
    const rest = els.filter((x) => x.id !== id)
    rest.splice(j, 0, els[i])
    return rest
  }
  return null
}
