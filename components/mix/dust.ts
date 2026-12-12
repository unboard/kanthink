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
}

type Dot = [u: number, v: number, color: string]
type Rect = { left: number; top: number; width: number; height: number }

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
  private fade = 0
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
  }

  palette(colors: string[]) {
    if (!colors.length) return
    this.colors = colors
    for (const d of this.drift) d.color = colors[Math.floor(Math.random() * colors.length)]
  }

  /** A slow swirl of loose specks while there's nothing to hold yet. Null lets it go. */
  swirlIn(area: (() => Rect | null) | null) {
    this.swirl = area
    if (!area || this.still) return
    if (!this.drift.length)
      this.drift = Array.from({ length: 320 }, () => ({
        a: Math.random() * Math.PI * 2,
        r: Math.sqrt(Math.random()),
        y: rand(-1, 1),
        v: rand(0.1, 0.32),
        size: rand(1.4, 4.2),
        color: this.colors[Math.floor(Math.random() * this.colors.length)],
      }))
    this.wake()
  }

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

  private wake() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (t: number) => {
    const { g, dpr } = this
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, window.innerWidth, window.innerHeight)

    const area = this.swirl?.()
    this.fade = Math.max(0, Math.min(1, this.fade + (area ? 0.03 : -0.025)))
    if (this.fade > 0 && this.drift.length) {
      const box = area ?? this.last
      if (box) {
        this.last = box
        const cx = box.left + box.width / 2
        const cy = box.top + box.height / 2
        const rx = Math.min(box.width * 0.46, 520)
        const ry = box.height * 0.36
        g.globalAlpha = 0.8 * this.fade
        for (const d of this.drift) {
          const a = d.a + (t / 1000) * d.v
          g.fillStyle = d.color
          g.fillRect(cx + Math.cos(a) * rx * d.r, cy + Math.sin(a) * ry * d.r * 0.55 + d.y * ry * 0.45 + Math.sin(a * 2 + d.r * 9) * 8, d.size, d.size)
        }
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

    if (live || this.fade > 0 || area) this.raf = requestAnimationFrame(this.frame)
    else {
      this.raf = 0
      this.drift = []
    }
  }
  private last: Rect | null = null

  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }
}
