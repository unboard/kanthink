import { formatOf, type Format } from './formats'
import { checkSide, fitWords, sideSvg, type Measure } from './render'
import { piecesIn, type Board, type Facts, type Piece, type Plan } from './types'

/** Fonts, measuring and turning boards into files: the parts that need a browser. */

const cssUrl = (family: string, weights: string) =>
  `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}${weights}&display=block`

const cssCache = new Map<string, Promise<string>>()

/** A family's stylesheet: the weights asked for if it has them, else whatever it has. */
function fontCss(family: string, weights: number[]): Promise<string> {
  const key = `${family}:${weights}`
  let hit = cssCache.get(key)
  if (!hit) {
    hit = (async () => {
      const tries = [`:wght@${[...new Set(weights)].sort((a, b) => a - b).join(';')}`, ...weights.map((w) => `:wght@${w}`), '']
      for (const t of tries) {
        const res = await fetch(cssUrl(family, t)).catch(() => null)
        if (res?.ok) return res.text()
      }
      return ''
    })()
    cssCache.set(key, hit)
  }
  return hit
}

const planFonts = (plan: Pick<Plan, 'fonts'>) =>
  Promise.all([fontCss(plan.fonts.display, [plan.fonts.displayWeight]), fontCss(plan.fonts.text, [400, 500, 700])])

/** Put a plan's fonts on the page and wait for them, so measuring is true. */
export async function loadFonts(plan: Pick<Plan, 'fonts'>): Promise<void> {
  const css = (await planFonts(plan)).join('\n')
  const id = `mix-fonts-${plan.fonts.display}-${plan.fonts.text}`.replace(/\s+/g, '-')
  if (!document.getElementById(id)) {
    const style = document.createElement('style')
    style.id = id
    style.textContent = css
    document.head.appendChild(style)
  }
  const { display, displayWeight, text } = plan.fonts
  await Promise.all([`${displayWeight} 40px "${display}"`, `400 40px "${text}"`, `500 40px "${text}"`, `700 40px "${text}"`].map((f) => document.fonts.load(f).catch(() => [])))
}

let pen: CanvasRenderingContext2D | null = null
const measured = new Map<string, { w: number; up: number; down: number }>()
export const measure: Measure = (text, family, weight) => {
  const key = `${family}|${weight}|${text}`
  const hit = measured.get(key)
  if (hit) return hit
  pen ??= document.createElement('canvas').getContext('2d')!
  pen.font = `${weight} 100px "${family}", sans-serif`
  const m = pen.measureText(text)
  const out = { w: m.width, up: m.actualBoundingBoxAscent, down: Math.max(0, m.actualBoundingBoxDescent) }
  if (measured.size > 5000) measured.clear()
  measured.set(key, out)
  return out
}

const dataUrl = (b: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok(r.result as string)
    r.onerror = () => no(r.error)
    r.readAsDataURL(b)
  })

/** Fonts with their files inline: an SVG shown as an image can't fetch anything. */
async function embeddedFonts(plan: Pick<Plan, 'fonts'>): Promise<string> {
  const css = (await planFonts(plan)).join('\n')
  const blocks = css.split(/(?=\/\*)/).filter((b) => /@font-face/.test(b))
  const latin = blocks.filter((b) => /\/\*\s*latin\s*\*\//.test(b))
  const faces = await Promise.all(
    (latin.length ? latin : blocks).map(async (b) => {
      const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(b)?.[1]
      const face = /@font-face\s*{[^}]*}/.exec(b)?.[0]
      const res = url && (await fetch(url).catch(() => null))
      if (!face || !url || !res || !res.ok) return ''
      return face.replace(url, await dataUrl(await res.blob())).replace(/unicode-range:[^;]+;/, '')
    }),
  )
  return faces.join('\n')
}

export const sized = (url: string, px: number) => url.replace('/image/upload/', `/image/upload/w_${px},h_${px},c_limit/`)

const imageCache = new Map<string, Promise<string>>()
async function embeddedPieces(board: Board, pieces: Piece[], px: number | null, vector: boolean): Promise<Map<string, string>> {
  const used = piecesIn(board)
  const inked = new Set(board.sides.flatMap((s) => s.els.flatMap((e) => (e.t === 'piece' && e.inks?.length ? [e.piece] : []))))
  const out = new Map<string, string>()
  await Promise.all(
    pieces
      .filter((p) => used.has(p.id))
      .map(async (p) => {
        if (vector && p.svg) {
          out.set(p.id, `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(p.svg)))}`)
          return
        }
        const get = (raw: string, key: string) => {
          const url = px ? sized(raw, px) : raw
          let hit = imageCache.get(url)
          if (!hit) {
            hit = fetch(url).then(async (r) => {
              if (!r.ok) throw new Error('A picture didn’t load. Try again.')
              return dataUrl(await r.blob())
            })
            hit.catch(() => imageCache.delete(url))
            imageCache.set(url, hit)
          }
          return hit.then((d) => void out.set(key, d))
        }
        await Promise.all([get(p.url, p.id), ...(inked.has(p.id) ? (p.inks ?? []).map((k, i) => get(k.url, `${p.id}:${i}`)) : [])])
      }),
  )
  return out
}

type Job = { plan?: Plan; pieces: Piece[]; facts: Facts }

async function standalone(job: Job, board: Board, side: number, format: Format, opts: { px: number | null; vector: boolean; width: number; clip: boolean; hidden?: Set<string> }): Promise<string> {
  const plan = job.plan!
  await loadFonts(plan)
  const [fonts, pics] = await Promise.all([embeddedFonts(plan), embeddedPieces(board, job.pieces, opts.px, opts.vector)])
  const view = opts.clip ? format.trim : { w: format.W, h: format.H }
  return sideSvg(board.sides[side], format, plan, job.pieces, job.facts, measure, {
    uid: 'x',
    src: (p, k) => (k == null ? pics.get(p.id) ?? p.url : pics.get(`${p.id}:${k}`) ?? p.inks![k].url),
    fontCss: fonts,
    clip: opts.clip,
    hidden: opts.hidden,
    width: opts.width,
    height: Math.round((opts.width * view.h) / view.w),
  })
}

async function raster(svg: string, w: number, h: number, type: string, quality?: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')!
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, w, h)
    g.drawImage(img, 0, 0, w, h)
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Couldn’t make the picture.'))), type, quality))
  } finally {
    URL.revokeObjectURL(url)
  }
}

const channel = (v: number) => (v <= 10.3 ? v / 3294 : ((v / 255 + 0.055) / 1.055) ** 2.4)
const light = (r: number, g: number, b: number) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
const lightOf = (hex: string) => light(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16))
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
/** Below this, big type is hard to make out (WCAG asks 3 for large text). */
const READS = 2.6

/**
 * Words that can't be read against the pixels really behind them get the palette
 * color that can. Read from the render, because "dark blue words, dark blue picture"
 * looks fine as a list of numbers and is the one mistake nobody forgives.
 */
export async function mend(job: Job, board: Board): Promise<Board> {
  const format = formatOf(board.format)!
  const plan = job.plan!
  await loadFonts(plan)
  const w = Math.round((500 * format.trim.w) / Math.max(format.trim.w, format.trim.h))
  const h = Math.round((w * format.trim.h) / format.trim.w)
  const k = w / format.trim.w
  const sides = await Promise.all(
    board.sides.map(async (side, i) => {
      const words = side.els.filter((e) => e.t === 'words')
      if (!words.length) return side
      const svg = await standalone(job, board, i, format, { px: 900, vector: false, width: w, clip: true, hidden: new Set(words.map((e) => e.id)) })
      const bitmap = await createImageBitmap(await raster(svg, w, h, 'image/png'))
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(bitmap, 0, 0)
      const recolor = new Map<string, string>()
      for (const e of words) {
        const ink = fitWords(e, plan, job.facts, measure).ink
        const x = Math.max(0, Math.round((ink.x - format.trim.x) * k))
        const y = Math.max(0, Math.round((ink.y - format.trim.y) * k))
        const bw = Math.min(w - x, Math.max(1, Math.round(ink.w * k)))
        const bh = Math.min(h - y, Math.max(1, Math.round(ink.h * k)))
        if (bw < 1 || bh < 1) continue
        const px = g.getImageData(x, y, bw, bh).data
        const behind: number[] = []
        const step = Math.max(1, Math.floor((bw * bh) / 400))
        for (let p = 0; p < bw * bh; p += step) behind.push(light(px[p * 4], px[p * 4 + 1], px[p * 4 + 2]))
        const lost = (hex: string) => {
          const l = lightOf(hex)
          return behind.filter((b) => ratio(b, l) < READS).length / behind.length
        }
        const now = lost(e.color)
        if (now < 0.3) continue
        const best = plan.palette.map((c) => ({ hex: c.hex, lost: lost(c.hex), gap: Math.abs(lightOf(c.hex) - behind[behind.length >> 1]) })).sort((a, b) => a.lost - b.lost || b.gap - a.gap)[0]
        if (best && best.lost < now - 0.15) recolor.set(e.id, best.hex)
      }
      return recolor.size ? { ...side, els: side.els.map((e) => (e.t === 'words' && recolor.has(e.id) ? { ...e, color: recolor.get(e.id)!, inside: undefined } : e)) } : side
    }),
  )
  return { ...board, sides }
}

/** The board as it really renders, plus what measured wrong: what the second look sees. */
export async function look(job: Job, board: Board, longEdge: number): Promise<{ images: string[]; problems: string[] }> {
  const format = formatOf(board.format)!
  await loadFonts(job.plan!)
  const k = longEdge / Math.max(format.trim.w, format.trim.h)
  const images = await Promise.all(
    board.sides.map(async (_, i) => {
      const w = Math.round(format.trim.w * k)
      const h = Math.round(format.trim.h * k)
      const svg = await standalone(job, board, i, format, { px: 900, vector: false, width: w, clip: true })
      return dataUrl(await raster(svg, w, h, 'image/jpeg', 0.85))
    }),
  )
  const problems = board.sides.flatMap((s) => checkSide(s, format, job.plan!, job.facts, measure).map((t) => (board.sides.length > 1 ? `${s.label}: ${t}` : t)))
  return { images, problems }
}

/** Finished pixels for one side. Print keeps its bleed and aims for 300 DPI. */
export async function sideImage(job: Job, board: Board, side: number, type: 'image/png' | 'image/jpeg'): Promise<{ blob: Blob; w: number; h: number }> {
  const format = formatOf(board.format)!
  let w = format.px?.w ?? 0
  let h = format.px?.h ?? 0
  if (format.spec) {
    const inches = { w: format.spec.widthIn + 2 * format.spec.bleedIn, h: format.spec.heightIn + 2 * format.spec.bleedIn }
    const dpi = Math.min(300, 6000 / Math.max(inches.w, inches.h))
    w = Math.round(inches.w * dpi)
    h = Math.round(inches.h * dpi)
  }
  const svg = await standalone(job, board, side, format, { px: null, vector: true, width: w, clip: false })
  return { blob: await raster(svg, w, h, type, 0.94), w, h }
}

export async function sideVector(job: Job, board: Board, side: number): Promise<Blob> {
  const format = formatOf(board.format)!
  return new Blob([await standalone(job, board, side, format, { px: null, vector: true, width: Math.round(format.W), clip: false })], { type: 'image/svg+xml' })
}
