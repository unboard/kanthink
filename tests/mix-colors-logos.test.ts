import { describe, expect, it } from 'vitest'
import { fresh, surprise, themesFor, THEMES } from '@/lib/mix/themes'
import { hsl, nearest, tintOf } from '@/lib/mix/tint'
import { separate } from '@/lib/mix/server/inks'
import { waysFor } from '@/components/mix/LogoLook'

describe('colors for one mix', () => {
  it('puts the themes that suit the words first', () => {
    expect(themesFor('Free roof inspections this week')[0].name).toBe('Industrial')
    expect(themesFor('Taco Tuesday, fresh lime and salsa')[0].name).toBe('Citrus')
    expect(themesFor('Christmas open house')[0].name).toBe('Christmas')
    expect(themesFor('').map((t) => t.name)).toEqual(THEMES.map((t) => t.name))
  })
  it('surprises toward the words, and never with the same one twice running', () => {
    const picks = Array.from({ length: 200 }, () => surprise('Coffee and fresh bread at the cafe').name)
    expect(picks.filter((p) => p === 'Coffee').length).toBeGreaterThan(80)
    for (let i = 0; i < 50; i++) expect(surprise('coffee', 'Coffee').name).not.toBe('Coffee')
  })
  it('makes up new colors that go together', () => {
    const t = fresh(() => 0.3)
    expect(t.hexes).toHaveLength(3)
    expect(t.name.length).toBeGreaterThan(2)
  })
  it('names any color by the plain color nearest it', () => {
    expect(nearest('#f0609e')).toBe('pink')
    expect(nearest(hsl(220, 0.7, 0.5))).toBe('blue')
    expect(tintOf(['#e05a9a'])!.name).toBe('Pink')
  })
})

describe('a logo pulled apart into its inks', () => {
  const logo = (colors: number[][], w = 60) => {
    const px = new Uint8Array(w * w * 4)
    for (let y = 0; y < w; y++)
      for (let x = 0; x < w; x++) {
        const band = Math.floor((x / w) * (colors.length + 1))
        if (band === colors.length) continue // clear on the right
        px.set([...colors[band], 255], (y * w + x) * 4)
      }
    return px
  }
  it('finds each flat color and leaves the clear part out', () => {
    const r = separate(logo([[200, 30, 40], [20, 20, 20], [250, 250, 250]]))
    expect(r.flat).toBe(true)
    expect(r.centers).toHaveLength(3)
    expect(r.of[59]).toBe(-1)
    expect(r.share.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5)
  })
  it('gives up on a picture shaded like a photo', () => {
    const w = 60
    const px = new Uint8Array(w * w * 4)
    for (let i = 0; i < w * w; i++) px.set([(i * 37) % 256, (i * 91) % 256, (i * 13) % 256, 255], i * 4)
    expect(separate(px).flat).toBe(false)
  })
  it('offers versions in the mix’s colors, and one color or white for any cutout', () => {
    const piece = { id: 'l', name: 'Logo', role: 'logo' as const, url: 'x', w: 10, h: 10, inks: [{ url: 'a', hex: '#c8283a', share: 0.5 }, { url: 'b', hex: '#141414', share: 0.5 }] }
    const ways = waysFor(piece, ['#1f2f5c', '#d4a838', '#f4f4f2'])
    expect(ways[0].name).toBe('As it is')
    expect(ways.find((w) => w.name === 'In this mix’s colors')!.inks).toEqual(['#f4f4f2', '#1f2f5c'])
    expect(ways.find((w) => w.name === 'For a dark background')!.inks).toEqual(['#c8283a', '#ffffff'])
    expect(ways.some((w) => w.tint === '#ffffff')).toBe(true)
    expect(waysFor({ ...piece, inks: [], opaque: true }, ['#111111']).map((w) => w.name)).toEqual(['As it is'])
  })
})
