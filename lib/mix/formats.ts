import { bleedSize, catalogProduct, formatSize, safeRect, trimRect } from '../print/spec'
import type { PrintSpec } from '../print/types'
import type { Box } from './types'

/** Everything a mix can be baked into. Print pieces use the print studio's real geometry. */
export interface Format {
  key: string
  name: string
  size: string
  group: 'Print' | 'Social' | 'Ads'
  sides: { label: string; hint: string }[]
  /** Sheet in board units, long side 1000. For print this includes the bleed. */
  W: number
  H: number
  /** Where the knife goes (the whole sheet on screen formats), and where words must stay. */
  trim: Box
  safe: Box
  /** Smallest type that still reads, in board units. */
  minType: number
  spec?: PrintSpec
  /** Export size, screen formats only. */
  px?: { w: number; h: number }
  /** Real width in inches, or a rough equivalent, so boards sit at believable sizes. */
  scale: number
}

function print(key: string, name: string, minPt: number, scale: number): Format {
  const spec = catalogProduct(key)!.spec
  const s = bleedSize(spec)
  const u = 1000 / Math.max(s.w, s.h)
  const W = s.w * u
  const H = s.h * u
  const frac = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H })
  return {
    key, name, size: formatSize(spec), group: 'Print', W, H, trim: frac(trimRect(spec)), safe: frac(safeRect(spec)),
    sides: spec.pages.map((p) => ({ label: p.label, hint: p.hint ?? '' })), minType: (minPt / 72) * u, spec, scale,
  }
}

function screen(group: 'Social' | 'Ads', key: string, name: string, w: number, h: number, minPx: number, scale: number, hint: string): Format {
  const u = 1000 / Math.max(w, h)
  const W = w * u
  const H = h * u
  const m = Math.min(W, H) * 0.06
  return {
    key, name, size: `${w} × ${h}`, group, W, H, trim: { x: 0, y: 0, w: W, h: H }, safe: { x: m, y: m, w: W - 2 * m, h: H - 2 * m },
    sides: [{ label: name, hint }], minType: minPx * u, px: { w, h }, scale,
  }
}

export const FORMATS: Format[] = [
  print('postcard-6x4', 'Postcard', 7.5, 1),
  print('postcard-9x6', 'Jumbo postcard', 8, 1.25),
  print('door-hanger', 'Door hanger', 8.5, 1.15),
  print('yard-sign', 'Yard sign', 60, 1.25),
  print('flyer-letter', 'Flyer', 9, 1.2),
  print('business-card', 'Business card', 7, 0.62),
  print('rack-card', 'Rack card', 8, 1.05),
  print('poster-18x24', 'Poster', 22, 1.45),
  print('sticker-circle', 'Round sticker', 7, 0.6),
  screen('Social', 'social-square', 'Square post', 1080, 1080, 30, 0.8, 'A post in a feed, seen for one second on a phone. One picture, one short line. Nothing that needs reading.'),
  screen('Social', 'social-story', 'Story', 1080, 1920, 38, 1, 'Full-screen phone story. Keep the top 14% and bottom 18% free of words: the app covers them. One idea, very big.'),
  screen('Social', 'social-cover', 'Page cover', 1640, 624, 30, 1.1, 'The banner across the top of a business page. Sets the mood and says what they do. Phones cut off the left and right 12%, so keep words central. No prices.'),
  screen('Ads', 'ad-landscape', 'Feed ad', 1200, 628, 34, 0.95, 'A paid ad in a feed. One offer, one picture, and a short call to action that looks tappable.'),
  screen('Ads', 'ad-rectangle', 'Web banner', 300, 250, 13, 0.6, 'A small box beside an article, the size of a matchbook. Three to six words and one picture, plus a tiny button.'),
  screen('Ads', 'ad-leaderboard', 'Leaderboard ad', 728, 90, 13, 0.9, 'A very wide, very short strip above a web page. Read left to right in one glance: picture, few words, button.'),
  screen('Ads', 'ad-skyscraper', 'Skyscraper ad', 160, 600, 13, 0.85, 'A very narrow, tall ad down the side of a web page. Stack it: short words on short lines, one tall picture, a button at the bottom.'),
  screen('Social', 'email-header', 'Email header', 1200, 500, 34, 0.95, 'The picture at the top of an email. Says what the email is about in a few words. The email itself carries the details.'),
]

export const formatOf = (key: string) => FORMATS.find((f) => f.key === key)
