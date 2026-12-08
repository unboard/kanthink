/**
 * Layers: a print design held as pieces instead of one flat picture.
 *
 * Nano Banana 3 can split a finished design into full-canvas layers — an inpainted
 * background plus transparent foreground elements in their original places. Keeping a
 * design that way changes what an edit is: new words redraw only the words layer, a new
 * photo redraws only the photo, and every other layer stays byte-for-byte the pixels
 * the person approved. Drift stops being something the prompt tries to prevent and
 * becomes something the structure rules out.
 *
 * Geometry: every box is a fraction of the sheet (trim plus bleed), so a layer can be
 * dragged, scaled and re-placed on another product without knowing pixel sizes.
 * Foreground layers are stored trimmed to what they cover; the background fills the
 * sheet.
 */

export type LayerKind = 'background' | 'image' | 'words' | 'mark'

export interface FracBox {
  x: number
  y: number
  w: number
  h: number
}

export interface Layer {
  id: string
  name: string
  kind: LayerKind
  url: string
  box: FracBox
  hidden?: boolean
  /** How many times this layer has been redrawn since the split. 0 = untouched. */
  edits: number
}

/** A design in Layers. Held in the browser (IndexedDB); images live in Cloudinary. */
export interface LayerProject {
  id: string
  /** Projects made from one another ("make the set") share a set id. */
  setId: string
  name: string
  brief: string
  productKey: string
  /** Sheet pixel size the boxes are measured against. */
  width: number
  height: number
  mode: 'layers' | 'type'
  /** The design as first drawn, before any split. */
  flatUrl?: string
  /** The concepts offered for this brief; the one chosen is `ideaId`. */
  ideas?: Idea[]
  ideaId?: string
  /**
   * Talk mode's conversation. `id` continues it on the server (previous_interaction_id);
   * `base` is the layer state that id produced, so a change made any other way starts
   * a fresh conversation instead of continuing a stale one.
   */
  talk?: { id: string | null; base: string; turns: { prompt: string; url: string }[] }
  /** The model's uncropped frame; the split runs against it so layers register exactly. */
  rawUrl?: string
  layers: Layer[]
  /** Live type mode: a sanitized SVG with real <text> elements and inlined fonts. */
  svg?: string
  /** The last print file made from this project; cleared by any change. */
  print?: PrintFile
  cents: number
  createdAt: number
  updatedAt: number
}

export interface PrintFile {
  url: string
  width: number
  height: number
  dpi: number
  upscaled: '4K' | '8K' | null
}

export const LAYER_KIND_LABEL: Record<LayerKind, string> = {
  background: 'Background',
  image: 'Picture',
  words: 'Words',
  mark: 'Logo',
}

/** What the one input box asks for, per kind of layer. */
export const LAYER_PROMPT: Record<LayerKind, { placeholder: string; action: string }> = {
  words: { placeholder: 'What should it say? e.g. Sunday instead of Saturday', action: 'Change words' },
  image: { placeholder: 'Swap it for… e.g. a stack of blueberry muffins', action: 'Swap picture' },
  mark: { placeholder: 'Change it… e.g. make the logo navy', action: 'Change logo' },
  background: { placeholder: 'Restyle it… e.g. deep navy with gold flecks for the holidays', action: 'Restyle background' },
}

/** One of the four concepts drawn for a brief, at 1K, before anything is chosen. */
export interface Idea {
  id: string
  name: string
  /** One line for the card. */
  pitch: string
  /** What the image model was told: the full visual description. */
  concept: string
  /** The words on the piece, exactly. */
  words: string
  url: string
  width: number
  height: number
}

/** Products offered in Layers: single-sided pieces where a split reads clearly. */
export const LAYER_PRODUCTS = [
  'flyer-letter',
  'postcard-6x4',
  'business-card',
  'rack-card',
  'door-hanger',
  'poster-18x24',
  'yard-sign',
  'sticker-circle',
] as const

export function clampBox(b: FracBox): FracBox {
  const w = Math.max(0.02, Math.min(3, b.w))
  const h = Math.max(0.02, Math.min(3, b.h))
  return { w, h, x: Math.max(-w + 0.04, Math.min(0.96, b.x)), y: Math.max(-h + 0.04, Math.min(0.96, b.y)) }
}
