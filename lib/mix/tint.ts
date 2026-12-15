/**
 * The colors one mix should be in, when that isn't the business's own: pink for breast
 * cancer awareness, or because somebody wrote "in teal and gold".
 *
 * A business's colors are the rule. Only two things in what's written change them without
 * being asked: a cause known by its color, and colors named as colors. So "Red Cross" and
 * "green cleaning" change nothing. A holiday's colors are offered (`offer`), not assumed.
 * It's all a list in the browser, so the pixels can change while the words are being typed.
 */
export interface Tint {
  name: string
  hexes: string[]
}

export const COLORS: Record<string, string> = {
  red: '#d92b2b', coral: '#ff6b57', orange: '#f5821f', gold: '#e0a526', yellow: '#f9cf2e', lime: '#a4cf3a', green: '#2f9e4f',
  mint: '#7fd1ae', teal: '#118c8c', turquoise: '#2bbfc4', blue: '#2a6fdb', navy: '#1f2f5c', purple: '#7a3fb5', lavender: '#a78bd8',
  magenta: '#d6248a', pink: '#f0609e', burgundy: '#7c1d36', brown: '#7a4b2a', black: '#1c1c1e', white: '#f4f4f2', gray: '#85898c', silver: '#a9b0b6',
}
const ALSO: Record<string, string> = { grey: 'gray', violet: 'purple', lilac: 'lavender', aqua: 'turquoise', maroon: 'burgundy', crimson: 'red', scarlet: 'red', 'hot pink': 'magenta', fuchsia: 'magenta', 'sky blue': 'turquoise', 'navy blue': 'navy', 'royal blue': 'blue', 'forest green': 'green', peach: 'coral', tan: 'brown' }

const mix = (hex: string, to: string, k: number) =>
  '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + parseInt(to.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')
/** One color on its own is flat, so it comes with a deeper and a softer one. */
const shades = (hex: string) => [hex, mix(hex, '#1a1020', 0.38), mix(hex, '#ffffff', 0.34)]
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function tintOf(names: string[]): Tint | null {
  const own = [...new Set(names)].filter((n) => COLORS[n] || /^#[0-9a-f]{6}$/i.test(n)).slice(0, 3)
  if (!own.length) return null
  const said = [...new Set(own.map((n) => (COLORS[n] ? n : nearest(n))))]
  return {
    name: cap(said.length < 3 ? said.join(' and ') : `${said[0]}, ${said[1]} and ${said[2]}`),
    hexes: own.length > 1 ? own.map((n) => COLORS[n] ?? n) : shades(COLORS[own[0]] ?? own[0]),
  }
}

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
/** The plain name closest to any color, so "#e04a7f" can be called pink. */
export function nearest(hex: string): string {
  const [r, g, b] = rgbOf(hex)
  let best = 'gray'
  let far = Infinity
  for (const [n, h] of Object.entries(COLORS)) {
    const [R, G, B] = rgbOf(h)
    const d = 2 * (r - R) ** 2 + 4 * (g - G) ** 2 + 3 * (b - B) ** 2
    if (d < far) [far, best] = [d, n]
  }
  return best
}
/** Hue 0–360, saturation and lightness 0–1. */
export function hsl(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

const PINK = shades('#f0609e')
export const CAUSES: [RegExp, string, string[]][] = [
  [/breast cancer|pink ribbon|pinktober|pink out\b|(real men|we) wear pink/i, 'Breast cancer pink', PINK],
  [/childhood cancer|pediatric cancer/i, 'Childhood cancer gold', shades('#e0a526')],
  [/ovarian cancer/i, 'Ovarian cancer teal', shades('#118c8c')],
  [/prostate cancer|movember/i, 'Prostate cancer blue', shades('#5aa7de')],
  [/alzheimer|relay for life|pancreatic cancer|domestic violence awareness/i, 'Awareness purple', shades('#7a3fb5')],
  [/mental health (awareness|month|week|day)/i, 'Mental health green', shades('#3fa66b')],
  [/go red|heart health month|american heart month|heart disease awareness/i, 'Heart health red', shades('#d92b2b')],
  [/\bpride (month|parade|fest|festival|week|weekend|night|party|event|sale)|\blgbt/i, 'Pride', ['#e5342f', '#f5921f', '#f7d02c', '#2f9e4f', '#2a6fdb', '#7a3fb5']],
]
export const DAYS: [RegExp, string, string[]][] = [
  [/christmas|\bxmas\b/i, 'Christmas', ['#c22a2f', '#1f6b43', '#d9a93a']],
  [/new year/i, 'New Year’s', ['#1c1c1e', '#d4a838', '#8c7a4c']],
  [/valentine/i, 'Valentine’s', ['#d92b45', '#f0709e', '#8c1636']],
  [/st\.? patrick|saint patrick/i, 'St. Patrick’s', ['#1f8a45', '#8cc63f', '#d9a93a']],
  [/easter|\bspring\b/i, 'Spring', ['#f29ab8', '#9ccf7a', '#f7d65a', '#a78bd8']],
  [/fourth of july|4th of july|july 4|independence day|memorial day|veterans day|labor day/i, 'Red, white and blue', ['#c8283a', '#24478f', '#8fa9d6']],
  [/juneteenth/i, 'Juneteenth', ['#c8283a', '#1f7a3f', '#1c1c1e']],
  [/halloween/i, 'Halloween', ['#f07818', '#2a1b33', '#7a3fb5']],
  [/thanksgiving|\bfall\b|autumn|harvest/i, 'Fall', ['#c4551f', '#e0a030', '#7c2f22', '#6b6a2c']],
  [/hanukkah|chanukah/i, 'Hanukkah', ['#2a5fc4', '#8fb4e8', '#a9b0b6']],
  [/\bsummer\b/i, 'Summer', ['#ff6b57', '#f9c62e', '#2bbfc4']],
]
export const LOOKS: [RegExp, string, string[]][] = [
  [/\bneon (colors?|look|theme|style)|\bin neon\b/i, 'Neon', ['#ff2d95', '#1fd1e8', '#8ae234', '#7a3ff0']],
  [/\bpastels?\b/i, 'Pastel', ['#f4a6c0', '#a6d8c4', '#f6d88a', '#b3b0e6']],
  [/\brainbow (colors?|theme|look)|\bin rainbow\b/i, 'Rainbow', ['#e5342f', '#f5921f', '#f7d02c', '#2f9e4f', '#2a6fdb', '#7a3fb5']],
  [/\bearth(y)? tones?\b|\bearthy colors?/i, 'Earth tones', ['#8a5a36', '#b98b4e', '#6b6a3a', '#b5532e']],
  [/\bblack (and|&) white (design|look|theme|only|colors?)|\bin black (and|&) white\b/i, 'Black and white', ['#1c1c1e', '#6d7174', '#a9adb0']],
]

const NAMES = [...Object.keys(ALSO), ...Object.keys(COLORS)].sort((a, b) => b.length - a.length).join('|')
const ONE = `(?:(?:bright|dark|deep|light|soft|pale|bold|hot|baby|pastel)\\s+)?(?:${NAMES})`
const RUN = `${ONE}(?:\\s*(?:,\\s*and|,|&|/|\\+|\\band\\b|\\bwith\\b)\\s*${ONE})*`
/** "in pink", "all teal and gold", "a purple theme", "colors: red and black". A capital mid-sentence is somebody's name. */
const SAID = [
  new RegExp(`\\b(?:[Ii]n|[Aa]ll|[Uu]se|[Uu]sing|[Mm]ake (?:it|them|everything)|[Mm]ostly|[Ll]ots of|[Cc]olors?(?: are| is|:)?)\\s+(?:all\\s+|our\\s+|a\\s+)?(${RUN})\\b(?!\\s+[A-Z])`),
  new RegExp(`\\b((?:${RUN}|${cap(NAMES.split('|').map(cap).join('|'))}))\\s+(?:themed?|colou?rs?|colou?r scheme|palette|everything|color)\\b`),
]

/** What the words ask for on purpose. */
export function tintIn(text: string): Tint | null {
  const known = [...CAUSES, ...LOOKS].find(([re]) => re.test(text))
  if (known) return { name: known[1], hexes: known[2] }
  const codes = text.match(/#[0-9a-f]{6}\b/gi)
  if (codes) return tintOf(codes)
  for (const re of SAID) {
    const m = text.match(re)
    if (!m) continue
    return tintOf((m[1].toLowerCase().match(new RegExp(`\\b(?:${NAMES})\\b`, 'g')) ?? []).map((n) => ALSO[n] ?? n))
  }
  return null
}

/** A holiday's colors, for whoever wants them instead of their own. */
export function offer(text: string): Tint | null {
  const d = DAYS.find(([re]) => re.test(text))
  return d ? { name: d[1], hexes: d[2] } : null
}
