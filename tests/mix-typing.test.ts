import { describe, expect, it } from 'vitest'
import { spots } from '../lib/mix/caret'
import { fillFacts, unfillFacts } from '../lib/mix/types'

const at = (value: string, lines: string[]) => spots(value, lines).map((s) => `${s.line}.${s.col}${s.over ? `+${s.over}` : ''}${s.down ? `v${s.down}` : ''}`)

describe('where the cursor goes', () => {
  it('has a place before every character and one at the end', () => {
    expect(at('Hi\nyou', ['Hi', 'you'])).toEqual(['0.0', '0.1', '0.2', '1.0', '1.1', '1.2', '1.3'])
  })
  it('follows words onto the line they wrapped to', () => {
    expect(at('ab cd', ['ab', 'cd'])).toEqual(['0.0', '0.1', '0.2', '1.0', '1.1', '1.2'])
    expect(at('ab  cd', ['ab', 'cd'])).toEqual(['0.0', '0.1', '0.2', '1.0', '1.0', '1.1', '1.2'])
    expect(at('a b c\nd', ['a b', 'c', 'd']).at(-1)).toBe('2.1')
  })
  it('moves on for spaces and new lines that aren’t drawn yet', () => {
    expect(at('a ', ['a'])).toEqual(['0.0', '0.1', '0.1+1'])
    expect(at('a\n', ['a'])).toEqual(['0.0', '0.1', '0.0v1'])
    expect(at('', [])).toEqual(['0.0'])
    expect(at('a\n\nb', ['a', 'b']).at(-1)).toBe('1.1')
  })
})

describe('words with the business’s details in them', () => {
  const facts = { name: 'Tartine', phone: '', web: 'tartine.com' }
  it('keeps the link when only the words around it change', () => {
    expect(unfillFacts('Ring $& tartine.com today', facts, 'Visit {web}')).toBe('Ring $& {web} today')
    expect(fillFacts(unfillFacts('Visit tartine.com!', facts, 'Visit {web}'), facts)).toBe('Visit tartine.com!')
  })
  it('drops the link when the detail itself is changed, and never invents one', () => {
    expect(unfillFacts('Visit us', facts, 'Visit {web}')).toBe('Visit us')
    expect(unfillFacts('tartine.com', facts, 'Visit')).toBe('tartine.com')
  })
})
