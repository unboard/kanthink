import { CAUSES, DAYS, hsl, LOOKS, nearest, type Tint } from './tint'

/**
 * Ready-made colors for one mix, for whoever doesn't want to say. Each knows the kind of
 * work it suits, so the ones that fit what was written come first, and Surprise me leans
 * hard toward them. All in the browser, so the pixels change the moment one is tapped.
 */
export interface Theme extends Tint {
  /** Word beginnings that make it a good fit. */
  fits: string[]
  /** Holidays and causes are known by what's written about them. */
  re?: RegExp
}

const T = (name: string, hexes: string[], fits: string): Theme => ({ name, hexes, fits: fits.split(' ') })

export const THEMES: Theme[] = [
  T('Sunset', ['#ff6b57', '#f5a03a', '#c2386b', '#4a2a6a'], 'sunset evening beach summer patio rooftop cocktail bar happy wine margarita'),
  T('Ocean', ['#0f4c75', '#1f8fb3', '#7fd1d8', '#e8a87c'], 'ocean beach surf swim pool boat fish seafood marina coast water cruise lake sail dock'),
  T('Forest', ['#1f4d36', '#4f7f3a', '#a9b65a', '#6b4a2e'], 'forest garden outdoor camp hike landscap lawn tree nature organic farm trail hunt cabin'),
  T('Citrus', ['#f9c22e', '#f5821f', '#a4cf3a', '#2f9e4f'], 'citrus juice smoothie lemon lime fresh taco mexican salad market produce orange'),
  T('Berry', ['#7c1d5a', '#c2386b', '#f0709e', '#3b1f4a'], 'berry jam wine dessert boutique pie fruit cherry'),
  T('Candy', ['#ff8fb8', '#5fc7d1', '#f2c94c', '#9b7ae8'], 'candy kid birthday party sweet ice cream toy baby school camp cupcake bounce child'),
  T('Desert', ['#c4551f', '#e0a060', '#d9b98c', '#6b8a5e'], 'desert southwest cactus tex western rodeo ranch adobe arizona canyon'),
  T('Midnight', ['#1f2f5c', '#3a2a6a', '#d4a838', '#8fa9d6'], 'midnight gala night jazz concert luxury formal evening ball prom dinner fundrais'),
  T('Vintage', ['#b5532e', '#d9a93a', '#2f5d62', '#8c6a4a'], 'vintage antique barber diner retro classic brew record thrift old since family'),
  T('Coffee', ['#3b2418', '#7a4b2a', '#c49a6c', '#a3542c'], 'coffee cafe espresso latte bakery bread chocolate donut breakfast brunch'),
  T('Tropical', ['#ff6b57', '#2bbfc4', '#f9c62e', '#2f9e4f'], 'tropical hawaii luau tiki vacation travel pineapple island cruise resort'),
  T('Jewel', ['#0f6b5a', '#6a1f6b', '#1f3f8f', '#b8862e'], 'jewel jewelry boutique salon gem ring fashion bridal'),
  T('Winter', ['#7fb3d5', '#2f5d8a', '#bfe3f0', '#8a95a8'], 'winter snow ice cool hvac air frost plow ski cold furnace heating'),
  T('Fire', ['#d92b2b', '#f5821f', '#f9cf2e', '#3a1b1b'], 'fire bbq grill pizza hot spicy wing firework smoke burger chili steak'),
  T('Team', ['#c8283a', '#1f2f5c', '#d9a93a', '#5b6770'], 'team game tournament league fan stadium sport homecoming coach season tailgate gym fitness'),
  T('Calm', ['#7f9c8a', '#a6c8b8', '#c9a896', '#5a6e7a'], 'calm spa massage yoga wellness therapy dental clinic health nail care counsel chiro'),
  T('Garden party', ['#f29ab8', '#9ccf7a', '#f7d65a', '#a78bd8'], 'flower florist wedding bloom shower tea bridal mother nursery'),
  T('Bold', ['#1c1c1e', '#f9cf2e', '#d92b2b', '#2a6fdb'], 'bold grand opening sale clearance deal discount launch new now'),
  T('Industrial', ['#33383c', '#f5821f', '#85898c', '#2a6fdb'], 'roof contractor construct plumb electric auto repair mechanic weld build tool truck garage concrete'),
  T('Money green', ['#1f6b43', '#2f9e4f', '#d4a838', '#24384a'], 'bank finance tax account insur loan money mortgage invest real estate realtor'),
  ...LOOKS.map(([, name, hexes]) => T(name, hexes, name.toLowerCase())),
  ...[...DAYS, ...CAUSES].map(([re, name, hexes]): Theme => ({ name, hexes, fits: [], re })),
]

/** How well a theme suits what was written. */
function score(t: Theme, words: string): number {
  if (t.re) return t.re.test(words) ? 6 : 0
  const said = words.toLowerCase()
  return t.fits.reduce((n, f) => n + (new RegExp(`\\b${f}`).test(said) ? 1 : 0), 0)
}

/** Everything, the ones that suit the words first. Holidays and causes only show up when written about or near the end. */
export function themesFor(words: string): Theme[] {
  return THEMES.map((t, i) => ({ t, s: score(t, words), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.t)
}

/** One the words would like, chosen by lot: heavily toward the ones that fit, and now and then a new mix of colors altogether. */
export function surprise(words: string, not?: string, roll = Math.random): Tint {
  const pool = THEMES.filter((t) => t.name !== not).map((t) => ({ t, w: (1 + score(t, words)) ** 3 * (t.re && !score(t, words) ? 0.15 : 1) }))
  const fitting = pool.some((p) => p.w > 1)
  if (!fitting && roll() < 0.35) return fresh(roll)
  let r = roll() * pool.reduce((n, p) => n + p.w, 0)
  for (const p of pool) if ((r -= p.w) <= 0) return { name: p.t.name, hexes: p.t.hexes }
  return { name: pool[0].t.name, hexes: pool[0].t.hexes }
}

/** Three colors that belong together: one hue and two that answer it. */
export function fresh(roll = Math.random): Tint {
  const h = roll() * 360
  const turn = [[150, 210], [30, 180], [120, 240], [25, 50]][(roll() * 4) | 0]
  const hexes = [hsl(h, 0.72, 0.5), hsl((h + turn[0]) % 360, 0.6, 0.42), hsl((h + turn[1]) % 360, 0.68, 0.62)]
  const names = [...new Set(hexes.map(nearest))]
  return { name: names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`.replace(/^./, (c) => c.toUpperCase()) : names[0], hexes }
}
