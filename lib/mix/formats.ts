import { bleedSize, catalogProduct, formatSize, safeRect, trimRect } from '../print/spec'
import type { PrintSpec } from '../print/types'
import type { Box } from './types'

export const GROUPS = ['Mail', 'Flyers and brochures', 'Menus and tables', 'Cards and tickets', 'Signs and banners', 'Stickers and tags', 'Social', 'Ads'] as const

/** Everything a mix can be baked into. Print pieces use the print studio's real geometry. */
export interface Format {
  key: string
  name: string
  size: string
  group: (typeof GROUPS)[number]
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

/** Banners are sold by the foot. */
const feet = (s: PrintSpec) => (Math.min(s.widthIn, s.heightIn) >= 24 && s.widthIn % 12 === 0 && s.heightIn % 12 === 0 && s.widthIn >= 48 ? `${s.widthIn / 12} × ${s.heightIn / 12} ft` : null)

function print(group: Format['group'], key: string, minPt: number, scale: number, name = catalogProduct(key)!.name): Format {
  const spec = catalogProduct(key)!.spec
  const s = bleedSize(spec)
  const u = 1000 / Math.max(s.w, s.h)
  const W = s.w * u
  const H = s.h * u
  const frac = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H })
  return {
    key, name, size: feet(spec) ?? formatSize(spec), group, W, H, trim: frac(trimRect(spec)), safe: frac(safeRect(spec)),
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
  print('Mail', 'postcard-6x4', 7.5, 1),
  print('Mail', 'postcard-9x6', 8, 1.25),
  print('Mail', 'postcard-11x6', 8.5, 1.35),
  print('Mail', 'eddm-9x12', 9, 1.4),
  print('Mail', 'eddm-slim', 8, 1.3),
  print('Mail', 'envelope-10', 7.5, 1.2),
  print('Flyers and brochures', 'flyer-letter', 9, 1.2),
  print('Flyers and brochures', 'flyer-half', 8, 1),
  print('Flyers and brochures', 'flyer-quarter', 7.5, 0.85),
  print('Flyers and brochures', 'tabloid-flyer', 11, 1.35),
  print('Flyers and brochures', 'brochure-bifold', 8.5, 1.35),
  print('Flyers and brochures', 'brochure-trifold', 8, 1.35),
  print('Flyers and brochures', 'booklet-cover', 8.5, 1.35),
  print('Flyers and brochures', 'door-hanger', 8.5, 1.15),
  print('Flyers and brochures', 'rack-card', 8, 1.05),
  print('Menus and tables', 'menu-letter', 8.5, 1.2),
  print('Menus and tables', 'menu-tall', 8.5, 1.25),
  print('Menus and tables', 'menu-tabloid', 9, 1.45),
  print('Menus and tables', 'table-tent', 8.5, 0.9),
  print('Menus and tables', 'placemat', 10, 1.4),
  print('Menus and tables', 'coaster', 7.5, 0.7),
  print('Cards and tickets', 'business-card', 7, 0.62),
  print('Cards and tickets', 'business-card-tall', 7, 0.6),
  print('Cards and tickets', 'business-card-square', 7, 0.55),
  print('Cards and tickets', 'loyalty-card', 7, 0.62),
  print('Cards and tickets', 'appointment-card', 7, 0.62),
  print('Cards and tickets', 'coupon', 7, 0.9),
  print('Cards and tickets', 'gift-certificate', 7.5, 1.1),
  print('Cards and tickets', 'event-ticket', 7, 0.95),
  print('Cards and tickets', 'invitation', 8, 0.95),
  print('Cards and tickets', 'greeting-card', 9, 1.2),
  print('Cards and tickets', 'thank-you-card', 8, 0.95),
  print('Cards and tickets', 'bookmark', 7, 0.8),
  print('Signs and banners', 'yard-sign', 60, 1.25),
  print('Signs and banners', 'yard-sign-small', 45, 1.1),
  print('Signs and banners', 'rider-sign', 60, 1.2),
  print('Signs and banners', 'banner-6x3', 130, 1.5),
  print('Signs and banners', 'banner-8x3', 150, 1.65),
  print('Signs and banners', 'banner-4x2', 90, 1.35),
  print('Signs and banners', 'retractable-banner', 60, 1.5),
  print('Signs and banners', 'a-frame', 60, 1.4),
  print('Signs and banners', 'poster-11x17', 14, 1.3),
  print('Signs and banners', 'poster-18x24', 22, 1.45),
  print('Signs and banners', 'poster-24x36', 28, 1.5),
  print('Signs and banners', 'window-cling', 28, 1.2),
  print('Signs and banners', 'car-magnet', 45, 1.1),
  print('Signs and banners', 'wall-calendar', 14, 1.3),
  print('Stickers and tags', 'sticker-circle', 7, 0.6),
  print('Stickers and tags', 'sticker-square', 7, 0.6),
  print('Stickers and tags', 'sticker-oval', 7, 0.75),
  print('Stickers and tags', 'bumper-sticker', 20, 1.1),
  print('Stickers and tags', 'label-bottle', 7, 0.8),
  print('Stickers and tags', 'label-jar', 7, 1.1),
  print('Stickers and tags', 'label-shipping', 8, 0.9),
  print('Stickers and tags', 'hang-tag', 7, 0.6),
  print('Stickers and tags', 'gift-tag', 7, 0.55),
  screen('Social', 'social-square', 'Square post', 1080, 1080, 30, 0.8, 'A post in a feed, seen for one second on a phone. One picture, one short line. Nothing that needs reading.'),
  screen('Social', 'social-story', 'Story', 1080, 1920, 38, 1, 'Full-screen phone story. Keep the top 14% and bottom 18% free of words: the app covers them. One idea, very big.'),
  screen('Social', 'social-cover', 'Page cover', 1640, 624, 30, 1.1, 'The banner across the top of a business page. Sets the mood and says what they do. Phones cut off the left and right 12%, so keep words central. No prices.'),
  screen('Social', 'social-pin', 'Tall pin', 1000, 1500, 36, 0.95, 'A tall picture someone saves for later. One beautiful picture that promises something, one short line.'),
  screen('Social', 'social-event', 'Event cover', 1920, 1005, 44, 1.1, 'The banner on an event page. The mood of the event in one picture, its name big. The page itself carries when and where.'),
  screen('Social', 'video-thumb', 'Video thumbnail', 1280, 720, 60, 1, 'Seen tiny in a list of videos. One big subject and at most four huge words. The bottom right corner is covered by the time.'),
  screen('Ads', 'ad-landscape', 'Feed ad', 1200, 628, 34, 0.95, 'A paid ad in a feed. One offer, one picture, and a short call to action that looks tappable.'),
  screen('Ads', 'ad-rectangle', 'Web banner', 300, 250, 13, 0.6, 'A small box beside an article, the size of a matchbook. Three to six words and one picture, plus a tiny button.'),
  screen('Ads', 'ad-leaderboard', 'Leaderboard ad', 728, 90, 13, 0.9, 'A very wide, very short strip above a web page. Read left to right in one glance: picture, few words, button.'),
  screen('Ads', 'ad-billboard', 'Billboard ad', 970, 250, 20, 1.2, 'A wide ad across the top of a web page. One picture, one short line, a button.'),
  screen('Ads', 'ad-half-page', 'Half-page ad', 300, 600, 16, 0.9, 'A tall ad beside an article. Room for one strong picture, a headline and a button.'),
  screen('Ads', 'ad-skyscraper', 'Skyscraper ad', 160, 600, 13, 0.85, 'A very narrow, tall ad down the side of a web page. Stack it: short words on short lines, one tall picture, a button at the bottom.'),
  screen('Social', 'email-header', 'Email header', 1200, 500, 34, 0.95, 'The picture at the top of an email. Says what the email is about in a few words. The email itself carries the details.'),
]

export const formatOf = (key: string) => FORMATS.find((f) => f.key === key)
