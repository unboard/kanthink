import { describe, expect, it } from 'vitest'
import { FORMS, formFor } from '@/components/mix/forms'

const of = (t: string) => FORMS[formFor(t)]?.name

describe('what the cloud turns into', () => {
  it('shows every idea it offers as itself', () => {
    for (const f of FORMS) if (f.say) expect(of(f.say), f.say).toBe(f.name)
  })
  it('takes the business over the season or the sale', () => {
    expect(of('Summer lawn care, first mow is free')).toBe('mower')
    expect(of('Grand opening of our pizza place')).toBe('pizza')
    expect(of('Winter sale at the bike shop')).toBe('bike')
    expect(of('Big clearance sale this weekend')).toBe('bag')
  })
  it('stays a cloud when nothing fits', () => {
    expect(of('something entirely different')).toBeUndefined()
    expect(of('')).toBeUndefined()
  })
})
