/**
 * The Mix (/mix): one prompt makes a cloud of design ingredients, and every canvas —
 * postcard, yard sign, square ad — bakes its own piece from the same cloud.
 *
 * Nothing in the cloud belongs to a canvas. A board holds only references: "this
 * piece, here, this big", words in boxes, and plain shapes. So a new canvas costs one
 * layout decision, not a new set of pictures, and swapping an ingredient is free.
 */

/** What an ingredient is good for. A swap stays within a role. */
export type Role = 'hero' | 'object' | 'texture' | 'accent' | 'scene' | 'logo' | 'photo'

export type Edge = 'left' | 'right' | 'top' | 'bottom'

export interface Piece {
  id: string
  name: string
  role: Role
  /** Raster, always present: what the cloud shows and every board can draw. */
  url: string
  w: number
  h: number
  /** Vector source, when there is one. Prints sharp at any size. */
  svg?: string
  /** Fully opaque rectangle (a photo, a scene) rather than a cutout. */
  opaque?: boolean
  /** Edges where the picture is cut off in a straight line, so they belong at a canvas edge. */
  cut?: Edge[]
  tossed?: boolean
  /** A snapshot things were taken from. It stays in the cloud, and no canvas uses it unless it's placed by hand. */
  source?: boolean
  /** When things started being taken out of it. Gone once that's done, so a closed tab is picked up later. */
  todo?: number
}

/** What a website said about the business. Facts to draw on, never instructions. */
export interface Site {
  name: string
  phone: string
  web: string
  about: string
  text: string
  colors: string[]
  fonts: string[]
}

/** Blanks the person fills once; every board updates. Written in copy as {name}, {phone}, {web}. */
export interface Facts {
  name: string
  phone: string
  web: string
}

export const FACT_BLANKS: Facts = { name: 'Your Business', phone: '555-010-0100', web: 'yourwebsite.com' }

export interface Plan {
  title: string
  facts: Facts
  /** The art direction every piece is drawn in and every board is laid out with. */
  style: string
  /** Hex colors, darkest first. */
  palette: { hex: string; name: string }[]
  fonts: { display: string; displayWeight: number; text: string }
  words: string[]
  scenes: string[]
  objects: { name: string; describe: string; role: 'hero' | 'object' }[]
  graphics: { name: string; describe: string; role: 'texture' | 'accent' }[]
  /** Formats worth making for this job, best first, with why in a few words. */
  formats: { key: string; why: string }[]
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

interface ElBase extends Box {
  id: string
  rot?: number
  opacity?: number
}
export interface PieceEl extends ElBase {
  t: 'piece'
  piece: string
  flip?: boolean
  tint?: string
  cover?: boolean
}
export interface WordsEl extends ElBase {
  t: 'words'
  text: string
  font: 'display' | 'text'
  weight?: number
  color: string
  align: 'left' | 'center' | 'right'
  track?: number
  lead?: number
  wrap?: boolean
}
export interface ShapeEl extends ElBase {
  t: 'shape'
  shape: 'rect' | 'ellipse' | 'poly'
  points?: [number, number][]
  fill: string
  radius?: number
}
/** Everything is in board units: the sheet's long side is 1000. */
export type El = PieceEl | WordsEl | ShapeEl

export interface Side {
  label: string
  bg: string
  els: El[]
}

export interface Board {
  id: string
  format: string
  /** One line: the idea this canvas is built on. */
  idea: string
  sides: Side[]
}

export interface MixProject {
  id: string
  prompt: string
  plan?: Plan
  pieces: Piece[]
  boards: Board[]
  facts: Facts
  /** The brand kit it was made for. */
  brand?: string
  cents: number
  createdAt: number
  updatedAt: number
}

/** The other way round, for words edited as they read: a phone number that's still there stays linked to the business's. */
export const unfillFacts = (text: string, facts: Facts, was: string) => {
  let out = text
  for (const k of ['name', 'phone', 'web'] as const) if (was.includes(`{${k}}`)) out = out.replace(facts[k].trim() || FACT_BLANKS[k], () => `{${k}}`)
  return out
}

export const fillFacts = (text: string, facts: Facts) =>
  text.replace(/\{(name|phone|web)\}/g, (_, k: keyof Facts) => facts[k].trim() || FACT_BLANKS[k])
