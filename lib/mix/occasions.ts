/** What's coming up, so a business with a blank box has somewhere to start. */

export interface Occasion {
  name: string
  /** What goes in the box. Without a business it stops where theirs would go. */
  say: (business: boolean) => string
}

/** The nth weekday of a month: 0 is Sunday, and n of -1 is the last one. */
function nth(year: number, month: number, day: number, n: number): Date {
  if (n < 0) {
    const end = new Date(year, month + 1, 0)
    return new Date(year, month, end.getDate() - ((end.getDay() - day + 7) % 7))
  }
  const first = new Date(year, month, 1).getDay()
  return new Date(year, month, 1 + ((day - first + 7) % 7) + (n - 1) * 7)
}

const DAYS: [string, (year: number) => Date][] = [
  ['New Year’s', (y) => new Date(y, 0, 1)],
  ['Valentine’s Day', (y) => new Date(y, 1, 14)],
  ['St. Patrick’s Day', (y) => new Date(y, 2, 17)],
  ['Spring', (y) => new Date(y, 3, 10)],
  ['Mother’s Day', (y) => nth(y, 4, 0, 2)],
  ['Graduation', (y) => new Date(y, 4, 28)],
  ['Father’s Day', (y) => nth(y, 5, 0, 3)],
  ['Fourth of July', (y) => new Date(y, 6, 4)],
  ['Summer', (y) => new Date(y, 6, 25)],
  ['Back to school', (y) => new Date(y, 7, 25)],
  ['Labor Day', (y) => nth(y, 8, 1, 1)],
  ['Fall', (y) => new Date(y, 9, 12)],
  ['Halloween', (y) => new Date(y, 9, 31)],
  ['Thanksgiving', (y) => nth(y, 10, 4, 4)],
  ['Black Friday', (y) => new Date(nth(y, 10, 4, 4).getTime() + 86_400_000)],
  ['Christmas', (y) => new Date(y, 11, 25)],
]

export function occasions(now = new Date()): Occasion[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const next = DAYS.map(([name, on]) => {
    const d = on(now.getFullYear()).getTime()
    return { name, at: d >= today ? d : on(now.getFullYear() + 1).getTime() }
  }).sort((a, b) => a.at - b.at)
  return [
    ...next.slice(0, 2).map(({ name }): Occasion => ({ name, say: (business) => `${name}${business ? ': something festive that shows what we do.' : ' designs for '}` })),
    { name: 'A sale', say: (business) => (business ? 'A sale: ' : 'A sale at ') },
    { name: 'An event', say: (business) => (business ? 'An event: ' : 'An event for ') },
    { name: 'Everyday', say: (business) => (business ? 'Everyday designs that show what we do best.' : 'Everyday designs for ') },
  ]
}
