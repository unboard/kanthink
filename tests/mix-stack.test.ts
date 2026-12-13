import { describe, expect, it } from 'vitest'
import { restack } from '@/lib/mix/stack'
import type { El, Piece } from '@/lib/mix/types'

const trim = { x: 10, y: 10, w: 700, h: 900 }
const at = (id: string, x: number, y: number, w: number, h: number, more: object = {}) => ({ id, t: 'piece', piece: id, x, y, w, h, ...more }) as El
const pieces = [{ id: 'photo', opaque: true }] as Piece[]
const go = (els: El[], id: string, by: -1 | 1) => restack(els, id, by, trim, pieces, (e) => e)?.map((e) => e.id) ?? null

describe('layering on a Mix canvas', () => {
  it('passes the next thing it touches, skipping what it does not', () => {
    const els = [at('house', 100, 500, 300, 300), at('far', 20, 20, 50, 50), at('pattern', 0, 450, 720, 460)]
    expect(go(els, 'pattern', -1)).toEqual(['pattern', 'house', 'far'])
    expect(go(els, 'house', 1)).toEqual(['far', 'pattern', 'house'])
  })
  it('has nowhere to go when nothing is touching, or it is already there', () => {
    const els = [at('a', 100, 100, 50, 50), at('b', 300, 300, 50, 50)]
    expect(go(els, 'b', -1)).toBeNull()
    expect(go(els, 'a', 1)).toBeNull()
    expect(go(els, 'a', -1)).toBeNull()
    expect(go(els, 'nope', 1)).toBeNull()
  })
  it('never goes behind a solid background, where it would vanish', () => {
    const els = [at('photo', 0, 0, 720, 920), at('star', 100, 100, 50, 50)]
    expect(go(els, 'star', -1)).toBeNull()
    expect(go([at('cutout', 0, 0, 720, 920), els[1]], 'star', -1)).toEqual(['star', 'cutout'])
  })
  it('counts a turned piece by where it really reaches', () => {
    const bar = at('bar', 200, 400, 300, 20)
    const dot = at('dot', 340, 300, 20, 20)
    expect(go([dot, bar], 'bar', -1)).toBeNull()
    expect(go([dot, { ...bar, rot: 90 }], 'bar', -1)).toEqual(['bar', 'dot'])
  })
  it('ignores overlaps that are off the sheet', () => {
    expect(go([at('a', -50, 100, 70, 50), at('b', -60, 100, 65, 50)], 'b', -1)).toBeNull()
  })
})
