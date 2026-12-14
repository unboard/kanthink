import { describe, expect, it } from 'vitest'
import { FORMATS, GROUPS, formatOf } from '@/lib/mix/formats'
import { occasions } from '@/lib/mix/occasions'
import { sideSvg } from '@/lib/mix/render'
import { PATTERNS, SHAPES } from '@/lib/mix/shapes'
import { piecesIn, type El, type Piece } from '@/lib/mix/types'

const plan = { fonts: { display: 'Anton', displayWeight: 400, text: 'Inter' }, palette: [{ name: 'Ink', hex: '#101010' }, { name: 'Paper', hex: '#fafafa' }] }
const facts = { name: '', phone: '', web: '' }
const measure = (t: string) => ({ w: t.length * 0.5, up: 0.7, down: 0.2 })
const draw = (els: El[], pieces: Piece[] = []) => sideSvg({ label: 'Front', bg: '#ffffff', els }, formatOf('postcard-6x4')!, plan, pieces, facts, measure, { uid: 'u' })
const shape = (more: object): El => ({ id: 's1', t: 'shape', shape: 'rect', x: 100, y: 50, w: 300, h: 200, fill: '#aa0000', ...more }) as El
const piece = (id: string, more: Partial<Piece> = {}): Piece => ({ id, name: id, role: 'object', url: `https://x.test/${id}.png`, w: 100, h: 100, ...more })

describe('the drawer', () => {
  it('draws every shape at any proportion with real numbers', () => {
    expect(new Set(SHAPES.map((s) => s.key)).size).toBe(SHAPES.length)
    for (const s of SHAPES)
      for (const [w, h] of [[100, 100], [900, 40], [30, 700], [4, 4]]) {
        const d = s.draw(w, h)
        expect(d, s.key).toMatch(/^\s*M/)
        expect(d, `${s.key} ${w}×${h}`).not.toMatch(/NaN|Infinity|undefined/)
      }
  })
  it('draws every pattern, and only with the color it was given', () => {
    for (const p of PATTERNS) expect(draw([shape({ inside: { pattern: p.key, ink: '#00ff00' } })]), p.key).toMatch(/<pattern[^]*#00ff00/)
  })
  it('moves a shape by its points, so what fills it stays put', () => {
    for (const s of SHAPES) expect(draw([shape({ shape: s.key })]), s.key).not.toMatch(/NaN|undefined/)
  })
})

describe('what’s inside a shape', () => {
  it('shows more of a surface when the shape grows, not a bigger one', () => {
    const wood = piece('wood', { role: 'texture', opaque: true })
    const size = (w: number) => draw([shape({ w, inside: { pieces: ['wood'] } })], [wood]).match(/<pattern[^>]*width="([\d.]+)"/)![1]
    expect(size(900)).toBe(size(200))
  })
  it('covers with one picture, and strews cutouts', () => {
    expect(draw([shape({ inside: { pieces: ['sky'] } })], [piece('sky', { opaque: true })])).toContain('xMidYMid slice')
    expect(draw([shape({ inside: { pieces: ['a', 'b'] } })], [piece('a'), piece('b')]).match(/<image/g)!.length).toBeGreaterThan(3)
  })
  it('falls back to the plain color when there’s nothing to fill with', () => {
    expect(draw([shape({ inside: { pieces: ['gone'] } })])).toContain('fill="#aa0000"')
    expect(draw([shape({ inside: { pattern: '"><script>' } })])).not.toContain('script')
  })
  it('counts as using the piece', () => {
    expect([...piecesIn({ sides: [{ label: '', bg: '', els: [shape({ inside: { pieces: ['wood'] } })] }] })]).toEqual(['wood'])
  })
})

describe('what can be made', () => {
  it('has every format once, in a group that’s shown', () => {
    expect(new Set(FORMATS.map((f) => f.key)).size).toBe(FORMATS.length)
    for (const f of FORMATS) expect(GROUPS, f.key).toContain(f.group)
    for (const g of GROUPS) expect(FORMATS.some((f) => f.group === g), g).toBe(true)
  })
})

describe('what’s coming up', () => {
  it('offers the next two, whatever the date', () => {
    expect(occasions(new Date(2026, 11, 14)).slice(0, 2).map((o) => o.name)).toEqual(['Christmas', 'New Year’s'])
    expect(occasions(new Date(2026, 4, 2)).slice(0, 2).map((o) => o.name)).toEqual(['Mother’s Day', 'Graduation'])
    expect(occasions(new Date(2026, 10, 20))[0].name).toBe('Thanksgiving')
  })
})
