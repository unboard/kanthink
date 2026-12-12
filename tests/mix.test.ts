import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { FORMATS, formatOf } from '../lib/mix/formats'
import { checkSide, fitWords, safeHex, sideSvg, type Measure } from '../lib/mix/render'
import { cleanEdges, cutSheet, groupsOf } from '../lib/mix/server/ingredients'
import { fillFacts, type Piece, type Side, type WordsEl } from '../lib/mix/types'
import { crc32, zip } from '../lib/mix/zip'

const plan = { fonts: { display: 'Anton', displayWeight: 400, text: 'Inter' }, palette: [{ hex: '#101010', name: 'ink' }] }
const none = { name: '', phone: '', web: '' }
/** Every letter 50 wide and 70 tall at 100px. */
const measure: Measure = (t) => ({ w: t.length * 50, up: 70, down: 0 })
const words = (w: Partial<WordsEl>): WordsEl => ({ id: 'w', t: 'words', text: 'HELLO', font: 'display', color: '#101010', align: 'left', x: 100, y: 100, w: 500, h: 200, ...w })

describe('mix formats', () => {
  it('keeps words inside the trim and the trim inside the sheet', () => {
    for (const f of FORMATS) {
      expect(Math.max(f.W, f.H)).toBeCloseTo(1000, 3)
      for (const [inner, outer] of [[f.safe, f.trim], [f.trim, { x: 0, y: 0, w: f.W, h: f.H }]] as const) {
        expect(inner.x).toBeGreaterThanOrEqual(outer.x - 1e-6)
        expect(inner.y).toBeGreaterThanOrEqual(outer.y - 1e-6)
        expect(inner.x + inner.w).toBeLessThanOrEqual(outer.x + outer.w + 1e-6)
        expect(inner.y + inner.h).toBeLessThanOrEqual(outer.y + outer.h + 1e-6)
      }
      expect(f.sides.length).toBeGreaterThan(0)
    }
  })
})

describe('mix type', () => {
  it('sets words as big as the box allows, on both axes', () => {
    const wide = fitWords(words({}), plan, none, measure)
    expect(wide.size).toBeCloseTo(200, 0)
    const short = fitWords(words({ h: 70 }), plan, none, measure)
    expect(short.size).toBeCloseTo(100, 0)
    expect(short.ink.h).toBeLessThanOrEqual(70.1)
  })
  it('wraps sentences and fills in the facts', () => {
    const f = fitWords(words({ text: 'Call {phone} today for a wash', wrap: true, font: 'text' }), plan, { ...none, phone: '402' }, measure)
    expect(f.lines.length).toBeGreaterThan(1)
    expect(f.lines.map((l) => l.text).join(' ')).toBe('Call 402 today for a wash')
    expect(fillFacts('{name}', none)).toBe('Your Business')
  })
  it('flags small, stray and colliding words', () => {
    const f = formatOf('social-square')!
    const side: Side = { label: 'x', bg: '#ffffff', els: [words({ id: 'a', h: 4 }), words({ id: 'b', x: -50 }), words({ id: 'c', y: 150 })] }
    const p = checkSide(side, f, plan, none, measure).join('\n')
    expect(p).toMatch(/too small/)
    expect(p).toMatch(/outside the safe area/)
    expect(p).toMatch(/overlap/)
  })
})

describe('mix drawing', () => {
  const piece: Piece = { id: 'p', name: 'x', role: 'object', url: 'https://x/"><script>', w: 10, h: 10 }
  it('never lets text, colors or links reach the markup raw', () => {
    const side: Side = {
      label: 'x',
      bg: 'red"><script>',
      els: [words({ text: '<script>alert(1)</script>', color: '"onload="x' }), { id: 'i"', t: 'piece', piece: 'p', x: 0, y: 0, w: 5, h: 5, tint: '#ff0000' }],
    }
    const svg = sideSvg(side, formatOf('postcard-6x4')!, plan, [piece], none, measure, { uid: 'u', clip: true })
    expect(svg).not.toMatch(/<script/)
    expect(svg).not.toMatch(/onload/)
    expect(svg).toContain('&lt;script&gt;')
  })
  it('reads colors with or without the #', () => {
    expect(safeHex('18252E', '')).toBe('#18252e')
    expect(safeHex('url(x)', 'no')).toBe('no')
  })
})

describe('mix ingredients', () => {
  it('cuts a sheet into its pieces and keeps stray drops with their piece', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect x="60" y="60" width="200" height="120"/><circle cx="300" cy="100" r="14"/><circle cx="600" cy="600" r="90"/></svg>`
    const out = await cutSheet(await sharp(Buffer.from(svg)).png().toBuffer(), 2)
    expect(out.map((o) => o.cell)).toEqual([0, 3])
    const m = await sharp(out[0].png).metadata()
    expect(m.width).toBeGreaterThan(245)
    expect(m.width).toBeLessThan(262)
  })
  it('finds top-level groups, nested ones and all', () => {
    const { head, groups } = groupsOf('<?xml version="1.0"?><svg viewBox="0 0 9 9"><defs><clipPath id="c"><rect/></clipPath></defs><rect/><g id="a"><g id="in"><path d="M0 0"/></g></g><!-- <g id="no"> --><g id="b"><rect/></g></svg>')
    expect(groups.map((g) => g.id)).toEqual(['a', 'b'])
    expect(groups[0].body).toContain('id="in"')
    expect(head).toContain('clipPath')
  })
})

describe('mix zip', () => {
  it('writes a zip with the right checksums and directory', () => {
    const data = new TextEncoder().encode('123456789')
    expect(crc32(data)).toBe(0xcbf43926)
    const z = zip([{ name: 'a.txt', data }, { name: 'b.txt', data }])
    const v = new DataView(z.buffer)
    expect(v.getUint32(0, true)).toBe(0x04034b50)
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50)
    expect(v.getUint16(z.length - 12, true)).toBe(2)
    expect(v.getUint32(v.getUint32(z.length - 6, true), true)).toBe(0x02014b50)
  })
})

describe('mix cutout edges', () => {
  it('gives soft edge pixels the color beside them, and leaves dust alone', () => {
    const px = [
      [200, 30, 10, 255], [255, 255, 255, 90], [0, 0, 0, 0],
      [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0],
      [240, 240, 240, 60],
    ]
    const data = Buffer.from(px.flat())
    cleanEdges(data, px.length, 1)
    expect([...data.subarray(4, 8)]).toEqual([200, 30, 10, 90])
    expect([...data.subarray(28, 32)]).toEqual([240, 240, 240, 60])
  })
})

describe('reading websites', () => {
  it('never fetches an address inside a private network', async () => {
    const { safeFetch } = await import('../lib/print/server/crawl')
    for (const url of ['http://127.0.0.1/', 'http://localhost:3000/', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'file:///etc/passwd'])
      await expect(safeFetch(url, { maxBytes: 1000, accept: '*/*', timeoutMs: 500 })).rejects.toThrow(/not accessible|allowed/)
  })
})
