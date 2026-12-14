/**
 * The cloud on the way in: a few thousand pixels that drift about together, gather into a
 * picture of what's being talked about, and come apart again. Each is on a spring toward
 * where it belongs right now, so anything can change its mind halfway and it still flows.
 * Moved here and drawn as square points in one WebGL call, which an old laptop can hold.
 */

const VERT = `attribute vec3 p;attribute vec3 c;uniform vec2 s;varying vec3 v;
void main(){gl_Position=vec4(p.x/s.x*2.-1.,1.-p.y/s.y*2.,0.,1.);gl_PointSize=p.z;v=c;}`
const FRAG = `precision mediump float;varying vec3 v;void main(){gl_FragColor=vec4(v,1.);}`

/** What to gather into: a picture, or part of one. */
export type Shape = { img: CanvasImageSource; x: number; y: number; w: number; h: number; flat?: boolean }
type Area = { x: number; y: number; w: number; h: number }

const LOBES = 5

export class PixelCloud {
  private gl: WebGLRenderingContext
  private n: number
  private dpr = 1
  private W = 1
  private H = 1
  private area: Area = { x: 0, y: 0, w: 1, h: 1 }
  // Where each is, how it's moving, and its place in the picture (x and y from -0.5 to 0.5).
  private at: Float32Array
  private v: Float32Array
  private home: Float32Array
  private inIt: Uint8Array
  private wait: Float32Array
  private seed: Float32Array
  private loose: Float32Array
  private rgb: Float32Array
  private toRgb: Float32Array
  private size: Float32Array
  private out: Float32Array
  private cell = 0
  /** Half the width and height of the picture, for what floats around it. */
  private half = [0.5, 0.5]
  /** The ones with another behind them, which can lift off without leaving a hole. */
  private spare: Uint8Array
  private shape: Shape | null = null
  private since = 0
  private t = Math.random() * 50
  private last = 0
  private raf = 0
  private hand: { x: number; y: number } | null = null
  private lean = 0
  private spin = 0
  private spinTo = 0
  private gone = 0
  private posBuf: WebGLBuffer
  private colBuf: WebGLBuffer
  private grid = document.createElement('canvas')

  constructor(
    private canvas: HTMLCanvasElement,
    /** Pictures to take the first colors from, so it's never gray. */
    colors: Shape,
    private still: boolean,
  ) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, powerPreference: 'low-power' })
    if (!gl) throw new Error('No WebGL')
    this.gl = gl
    const n = (this.n = window.innerWidth < 760 ? 5200 : 7200)
    this.at = new Float32Array(n * 3)
    this.v = new Float32Array(n * 3)
    this.home = new Float32Array(n * 3)
    this.inIt = new Uint8Array(n)
    this.spare = new Uint8Array(n)
    this.wait = new Float32Array(n)
    this.seed = new Float32Array(n)
    this.loose = new Float32Array(n * 3)
    this.rgb = new Float32Array(n * 3)
    this.toRgb = new Float32Array(n * 3)
    this.size = new Float32Array(n)
    this.out = new Float32Array(n * 3)
    const first = this.cells(colors, 128)
    for (let i = 0; i < n; i++) {
      this.seed[i] = Math.random()
      // Thick in the middle and thin at the edges, like a cloud.
      const a = Math.random() * 6.283
      const b = Math.acos(2 * Math.random() - 1)
      const r = Math.pow(Math.random(), 0.62)
      this.loose.set([r * Math.sin(b) * Math.cos(a), r * Math.sin(b) * Math.sin(a), r * Math.cos(b)], i * 3)
      const c = first.length ? first[(Math.random() * first.length) | 0] : [0, 0, 0.4, 0.5, 0.6]
      this.rgb.set(c.slice(2, 5), i * 3)
      this.toRgb.set(c.slice(2, 5), i * 3)
    }
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.bindAttribLocation(prog, 0, 'p')
    gl.bindAttribLocation(prog, 1, 'c')
    gl.linkProgram(prog)
    gl.useProgram(prog)
    this.where = gl.getUniformLocation(prog, 's')
    const buf = (loc: number, size: number) => {
      const b = gl.createBuffer()!
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, size, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0)
      return b
    }
    this.posBuf = buf(0, this.out.byteLength)
    this.colBuf = buf(1, this.rgb.byteLength)
  }
  private where: WebGLUniformLocation | null
  private started = false

  /** The canvas's size, and the part of it the cloud should keep to. */
  fit(W: number, H: number, area: Area) {
    this.area = area
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (W !== this.W || H !== this.H || dpr !== this.dpr) {
      this.W = W
      this.H = H
      this.dpr = dpr
      this.canvas.width = Math.round(W * dpr)
      this.canvas.height = Math.round(H * dpr)
      this.gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    }
    if (!this.started) {
      this.started = true
      // Already in the air when the page opens.
      for (let i = 0; i < this.n; i++) {
        this.at[i * 3] = area.x + area.w / 2 + this.loose[i * 3] * area.w * 0.5
        this.at[i * 3 + 1] = area.y + area.h / 2 + this.loose[i * 3 + 1] * area.h * 0.5
      }
      if (!this.still) this.raf = requestAnimationFrame(this.tick)
    }
    if (this.still) this.settle()
  }

  /** The solid pixels of a picture, few enough that there's one of ours for each: [x, y, r, g, b], middle at 0. */
  private cells(s: Shape, across: number): number[][] {
    const k = across / Math.max(s.w, s.h)
    const w = Math.max(1, Math.round(s.w * k))
    const h = Math.max(1, Math.round(s.h * k))
    this.grid.width = w
    this.grid.height = h
    const g = this.grid.getContext('2d', { willReadFrequently: true })!
    g.imageSmoothingQuality = 'high'
    g.drawImage(s.img, s.x, s.y, s.w, s.h, 0, 0, w, h)
    const d = g.getImageData(0, 0, w, h).data
    const list: number[][] = []
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4
        if (d[o + 3] > 120) list.push([(x + 0.5 - w / 2) / across, (y + 0.5 - h / 2) / across, d[o] / 255, d[o + 1] / 255, d[o + 2] / 255])
      }
    return list
  }

  /** Gather into a picture, or with null, come apart and drift. */
  show(s: Shape | null) {
    if (s === this.shape) return
    this.shape = s
    this.since = this.t
    if (s) {
      let across = 92
      let list = this.cells(s, across)
      const most = this.n * 0.86
      if (list.length > most) {
        across = Math.floor(across * Math.sqrt(most / list.length))
        list = this.cells(s, across)
      } else if (s.flat && list.length) {
        // A logo is mostly air, so there's enough to draw its small words finer.
        across = Math.floor(Math.min(190, across * Math.sqrt(most / list.length)))
        list = this.cells(s, across)
      }
      const long = Math.max(s.w, s.h)
      this.half = [Math.max(0.28, s.w / long / 2), Math.max(0.28, s.h / long / 2)]
      this.cell = 1 / across
      for (let i = list.length - 1; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0
        ;[list[i], list[j]] = [list[j], list[i]]
      }
      // Any of them might be picked: which ones stay out changes every time.
      const off = (Math.random() * this.n) | 0
      this.inIt.fill(0)
      this.spare.fill(0)
      // Nearly all of them go in, several to a spot if need be. Many left loose look like flies.
      const taken = this.n * 0.983
      for (let m = 0; m < this.n; m++) {
        const i = (m + off) % this.n
        const c = list[m % (list.length || 1)]
        if (!c) break
        this.toRgb.set(c.slice(2, 5), i * 3)
        if (m >= taken) continue
        this.inIt[i] = 1
        this.spare[i] = m >= list.length ? 1 : 0
        const light = c[2] * 0.3 + c[3] * 0.55 + c[4] * 0.15
        const r2 = (c[0] * c[0] + c[1] * c[1]) / 0.28
        // Rounded toward whoever's looking, so it has a front when it turns.
        this.home.set([c[0], c[1], (s.flat ? 0 : 0.2 * Math.sqrt(Math.max(0, 1 - r2))) + light * 0.05], i * 3)
        this.wait[i] = this.seed[i] * 0.45 + (c[1] + 0.5) * 0.25
      }
    }
    if (this.still) this.settle()
  }

  /** A nudge, as when a key is pressed. */
  nudge(force = 1) {
    const cx = this.area.x + this.area.w / 2
    const cy = this.area.y + this.area.h / 2
    for (let i = 0; i < this.n; i++) {
      if (Math.random() > 0.4) continue
      const x = this.at[i * 3] - cx
      const y = this.at[i * 3 + 1] - cy
      const k = ((60 + Math.random() * 150) * force) / (Math.hypot(x, y) + 30)
      this.v[i * 3] += x * k
      this.v[i * 3 + 1] += y * k
      this.v[i * 3 + 2] += (Math.random() - 0.3) * 200 * force
    }
  }
  /** Where a finger or the mouse is, in the canvas. */
  touch(p: { x: number; y: number } | null) {
    this.hand = p
  }
  /** Round and round while something's on its way. */
  churn(on: boolean) {
    this.spinTo = on ? 1 : 0
  }
  /** Off it goes: over the whole screen and out, as the making starts. */
  leave() {
    this.shape = null
    this.gone = this.t
    for (let i = 0; i < this.n; i++) {
      const a = Math.random() * 6.283
      const f = 200 + Math.random() * 1500
      this.v[i * 3] += Math.cos(a) * f
      this.v[i * 3 + 1] += Math.sin(a) * f
    }
  }
  stop() {
    cancelAnimationFrame(this.raf)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick)
    const dt = Math.min(0.033, this.last ? (now - this.last) / 1000 : 0.016)
    this.last = now
    this.t += dt
    this.step(dt)
    this.draw()
  }
  /** Straight to where everything belongs, for people who'd rather nothing moved. */
  private settle() {
    if (!this.started) return
    this.since = this.t - 10
    this.step(0)
    this.rgb.set(this.toRgb)
    this.draw()
  }

  private step(dt: number) {
    const { at, v, home, loose, seed, rgb, toRgb, size, area: A, t, n } = this
    const F = Math.min(A.h * 0.96, A.w * 0.86, 480)
    const cx = A.x + A.w / 2
    const cy = A.y + A.h / 2
    const wide = Math.min(A.w * 0.5, 470)
    const tall = A.h * 0.5
    this.spin += (this.spinTo - this.spin) * Math.min(1, dt * 3)
    const lean = this.hand ? Math.max(-1, Math.min(1, (this.hand.x - cx) / (A.w / 2))) : 0
    this.lean += (lean - this.lean) * Math.min(1, dt * 4)
    const yaw = Math.sin(t * 0.62) * 0.38 + this.lean * 0.42
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const roll = Math.sin(t * 0.47) * 0.045
    const bob = Math.sin(t * 0.9) * F * 0.018
    const breath = 1 + Math.sin(t * 1.15) * 0.012
    // The cloud is a handful of clumps that wander through each other.
    const lx: number[] = []
    const ly: number[] = []
    const lr: number[] = []
    const turn: number[] = []
    for (let L = 0; L < LOBES; L++) {
      lx.push(Math.sin(t * (0.21 + L * 0.037) + L * 2.4) * 0.52 * wide)
      ly.push(Math.sin(t * (0.29 + L * 0.031) + L * 1.7 + 1) * 0.34 * tall)
      lr.push(0.48 + 0.15 * Math.sin(t * 0.4 + L * 1.9))
      turn.push(t * (0.16 + L * 0.05) * (L % 2 ? -1 : 1) + this.spin * t * 1.6)
    }
    const gather = !!this.shape
    const age = t - this.since
    const left = this.gone ? t - this.gone : 0
    const hand = this.hand
    const fade = Math.min(1, dt * 3.2)
    for (let i = 0; i < n; i++) {
      const o = i * 3
      const s = seed[i]
      const held = gather && this.inIt[i] && age > this.wait[i]
      let x: number, y: number, z: number, k: number, c: number, want: number
      if (held) {
        // It breathes, and now and then a grain lifts off, floats a little way and lands again.
        const turnOf = (t * 0.06 + s * 7) % 1
        const up = this.spare[i] && turnOf < 0.18 && i % 6 === 0 ? Math.sin((turnOf / 0.18) * Math.PI) ** 2 : 0
        const hx = home[o] * F * (breath + up * 0.12)
        const hy = home[o + 1] * F * (breath + up * 0.12) - up * F * 0.035
        const hz = home[o + 2] * F + Math.sin(hx * 0.03 + hy * 0.02 - t * 2.1) * F * 0.012
        const rx = hx * cos + hz * sin
        x = cx + rx - hy * roll
        y = cy + hy + rx * roll + bob
        z = hz * cos - hx * sin
        k = 34 + s * 60
        c = 1.8 * Math.sqrt(k)
        want = this.cell * F * 1.03
      } else if (gather && !this.inIt[i]) {
        // The few left over go slowly round it together, close in, like dust in the light.
        const a = s * 6.283 * 13 + t * 0.09
        const r = 1.12 + ((s * 97) % 1) * 0.3
        x = cx + Math.cos(a) * (this.half[0] * F * r + 14)
        y = cy + Math.sin(a) * (this.half[1] * F * r + 14) + Math.sin(t * 0.5 + s * 40) * 5 + bob
        z = Math.sin(a) * 60
        k = 7
        c = 5.2
        want = 1.3 + ((s * 31) % 1) * 1.1
      } else {
        const L = i % LOBES
        const a = turn[L]
        const ox = loose[o] * Math.cos(a) - loose[o + 2] * Math.sin(a)
        const oz = loose[o] * Math.sin(a) + loose[o + 2] * Math.cos(a)
        x = lx[L] + ox * lr[L] * wide * 0.95
        y = ly[L] + loose[o + 1] * lr[L] * tall * 1.15
        // Drifting in sheets, not as separate dots.
        x = cx + x + Math.sin(y * 0.021 + t * 0.8 + L) * 20
        y = cy + y + Math.sin(x * 0.014 - t * 0.7) * 16
        z = oz * 110
        k = 5 + s * 7
        c = 3.6
        want = 1.8 + s * s * 4.6
      }
      if (left) {
        k = 0
        c = 1.4
        want = 0
      }
      if (dt) {
        const dx = x - at[o]
        const dy = y - at[o + 1]
        // Coming in on a curve.
        const curl = held ? 9 * Math.min(1, Math.max(0, (Math.abs(dx) + Math.abs(dy) - 14) / 40)) : 0
        v[o] += (dx * k - v[o] * c - dy * curl) * dt
        v[o + 1] += (dy * k - v[o + 1] * c + dx * curl) * dt
        v[o + 2] += ((z - at[o + 2]) * k - v[o + 2] * c) * dt
        if (hand) {
          const hx = at[o] - hand.x
          const hy = at[o + 1] - hand.y
          const d2 = hx * hx + hy * hy
          if (d2 < 5600) {
            const f = ((1 - d2 / 5600) * 5200 * dt) / (Math.sqrt(d2) + 8)
            v[o] += hx * f
            v[o + 1] += hy * f
            v[o + 2] += 600 * dt
          }
        }
        at[o] += v[o] * dt
        at[o + 1] += v[o + 1] * dt
        at[o + 2] += v[o + 2] * dt
        size[i] += (want - size[i]) * Math.min(1, dt * (left ? 1.7 : 5))
        for (let q = o; q < o + 3; q++) rgb[q] += (toRgb[q] - rgb[q]) * fade
      } else {
        at[o] = x
        at[o + 1] = y
        at[o + 2] = z
        size[i] = want
      }
      const p = 1 + at[o + 2] / 900
      this.out[o] = cx + (at[o] - cx) * p
      this.out[o + 1] = cy + (at[o + 1] - cy) * p
      this.out[o + 2] = Math.max(0, size[i] * p * this.dpr)
    }
  }

  private draw() {
    const gl = this.gl
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform2f(this.where, this.W, this.H)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.out)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.colBuf)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.rgb)
    gl.drawArrays(gl.POINTS, 0, this.n)
  }
}
