import { describe, expect, it } from 'vitest'
import { offer, tintIn, tintOf } from '@/lib/mix/tint'

const name = (t: string) => tintIn(t)?.name ?? null

describe('colors asked for in words', () => {
  it('knows a cause by its color', () => {
    expect(name('Breast cancer awareness night at the gym')).toBe('Breast cancer pink')
    expect(name('Pride month sale')).toBe('Pride')
  })
  it('takes colors named as colors', () => {
    expect(name('Flyer in pink for our spa day')).toBe('Pink')
    expect(name('Homecoming, all teal and gold')).toBe('Teal and gold')
    expect(name('a dark purple theme for the gala')).toBe('Purple')
    expect(name('Purple theme for the gala')).toBe('Purple')
    expect(name('colors: red, black and white')).toBe('Red, black and white')
    expect(name('Use hot pink')).toBe('Magenta')
    expect(tintIn('make it #12ab34')!.hexes[0]).toBe('#12ab34')
    expect(name('something in pastels')).toBe('Pastel')
  })
  it('leaves the business its own colors for everything else', () => {
    for (const t of ['Red Cross blood drive', 'Green cleaning for your home', 'Black Friday sale', 'Roofing in Orange County', 'Tacos in Red Wing', 'Gold membership, first month free', 'Brown sugar lattes are back', 'White glove delivery', 'We take pride in our work', 'Christmas: something festive', 'Blueberry pie all week', 'All black labs welcome on Sunday', 'Neon sign repair'])
      expect(name(t), t).toBe(t.startsWith('All black') ? 'Black' : null)
  })
  it('offers a holiday its colors without assuming them', () => {
    expect(offer('Christmas designs')!.name).toBe('Christmas')
    expect(offer('Tuesday tacos')).toBeNull()
  })
  it('makes one color into a few, and stops at three', () => {
    expect(tintOf(['pink'])!.hexes).toHaveLength(3)
    expect(tintOf(['red', 'blue', 'gold', 'teal'])!.hexes).toHaveLength(3)
    expect(tintOf([])).toBeNull()
  })
})
