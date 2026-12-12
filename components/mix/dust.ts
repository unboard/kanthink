import { sized } from '@/lib/mix/browser'

/**
 * The particles. An ingredient breaks into specks of its own color, streams down to a
 * canvas and settles back into shape where the layout wants it.
 *
 * One canvas over the whole page, one array, one loop that stops when nothing is
 * moving. Specks are sampled from a 64px copy of the picture, so it stays cheap on
 * integrated graphics.
 */

interface Speck {
  x0: number
  y0: number
  x1: number
  y1: number
  /** Bend of the path. */
  bx: number
  by: number
  size0: number
  size1: number
  color: string
  start: number
  span: number
}

interface Drift {
  a: number
  r: number
  y: number
  v: number
  size: number
  color: string
  /** The clump it has joined, or -1 while it's loose. */
  knot: number
  /** When its clump turned into an ingredient. */
  gone: number
}

/** Loose specks drawing together where an ingredient is about to be. */
interface Knot {
  x: number
  y: number
  born: number
  ph: number
}

/** A speck of an ingredient that's been put away: it flies up, then floats about until it's called back. */
interface Mote {
  url: string
  u: number
  v: number
  /** Widths of the strip per second, either way. */
  roam: number
  ph: number
  size: number
  color: string
  from: { x: number; y: number } | null
  to: { x: number; y: number } | null
  bend: number
  start: number
  span: number
  /** Only along for the flight. */
  brief: boolean
}

type Dot = [u: number, v: number, color: string]
export type Rect = { left: number; top: number; width: number; height: number }

const MAX_DOTS = 190
const samples = new Map<string, Promise<Dot[]>>()

function sample(url: string): Promise<Dot[]> {
  let hit = samples.get(url)
  if (!hit) {
    hit = (async () => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.src = sized(url, 64)
      await img.decode()
      const k = 26 / Math.max(img.width, img.height)
      const w = Math.max(3, Math.round(img.width * k))
      const h = Math.max(3, Math.round(img.height * k))
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(img, 0, 0, w, h)
      const px = g.getImageData(0, 0, w, h).data
      const dots: Dot[] = []
      for (let i = 0; i < w * h; i++) {
        if (px[i * 4 + 3] < 70) continue
        dots.push([((i % w) + 0.5) / w, (Math.floor(i / w) + 0.5) / h, `rgb(${px[i * 4]},${px[i * 4 + 1]},${px[i * 4 + 2]})`])
      }
      while (dots.length > MAX_DOTS) dots.splice(Math.floor(Math.random() * dots.length), 1)
      return dots
    })().catch(() => [] as Dot[])
    samples.set(url, hit)
  }
  return hit
}

const rand = (a: number, b: number) => a + Math.random() * (b - a)
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

export class Dust {
  private specks: Speck[] = []
  private drift: Drift[] = []
  private swirl: (() => Rect | null) | null = null
  private knots = new Map<number, Knot>()
  private fade = 0
  private motes: Mote[] = []
  private home: (() => Rect | null) | null = null
  private odd = false
  private raf = 0
  private g: CanvasRenderingContext2D
  private dpr = 1
  private colors = ['#1b2326', '#e5482d', '#f2b705', '#2a8fbd', '#7a8b86']
  private still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!
    this.resize()
  }

  resize = () => {
    this.dpr = Math.min(1.5, window.devicePixelRatio || 1)
    this.canvas.width = Math.round(window.innerWidth * this.dpr)
    this.canvas.height = Math.round(window.innerHeight * this.dpr)
    // Sized by what's drawn: 100vh on a phone is taller than the window while the address bar shows.
    this.canvas.style.width = `${window.innerWidth}px`
    this.canvas.style.height = `${window.innerHeight}px`
    if (this.motes.length) this.wake()
  }

  palette(colors: string[]) {
    if (!colors.length) return
    this.colors = colors
    for (const d of this.drift) d.color = colors[Math.floor(Math.random() * colors.length)]
  }

  /** A slow swirl of loose specks while there's nothing to hold yet. Null lets it go. */
  swirlIn(area: (() => Rect | null) | null) {
    this.swirl = area
    if (!area) this.knots.clear()
    if (!area || this.still) return
    if (!this.drift.length)
      this.drift = Array.from({ length: 640 }, () => ({
        a: Math.random() * Math.PI * 2,
        r: Math.sqrt(Math.random()),
        y: rand(-1, 1),
        v: rand(0.1, 0.32),
        size: rand(1.4, 4.2),
        color: this.colors[Math.floor(Math.random() * this.colors.length)],
        knot: -1,
        gone: 0,
      }))
    this.wake()
  }

  /** The loose specks start clumping, about where ingredients will come out. `keep` is already taken. */
  gather(keep: Rect[]) {
    const box = this.swirl?.()
    if (!box || this.still) return
    const cell = box.width < 640 ? 138 : 215
    const cols = Math.max(2, Math.round(box.width / cell))
    const rows = Math.max(2, Math.round(box.height / cell))
    const now = performance.now()
    this.knots.clear()
    for (let i = 0; i < cols * rows; i++) {
      const x = ((i % cols) + 0.5 + rand(-0.2, 0.2) + (Math.floor(i / cols) % 2 ? 0.12 : -0.12)) / cols
      const y = (Math.floor(i / cols) + 0.5 + rand(-0.2, 0.2)) / rows
      const px = box.left + x * box.width
      const py = box.top + y * box.height
      if (keep.some((r) => px > r.left - 24 && px < r.left + r.width + 24 && py > r.top - 24 && py < r.top + r.height + 24)) continue
      this.knots.set(i, { x, y, born: now + Math.random() * 5000, ph: Math.random() * 99 })
    }
    const ids = [...this.knots.keys()]
    // One in six stays loose, so there's always something drifting between.
    this.drift.forEach((d, i) => (d.knot = ids.length && i % 6 ? ids[i % ids.length] : -1))
  }

  /** The clump nearest to where an ingredient is going. It's used up by this. */
  take(to: Rect, delay = 0): Rect | null {
    const box = this.swirl?.()
    if (!box || !this.knots.size) return null
    const now = performance.now()
    let best = -1
    let near = Infinity
    for (const [i, k] of this.knots) {
      const d = Math.hypot(box.left + k.x * box.width - to.left - to.width / 2, box.top + k.y * box.height - to.top - to.height / 2)
      if (d < near) [best, near] = [i, d]
    }
    const k = this.knots.get(best)!
    this.knots.delete(best)
    for (const d of this.drift) if (d.knot === best) d.gone = now + delay
    const r = this.reach(box)
    return { left: box.left + k.x * box.width - r, top: box.top + k.y * box.height - r, width: r * 2, height: r * 2 }
  }

  private reach = (box: Rect) => (box.width < 640 ? 22 : 34)

  /** Resolves when the piece has landed. */
  async send(url: string, from: Rect, to: Rect, delay = 0): Promise<void> {
    if (this.still || document.hidden || to.width < 2 || to.height < 2) return
    const dots = await sample(url)
    if (!dots.length) return
    const now = performance.now() + delay
    const span = 1050
    const s0 = Math.max(1.5, Math.min(from.width, from.height) / 20)
    const s1 = Math.max(1.8, Math.min(14, Math.max(to.width, to.height) / 24))
    const lean = rand(-1, 1) * Math.min(180, window.innerWidth * 0.2)
    for (const [u, v, color] of dots) {
      const x0 = from.left + u * from.width
      const y0 = from.top + v * from.height
      const x1 = to.left + u * to.width
      const y1 = to.top + v * to.height
      this.specks.push({
        x0, y0, x1, y1,
        bx: (x0 + x1) / 2 + lean + rand(-50, 50),
        by: Math.min(y0, y1) - rand(10, 90) + (y1 - y0) * 0.25,
        size0: s0, size1: s1 * rand(0.7, 1.15), color,
        start: now + Math.random() * 260,
        span: span * rand(0.85, 1.1),
      })
    }
    this.wake()
    await new Promise((r) => setTimeout(r, delay + span + 130))
  }

  /** Have the specks ready, so putting things away starts at once. */
  ready(urls: string[]) {
    for (const u of urls) void sample(u)
  }

  /** Ingredients come apart and float up to `home`. */
  lift(items: { url: string; rect: Rect }[], home: () => Rect | null) {
    this.home = home
    for (const { url, rect } of items)
      void sample(url).then((dots) => {
        if (this.home !== home || !dots.length) return
        const now = performance.now()
        const late = Math.random() * 260
        for (let i = 0; i < Math.min(34, dots.length); i++) {
          const [u, v, color] = dots[Math.floor(Math.random() * dots.length)]
          this.motes.push({
            url, color, brief: i >= 8,
            u: Math.random(), v: Math.random(), roam: rand(0.003, 0.014) * (Math.random() < 0.5 ? -1 : 1), ph: Math.random() * 99,
            size: rand(2.4, 6),
            from: { x: rect.left + u * rect.width, y: rect.top + v * rect.height }, to: null,
            bend: rand(-70, 70), start: now + late + Math.random() * 200, span: this.still ? 1 : rand(700, 1150),
          })
        }
        this.wake()
      })
  }

  /** And back down into their shapes. */
  lower(items: { url: string; rect: Rect }[]) {
    const at = new Map(items.map((i) => [i.url, i.rect]))
    const now = performance.now()
    for (const m of this.motes) {
      const r = at.get(m.url)
      const here = this.float(m, now)
      m.from = here ?? m.from
      m.to = r ? { x: r.left + Math.random() * r.width, y: r.top + Math.random() * r.height } : { x: (here?.x ?? 0) + m.bend, y: (here?.y ?? 0) + 120 }
      m.brief = true
      m.start = now + Math.random() * 180
      m.span = this.still ? 1 : rand(520, 820)
    }
    this.wake()
  }

  /** Gone without ceremony, when another mix opens. */
  clear() {
    this.motes = []
    this.home = null
    this.specks = []
    this.drift = []
    this.knots.clear()
    if (this.swirl) this.swirlIn(this.swirl)
    this.wake()
  }

  private float(m: Mote, t: number, box = this.home?.()) {
    if (!box) return null
    const s = this.still ? 0 : t / 1000
    const u = (((m.u + s * m.roam) % 1) + 1) % 1
    return { x: box.left - 20 + u * (box.width + 40), y: box.top + 8 + m.v * (box.height - 16) + Math.sin(s * 0.7 + m.ph) * 5 }
  }

  private wake() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (t: number) => {
    const { g, dpr } = this
    const home = this.motes.length ? (this.home?.() ?? null) : null
    const calm = !!home && !this.specks.length && !this.swirl && this.fade <= 0 && this.motes.every((m) => !m.brief && t > m.start + m.span)
    // Floating about needs half the frames and only its own strip, and sits under menus.
    this.canvas.style.zIndex = calm ? '1' : ''
    this.odd = !this.odd
    if (calm && this.odd && !this.still) {
      this.raf = requestAnimationFrame(this.frame)
      return
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (calm && this.calm) g.clearRect(0, home.top - 12, window.innerWidth, home.height + 24)
    else g.clearRect(0, 0, window.innerWidth, window.innerHeight)
    this.calm = calm

    const area = this.swirl?.()
    this.fade = Math.max(0, Math.min(1, this.fade + (area ? 0.03 : -0.025)))
    if (this.fade > 0 && this.drift.length) {
      const box = area ?? this.last
      if (box) {
        this.last = box
        const cx = box.left + box.width / 2
        const cy = box.top + box.height / 2
        const rx = Math.min(box.width * 0.46, Math.max(520, box.height * 0.8))
        const ry = box.height * 0.36
        g.globalAlpha = 0.8 * this.fade
        const reach = this.reach(box)
        let left = 0
        for (const d of this.drift) {
          const out = d.gone ? Math.max(0, (t - d.gone) / 600) : 0
          if (out >= 1) continue
          this.drift[left++] = d
          const a = d.a + (t / 1000) * d.v
          let x = cx + Math.cos(a) * rx * d.r
          let size = d.size
          let y = cy + Math.sin(a) * ry * d.r * 0.55 + d.y * ry * 0.45 + Math.sin(a * 2 + d.r * 9) * 8
          const k = d.knot < 0 ? null : (this.knots.get(d.knot) ?? (d.gone ? this.spent(d) : null))
          if (k) {
            // Drawn in one by one, then turning slowly round each other.
            const e = ease(Math.max(0, Math.min(1, (t - k.born - d.r * 1600) / 2600)))
            const b = a * 3
            const r = reach * d.r * (1 + 0.12 * Math.sin(t / 900 + k.ph))
            x += (box.left + k.x * box.width + Math.cos(b) * r - x) * e
            y += (box.top + k.y * box.height + Math.sin(b) * r + Math.sin(t / 1400 + k.ph) * 5 - y) * e
            size *= 1 + 0.55 * e
            this.where.set(d, k)
          }
          g.globalAlpha = 0.8 * this.fade * (1 - out)
          g.fillStyle = d.color
          g.fillRect(x, y, size, size)
        }
        this.drift.length = left
      }
    }

    let live = 0
    for (const s of this.specks) {
      const p = (t - s.start) / s.span
      if (p >= 1) continue
      this.specks[live++] = s
      if (p <= 0) continue
      const e = ease(p)
      const q = 1 - e
      const x = q * q * s.x0 + 2 * q * e * s.bx + e * e * s.x1
      const y = q * q * s.y0 + 2 * q * e * s.by + e * e * s.y1
      const size = s.size0 + (s.size1 - s.size0) * e
      g.globalAlpha = p < 0.1 ? p * 10 : p > 0.94 ? (1 - p) / 0.06 : 1
      g.fillStyle = s.color
      g.fillRect(x - size / 2, y - size / 2, size, size)
    }
    this.specks.length = live
    g.globalAlpha = 1

    let kept = 0
    for (const m of this.motes) {
      const p = Math.max(0, Math.min(1, (t - m.start) / m.span))
      if (p >= 1 && m.brief) continue
      this.motes[kept++] = m
      const end = m.to ?? this.float(m, t, home)
      if (!end) continue
      let { x, y } = end
      let size = m.size
      g.globalAlpha = 0.9
      if (p < 1 && m.from) {
        const e = ease(p)
        const q = 1 - e
        x = q * m.from.x + e * end.x + Math.sin(e * Math.PI) * m.bend
        y = q * m.from.y + e * end.y
        if (m.brief) {
          size *= m.to ? 1 + e * 0.5 : 1 - e * 0.4
          g.globalAlpha = p > 0.8 ? (1 - p) / 0.2 : 0.9
        }
      }
      g.fillStyle = m.color
      g.fillRect(x - size / 2, y - size / 2, size, size)
    }
    this.motes.length = kept
    g.globalAlpha = 1

    if (live || this.fade > 0 || area || (kept && !(this.still && calm))) this.raf = requestAnimationFrame(this.frame)
    else {
      this.raf = 0
      this.drift = []
    }
  }
  private where = new WeakMap<Drift, Knot>()
  private spent = (d: Drift) => this.where.get(d) ?? null
  private last: Rect | null = null
  private calm = false

  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }
}
