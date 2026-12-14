/**
 * The shape drawer: every plain form a canvas can be built with, drawn by us instead of
 * bought again for each mix. Each one is a function of the size it's wanted at, so a wide
 * scalloped band has more scallops rather than stretched ones, and a ticket keeps round
 * notches however long it gets. Adding one here is all it takes: the designer model is
 * told about it, and it turns up in the editor.
 */

type Draw = (w: number, h: number) => string
export interface LibShape {
  key: string
  /** For the designer and for screen readers. */
  about: string
  /** Where words sit comfortably, as fractions of the box: x, y, w, h. */
  hold?: [number, number, number, number]
  draw: Draw
}

type P = [number, number]
const n = (v: number) => String(Math.round(v * 10) / 10)
const line = (pts: P[]) => `M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`
const TAU = Math.PI * 2
const least = Math.min

/** The same "random" every time, so a torn edge doesn't change while it's dragged. */
const rand = (seed: number) => {
  let s = seed * 7919 + 17
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}

/** A closed curve through points. */
const round = (pts: P[], t = 1) => {
  const N = pts.length
  let d = `M${n(pts[0][0])} ${n(pts[0][1])}`
  for (let i = 0; i < N; i++) {
    const [a, b, c, e] = [pts[(i - 1 + N) % N], pts[i], pts[(i + 1) % N], pts[(i + 2) % N]]
    d += `C${n(b[0] + ((c[0] - a[0]) / 6) * t)} ${n(b[1] + ((c[1] - a[1]) / 6) * t)} ${n(c[0] - ((e[0] - b[0]) / 6) * t)} ${n(c[1] - ((e[1] - b[1]) / 6) * t)} ${n(c[0])} ${n(c[1])}`
  }
  return `${d}Z`
}
/** Points round an ellipse that fills the box, each at its own share of the radius. */
const ring = (w: number, h: number, count: number, r: (i: number) => number, from = -Math.PI / 2): P[] =>
  Array.from({ length: count }, (_, i) => {
    const a = from + (i / count) * TAU
    return [w / 2 + (Math.cos(a) * w * r(i)) / 2, h / 2 + (Math.sin(a) * h * r(i)) / 2]
  })
/** A point out along an arm from the middle, and off to its side, as fractions of the box. */
const arm = (w: number, h: number, a: number) => (r: number, o: number): P => [w / 2 + (Math.cos(a) * r - Math.sin(a) * o) * w, h / 2 + (Math.sin(a) * r + Math.cos(a) * o) * h]
/** Points given as percentages of the box. */
const pct = (pts: P[]): Draw => (w, h) => line(pts.map(([x, y]) => [(x / 100) * w, (y / 100) * h]))
const curve = (pts: P[]): Draw => (w, h) => round(pts.map(([x, y]) => [(x / 100) * w, (y / 100) * h]))
/** Path commands in fractions of the box: numbers come in x y pairs. */
const path = (d: string): Draw => (w, h) => {
  let i = 0
  return d.replace(/-?\d*\.?\d+/g, (v) => n(+v * (i++ % 2 ? h : w)))
}
const box = (x: number, y: number, w: number, h: number, r = 0) => {
  const q = Math.max(0, least(r, w / 2, h / 2))
  if (!q) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`
  const a = `a${n(q)} ${n(q)} 0 0 1`
  return `M${n(x + q)} ${n(y)}h${n(w - 2 * q)}${a} ${n(q)} ${n(q)}v${n(h - 2 * q)}${a} ${n(-q)} ${n(q)}h${n(2 * q - w)}${a} ${n(-q)} ${n(-q)}v${n(2 * q - h)}${a} ${n(q)} ${n(-q)}Z`
}
const oval = (x: number, y: number, rx: number, ry: number) => `M${n(x - rx)} ${n(y)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`
/** How many repeats of about `size` fit a length, and how long each then is. */
const fit = (len: number, size: number, few = 2) => {
  const count = Math.max(few, least(200, Math.round(len / size)))
  return { count, step: len / count }
}
/** A rectangle whose four sides are rows of bumps (1) or bites (0). */
const bumpy = (w: number, h: number, size: number, sweep: 0 | 1, m: number) => {
  const [a, b] = [fit(w - 2 * m, size), fit(h - 2 * m, size)]
  const go = (c: { count: number; step: number }, dx: number, dy: number) => `a${n(c.step / 2)} ${n(c.step / 2)} 0 0 ${sweep} ${n(dx * c.step)} ${n(dy * c.step)}`.repeat(c.count)
  return `M${n(m)} ${n(m)}${go(a, 1, 0)}${go(b, 0, 1)}${go(a, -1, 0)}${go(b, 0, -1)}Z`
}
/** A ragged run of points from one x to another at a height. */
const rag = (from: number, to: number, y: number, deep: number, step: number, r: () => number): P[] => {
  const { count } = fit(Math.abs(to - from), step, 4)
  return Array.from({ length: count + 1 }, (_, i) => [from + ((to - from) * (i + (i && i < count ? (r() - 0.5) * 0.7 : 0))) / count, y + (r() - 0.5) * 2 * deep])
}

export const SHAPES: LibShape[] = [
  // Panels, most of which hold words
  { key: 'pill', about: 'fully rounded bar', hold: [0.12, 0.12, 0.76, 0.76], draw: (w, h) => box(0, 0, w, h, least(w, h) / 2) },
  { key: 'squircle', about: 'soft rounded block', hold: [0.1, 0.1, 0.8, 0.8], draw: path('M0 .5C0 .06 .06 0 .5 0C.94 0 1 .06 1 .5C1 .94 .94 1 .5 1C.06 1 0 .94 0 .5Z') },
  {
    key: 'arch', about: 'doorway: round top, flat bottom', hold: [0.1, 0.24, 0.8, 0.7],
    draw: (w, h) => {
      const r = least(w / 2, h)
      return `M0 ${n(h)}V${n(r)}A${n(w / 2)} ${n(r)} 0 0 1 ${n(w)} ${n(r)}V${n(h)}Z`
    },
  },
  {
    key: 'cathedral', about: 'pointed arch', hold: [0.12, 0.34, 0.76, 0.6],
    draw: (w, h) => {
      const r = least(w * 0.95, h)
      return `M0 ${n(h)}V${n(r * 0.8)}Q0 ${n(r * 0.28)} ${n(w / 2)} 0Q${n(w)} ${n(r * 0.28)} ${n(w)} ${n(r * 0.8)}V${n(h)}Z`
    },
  },
  {
    key: 'ticket', about: 'ticket with a round notch in each end', hold: [0.12, 0.1, 0.76, 0.8],
    draw: (w, h) => {
      const r = least(w, h) * 0.14
      const a = `a${n(r)} ${n(r)} 0 0 0`
      return `M0 0H${n(w)}V${n(h / 2 - r)}${a} 0 ${n(2 * r)}V${n(h)}H0V${n(h / 2 + r)}${a} 0 ${n(-2 * r)}Z`
    },
  },
  {
    key: 'coupon', about: 'ticket with perforated ends', hold: [0.1, 0.1, 0.8, 0.8],
    draw: (w, h) => {
      const c = fit(h, least(w, h) * 0.2, 4)
      const r = c.step * 0.3
      const side = (d: 1 | -1) => `v${n(d * (c.step / 2 - r))}a${n(r)} ${n(r)} 0 0 0 0 ${n(d * 2 * r)}v${n(d * (c.step / 2 - r))}`.repeat(c.count)
      return `M0 0H${n(w)}${side(1)}H0${side(-1)}Z`
    },
  },
  {
    key: 'tag', about: 'hang tag with a hole at the left', hold: [0.24, 0.12, 0.7, 0.76],
    draw: (w, h) => {
      const c = least(w * 0.3, h * 0.36)
      return `M${n(c)} 0H${n(w)}V${n(h)}H${n(c)}L0 ${n(h - c)}V${n(c)}Z${oval(c * 0.85, h / 2, c * 0.2, c * 0.2)}`
    },
  },
  { key: 'stamp', about: 'postage stamp edge', hold: [0.1, 0.1, 0.8, 0.8], draw: (w, h) => bumpy(w, h, least(w, h) * 0.09, 0, 0) },
  {
    key: 'scallop', about: 'panel with a scalloped edge all round', hold: [0.12, 0.12, 0.76, 0.76],
    draw: (w, h) => {
      const z = least(w, h) * 0.17
      return bumpy(w, h, z, 1, z / 2)
    },
  },
  {
    key: 'plaque', about: 'nameplate with scooped corners', hold: [0.1, 0.14, 0.8, 0.72],
    draw: (w, h) => {
      const r = least(w, h) * 0.16
      const a = `A${n(r)} ${n(r)} 0 0 0`
      return `M${n(r)} 0H${n(w - r)}${a} ${n(w)} ${n(r)}V${n(h - r)}${a} ${n(w - r)} ${n(h)}H${n(r)}${a} 0 ${n(h - r)}V${n(r)}${a} ${n(r)} 0Z`
    },
  },
  {
    key: 'bevel', about: 'block with cut corners', hold: [0.08, 0.1, 0.84, 0.8],
    draw: (w, h) => {
      const r = least(w, h) * 0.18
      return line([[r, 0], [w - r, 0], [w, r], [w, h - r], [w - r, h], [r, h], [0, h - r], [0, r]])
    },
  },
  {
    key: 'slant', about: 'leaning block', hold: [0.14, 0.1, 0.72, 0.8],
    draw: (w, h) => {
      const d = least(w * 0.3, h * 0.32)
      return line([[d, 0], [w, 0], [w - d, h], [0, h]])
    },
  },
  { key: 'wedge', about: 'block with one sloping end', hold: [0.06, 0.1, 0.72, 0.8], draw: (w, h) => line([[0, 0], [w, 0], [w - least(w * 0.3, h * 0.45), h], [0, h]]) },
  { key: 'cut-paper', about: 'slab cut by hand, no two sides parallel', hold: [0.08, 0.14, 0.84, 0.72], draw: pct([[1, 9], [38, 2], [98, 5], [100, 55], [96, 96], [52, 100], [3, 93], [0, 48]]) },
  {
    key: 'torn', about: 'paper torn along top and bottom', hold: [0.06, 0.16, 0.88, 0.68],
    draw: (w, h) => {
      const r = rand(3)
      const d = least(w, h) * 0.035
      return line([...rag(0, w, d * 2, d, d * 1.6, r), ...rag(w, 0, h - d * 2, d, d * 1.6, r)])
    },
  },
  {
    key: 'tape', about: 'strip of masking tape, jagged ends', hold: [0.06, 0.1, 0.88, 0.8],
    draw: (w, h) => {
      const c = fit(h, h * 0.16)
      const z = c.step * 0.45
      const up = (x: number, d: 1 | -1, from: number): P[] => Array.from({ length: c.count * 2 + 1 }, (_, i) => [x + (i % 2 ? z : 0), from + (d * i * c.step) / 2])
      return line([...up(w - z, 1, 0), ...up(0, -1, h)])
    },
  },
  {
    key: 'brush', about: 'one loaded brush stroke, ragged at the ends', hold: [0.1, 0.18, 0.8, 0.62],
    draw: (w, h) => {
      const r = rand(11)
      const reach = least(w * 0.3, h)
      const end = (x: number, d: 1 | -1): P[] =>
        Array.from({ length: 15 }, (_, i) => [x + d * (i % 2 ? 0.06 + r() * 0.5 : r() * 0.07) * reach, h * (d < 0 ? 0.08 + (i / 14) * 0.84 : 0.92 - (i / 14) * 0.84)])
      return round([...rag(reach * 0.5, w - reach * 0.5, h * 0.05, h * 0.03, h * 0.9, r), ...end(w, -1), ...rag(w - reach * 0.5, reach * 0.5, h * 0.95, h * 0.03, h * 0.9, r), ...end(0, 1)], 0.6)
    },
  },
  { key: 'speech', about: 'round speech bubble', hold: [0.14, 0.12, 0.72, 0.56], draw: path('M.3 .77C-.1 .66 -.07 0 .5 0C1.08 0 1.08 .68 .52 .8Q.38 .97 .15 1Q.31 .9 .3 .77Z') },
  {
    key: 'speech-box', about: 'square speech bubble', hold: [0.07, 0.08, 0.86, 0.62],
    draw: (w, h) => {
      const r = least(w, h) * 0.09
      const b = h * 0.79
      return `M${n(r)} 0H${n(w - r)}Q${n(w)} 0 ${n(w)} ${n(r)}V${n(b - r)}Q${n(w)} ${n(b)} ${n(w - r)} ${n(b)}H${n(w * 0.14 + least(w * 0.3, h * 0.2))}L${n(w * 0.14)} ${n(h)}V${n(b)}H${n(r)}Q0 ${n(b)} 0 ${n(b - r)}V${n(r)}Q0 0 ${n(r)} 0Z`
    },
  },
  { key: 'cloud', about: 'puffy cloud', hold: [0.18, 0.36, 0.64, 0.44], draw: path('M.2 .96C-.07 .95 -.05 .5 .16 .5C.12 .16 .36 .1 .42 .24C.5 -.08 .8 -.04 .78 .34C1.04 .28 1.08 .95 .82 .96Z') },
  { key: 'blob', about: 'soft uneven blob', hold: [0.18, 0.2, 0.64, 0.6], draw: curve([[50, 0], [84, 10], [100, 46], [86, 86], [52, 100], [18, 90], [0, 56], [14, 16]]) },
  { key: 'pebble', about: 'smooth leaning pebble', hold: [0.16, 0.2, 0.68, 0.6], draw: curve([[62, 1], [94, 22], [98, 62], [68, 97], [26, 96], [2, 66], [10, 24]]) },
  { key: 'burst', about: 'sharp price burst', hold: [0.2, 0.22, 0.6, 0.56], draw: (w, h) => line(ring(w, h, 36, (i) => (i % 2 ? 0.8 : 1))) },
  {
    key: 'pow', about: 'comic-book explosion, uneven points', hold: [0.24, 0.27, 0.52, 0.46],
    draw: (w, h) => {
      const r = rand(5)
      return line(ring(w, h, 26, (i) => (i % 2 ? 0.58 + r() * 0.1 : 0.82 + r() * 0.18)))
    },
  },
  { key: 'seal', about: 'round seal with a wavy edge', hold: [0.18, 0.22, 0.64, 0.56], draw: (w, h) => round(ring(w, h, 48, (i) => (i % 2 ? 0.9 : 1))) },
  { key: 'rosette', about: 'round badge of big petals', hold: [0.2, 0.24, 0.6, 0.52], draw: (w, h) => round(ring(w, h, 120, (i) => 0.87 + 0.13 * Math.sqrt(Math.abs(Math.cos((i / 120) * Math.PI * 12))))) },
  { key: 'shield', about: 'plain shield', hold: [0.14, 0.12, 0.72, 0.54], draw: path('M0 .06Q.3 .1 .5 0Q.7 .1 1 .06L1 .48Q1 .82 .5 1Q0 .82 0 .48Z') },
  { key: 'flag', about: 'banner strip with a notched end', hold: [0.05, 0.12, 0.76, 0.76], draw: (w, h) => line([[0, 0], [w, 0], [w - least(h * 0.42, w * 0.25), h / 2], [w, h], [0, h]]) },
  { key: 'pennant', about: 'sports pennant', hold: [0.06, 0.28, 0.52, 0.44], draw: pct([[0, 0], [100, 50], [0, 100]]) },
  { key: 'bookmark', about: 'hanging tab with a notched bottom', hold: [0.12, 0.08, 0.76, 0.7], draw: (w, h) => line([[0, 0], [w, 0], [w, h], [w / 2, h - least(w * 0.4, h * 0.3)], [0, h]]) },
  {
    key: 'pointer', about: 'sign that points right', hold: [0.06, 0.12, 0.72, 0.76],
    draw: (w, h) => {
      const d = least(h * 0.5, w * 0.4)
      return line([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]])
    },
  },
  {
    key: 'wavy', about: 'panel with wavy top and bottom', hold: [0.06, 0.2, 0.88, 0.6],
    draw: (w, h) => {
      const d = h * 0.07
      const run = (y: number, from: number, to: number): P[] =>
        Array.from({ length: 41 }, (_, i) => {
          const x = from + ((to - from) * i) / 40
          return [x, y + Math.sin((x / w) * TAU * 2) * d]
        })
      return line([...run(d, 0, w), ...run(h - d, w, 0)])
    },
  },
  {
    key: 'house', about: 'house with a gable roof', hold: [0.14, 0.42, 0.72, 0.5],
    draw: (w, h) => {
      const e = least(h * 0.45, w * 0.5)
      return line([[0, e], [w / 2, 0], [w, e], [w, h], [0, h]])
    },
  },
  { key: 'hexagon', about: 'hexagon, flat top', hold: [0.18, 0.16, 0.64, 0.68], draw: pct([[25, 0], [75, 0], [100, 50], [75, 100], [25, 100], [0, 50]]) },
  { key: 'diamond', about: 'diamond', hold: [0.26, 0.28, 0.48, 0.44], draw: pct([[50, 0], [100, 50], [50, 100], [0, 50]]) },
  { key: 'egg', about: 'egg', hold: [0.18, 0.34, 0.64, 0.46], draw: path('M.5 0C.8 0 1 .36 1 .62C1 .86 .78 1 .5 1C.22 1 0 .86 0 .62C0 .36 .2 0 .5 0Z') },

  // Plain geometry to crop and stack
  { key: 'half', about: 'half circle, flat side down', draw: (w, h) => `M0 ${n(h)}A${n(w / 2)} ${n(h)} 0 0 1 ${n(w)} ${n(h)}Z` },
  { key: 'quarter', about: 'quarter circle, square corner at bottom left', draw: (w, h) => `M0 0A${n(w)} ${n(h)} 0 0 1 ${n(w)} ${n(h)}H0Z` },
  { key: 'petal', about: 'square with two opposite corners rounded right off', draw: path('M0 0L.4 0Q1 0 1 .6L1 1L.6 1Q0 1 0 .4Z') },
  { key: 'triangle', about: 'triangle', draw: pct([[50, 0], [100, 100], [0, 100]]) },
  {
    key: 'ring', about: 'thick ring',
    draw: (w, h) => {
      const t = least(w, h) * 0.16
      return oval(w / 2, h / 2, w / 2, h / 2) + oval(w / 2, h / 2, w / 2 - t, h / 2 - t)
    },
  },
  { key: 'target', about: 'bullseye rings', draw: (w, h) => [0.5, 0.39, 0.28, 0.17].map((k) => oval(w / 2, h / 2, w * k, h * k)).join('') },
  {
    key: 'rainbow', about: 'three nested arches',
    draw: (w, h) =>
      [[0.5, 0.39], [0.31, 0.2], [0.12, 0.002]]
        .map(([o, i]) => `M${n(w * (0.5 - o))} ${n(h)}A${n(w * o)} ${n(h * o * 2)} 0 0 1 ${n(w * (0.5 + o))} ${n(h)}H${n(w * (0.5 + i))}A${n(w * i)} ${n(h * i * 2)} 0 0 0 ${n(w * (0.5 - i))} ${n(h)}Z`)
        .join(''),
  },
  {
    key: 'chevrons', about: 'three chevrons pointing right',
    draw: (w, h) =>
      [0, 1, 2]
        .map((i) => {
          const x = i * w * 0.31
          const [t, d] = [w * 0.17, w * 0.21]
          return line([[x, 0], [x + t, 0], [x + t + d, h / 2], [x + t, h], [x, h], [x + d, h / 2]])
        })
        .join(''),
  },
  {
    key: 'rays', about: 'sunburst rays from the middle to the edges of the box',
    draw: (w, h) => {
      const far = Math.hypot(w, h) / 2
      const at = (a: number): P => {
        const [c, d] = [Math.cos(a), Math.sin(a)]
        const k = least(far, Math.abs(w / 2 / (c || 1e-6)), Math.abs(h / 2 / (d || 1e-6)))
        return [w / 2 + c * k, h / 2 + d * k]
      }
      const q = Math.atan2(h, w)
      const corners = [q, Math.PI - q, Math.PI + q, TAU - q]
      return Array.from({ length: 16 }, (_, i) => {
        const a0 = (i / 16) * TAU
        const a1 = a0 + TAU / 32
        return line([[w / 2, h / 2], at(a0), ...corners.filter((c) => c > a0 && c < a1).map(at), at(a1)])
      }).join('')
    },
  },

  // Edges and bands: they run the full width, with their bumps at one size
  {
    key: 'edge-wave', about: 'band with a rolling wavy top',
    draw: (w, h) => {
      const { count, step } = fit(w, h * 1.5)
      const d = least(h * 0.2, step * 0.2)
      const pts = Array.from({ length: count * 16 + 1 }, (_, i): P => [(i / 16) * step, d - Math.sin((i / 16) * TAU) * d])
      return line([...pts, [w, h], [0, h]])
    },
  },
  {
    key: 'edge-scallop', about: 'awning: band with a scalloped bottom',
    draw: (w, h) => {
      const { count, step } = fit(w, h * 0.55)
      const r = least(step / 2, h)
      return `M0 0H${n(w)}V${n(h - r)}${`a${n(step / 2)} ${n(r)} 0 0 1 ${n(-step)} 0`.repeat(count)}Z`
    },
  },
  {
    key: 'edge-zigzag', about: 'band with a zigzag top',
    draw: (w, h) => {
      const { count, step } = fit(w, h * 0.5)
      const d = least(step * 0.6, h * 0.5)
      return line([...Array.from({ length: count * 2 + 1 }, (_, i): P => [(i * step) / 2, i % 2 ? 0 : d]), [w, h], [0, h]])
    },
  },
  {
    key: 'edge-drip', about: 'icing or paint dripping from the top',
    draw: (w, h) => {
      const r = rand(8)
      const { count, step } = fit(w, h * 0.34, 3)
      const gap = step * 0.12
      let d = `M0 0H${n(w)}V${n(h * 0.2)}`
      for (let i = count - 1; i >= 0; i--) {
        const x = i * step
        const [a, b] = [x + step - gap, x + gap]
        const round = (a - b) / 2
        const low = Math.max(h * 0.34 + round, h * (0.4 + r() * 0.6))
        d += `Q${n(a)} ${n(h * 0.2)} ${n(a)} ${n(h * 0.3)}V${n(low - round)}A${n(round)} ${n(round)} 0 0 1 ${n(b)} ${n(low - round)}V${n(h * 0.3)}Q${n(b)} ${n(h * 0.2)} ${n(x)} ${n(h * 0.2)}`
      }
      return `${d}Z`
    },
  },
  {
    key: 'edge-torn', about: 'band torn along its top',
    draw: (w, h) => {
      const d = least(h * 0.12, w * 0.02)
      return line([...rag(0, w, d * 1.5, d, d * 1.5, rand(21)), [w, h], [0, h]])
    },
  },
  {
    key: 'edge-grass', about: 'row of grass blades',
    draw: (w, h) => {
      const r = rand(9)
      const { count, step } = fit(w, h * 0.22)
      let d = `M0 ${n(h)}V${n(h * 0.8)}`
      for (let i = 0; i < count; i++) {
        const x = i * step
        d += `Q${n(x + step * 0.15)} ${n(h * 0.5)} ${n(x + step * (0.1 + r() * 0.8))} ${n(h * r() * 0.5)}Q${n(x + step * 0.8)} ${n(h * 0.55)} ${n(x + step)} ${n(h * 0.8)}`
      }
      return `${d}V${n(h)}Z`
    },
  },
  { key: 'edge-hills', about: 'two rolling hills', draw: path('M0 .5C.16 -.1 .34 0 .52 .52C.64 .1 .86 .12 1 .42L1 1L0 1Z') },
  { key: 'edge-peaks', about: 'mountain range', draw: pct([[0, 70], [14, 34], [22, 48], [40, 0], [54, 44], [62, 30], [78, 62], [88, 46], [100, 66], [100, 100], [0, 100]]) },
  {
    key: 'edge-roofs', about: 'row of neighborhood rooftops',
    draw: (w, h) => {
      const r = rand(4)
      const { count, step } = fit(w, h * 0.95)
      const pts: P[] = [[0, h]]
      for (let i = 0; i < count; i++) {
        const x = i * step
        const e = h * (0.42 + r() * 0.23)
        const t = h * r() * 0.2
        pts.push([x, e], [x + step / 2, t])
        if (i % 2) pts.push([x + step * 0.7, t + (e - t) * 0.4], [x + step * 0.7, t], [x + step * 0.84, t], [x + step * 0.84, t + (e - t) * 0.68])
        pts.push([x + step, e])
      }
      return line([...pts, [w, h]])
    },
  },
  {
    key: 'edge-fence', about: 'picket fence',
    draw: (w, h) => {
      const { count, step } = fit(w, h * 0.32)
      const t = step * 0.68
      return Array.from({ length: count }, (_, i) => {
        const x = i * step + (step - t) / 2
        return line([[x, h * 0.16], [x + t / 2, 0], [x + t, h * 0.16], [x + t, h], [x, h]])
      }).join('')
    },
  },
  {
    key: 'bunting', about: 'string of little flags',
    draw: (w, h) => {
      const { count, step } = fit(w, h * 0.8)
      return `M0 0H${n(w)}V${n(h * 0.06)}H0Z${Array.from({ length: count }, (_, i) => line([[(i + 0.06) * step, h * 0.06], [(i + 0.94) * step, h * 0.06], [(i + 0.5) * step, h]])).join('')}`
    },
  },

  // Frames
  {
    key: 'frame', about: 'plain border, open middle', hold: [0.1, 0.1, 0.8, 0.8],
    draw: (w, h) => {
      const t = least(w, h) * 0.045
      return box(0, 0, w, h) + box(t, t, w - 2 * t, h - 2 * t)
    },
  },
  {
    key: 'frame-double', about: 'thick and thin border', hold: [0.12, 0.12, 0.76, 0.76],
    draw: (w, h) => {
      const u = least(w, h) * 0.018
      return [0, 2.4, 3.6, 4.4].map((k) => box(k * u, k * u, w - 2 * k * u, h - 2 * k * u)).join('')
    },
  },
  {
    key: 'frame-round', about: 'border with round corners', hold: [0.1, 0.1, 0.8, 0.8],
    draw: (w, h) => {
      const m = least(w, h)
      const t = m * 0.045
      return box(0, 0, w, h, m * 0.14) + box(t, t, w - 2 * t, h - 2 * t, m * 0.14 - t)
    },
  },
  {
    key: 'frame-scallop', about: 'scalloped border, open middle', hold: [0.16, 0.16, 0.68, 0.68],
    draw: (w, h) => {
      const z = least(w, h) * 0.12
      return bumpy(w, h, z, 1, z / 2) + box(z, z, w - 2 * z, h - 2 * z)
    },
  },
  {
    key: 'corners', about: 'four corner brackets',
    draw: (w, h) => {
      const L = least(w, h) * 0.24
      const t = L * 0.2
      const c = (x: number, y: number, a: 1 | -1, b: 1 | -1) => line([[x, y], [x + a * L, y], [x + a * L, y + b * t], [x + a * t, y + b * t], [x + a * t, y + b * L], [x, y + b * L]])
      return c(0, 0, 1, 1) + c(w, 0, -1, 1) + c(w, h, -1, -1) + c(0, h, 1, -1)
    },
  },

  // Marks
  { key: 'star', about: 'five-point star', draw: (w, h) => line(ring(w, h, 10, (i) => (i % 2 ? 0.42 : 1))) },
  { key: 'star-fat', about: 'chunky rounded star', draw: (w, h) => round(ring(w, h, 10, (i) => (i % 2 ? 0.66 : 1)), 0.75) },
  { key: 'sparkle', about: 'four-point glint', draw: path('M.5 0Q.56 .44 1 .5Q.56 .56 .5 1Q.44 .56 0 .5Q.44 .44 .5 0Z') },
  {
    key: 'asterisk', about: 'bold six-arm asterisk',
    draw: (w, h) =>
      line(
        Array.from({ length: 6 }, (_, i) => {
          const a = (i / 6) * TAU - Math.PI / 2
          const p = arm(w, h, a)
          return [p(0.5, -0.1), p(0.5, 0.1), arm(w, h, a + TAU / 12)(0.2, 0)]
        }).flat(),
      ),
  },
  { key: 'heart', about: 'heart', draw: path('M.5 1C.14 .7 0 .5 0 .29C0 -.02 .38 -.1 .5 .22C.62 -.1 1 -.02 1 .29C1 .5 .86 .7 .5 1Z') },
  { key: 'drop', about: 'water drop', draw: path('M.5 0C.62 .24 1 .42 1 .67C1 .87 .78 1 .5 1C.22 1 0 .87 0 .67C0 .42 .38 .24 .5 0Z') },
  { key: 'leaf', about: 'simple leaf', draw: path('M0 1Q-.02 .08 1 0Q1.02 .92 0 1Z') },
  { key: 'flower', about: 'flat flower, round petals, open center', draw: (w, h) => round(ring(w, h, 90, (i) => 0.5 + 0.5 * Math.sqrt(Math.abs(Math.sin((i / 90) * Math.PI * 6))))) + oval(w / 2, h / 2, w * 0.11, h * 0.11) },
  {
    key: 'daisy', about: 'thin-petaled daisy',
    draw: (w, h) =>
      Array.from({ length: 12 }, (_, i) => {
        const p = arm(w, h, (i / 12) * TAU)
        const at = (r: number, o: number) => p(r, o).map(n).join(' ')
        return `M${at(0.14, -0.02)}C${at(0.3, -0.08)} ${at(0.5, -0.08)} ${at(0.5, 0)}C${at(0.5, 0.08)} ${at(0.3, 0.08)} ${at(0.14, 0.02)}Z`
      }).join('') + oval(w / 2, h / 2, w * 0.1, h * 0.1),
  },
  {
    key: 'sun', about: 'sun with separate rays',
    draw: (w, h) =>
      oval(w / 2, h / 2, w * 0.26, h * 0.26) +
      Array.from({ length: 12 }, (_, i) => {
        const p = arm(w, h, (i / 12) * TAU)
        return line([p(0.32, -0.045), p(0.5, 0), p(0.32, 0.045)])
      }).join(''),
  },
  { key: 'moon', about: 'crescent moon', draw: path('M.7 0C.3 -.02 0 .2 0 .52C0 .82 .26 1 .56 1C.76 1 .92 .9 1 .76C.62 .86 .36 .68 .36 .44C.36 .24 .5 .08 .7 0Z') },
  { key: 'bolt', about: 'lightning bolt', draw: pct([[58, 0], [8, 58], [44, 58], [34, 100], [92, 36], [54, 36], [78, 0]]) },
  { key: 'flame', about: 'flame', draw: path('M.56 0C.6 .24 1 .36 1 .66C1 .88 .78 1 .5 1C.22 1 0 .88 0 .64C0 .46 .14 .38 .2 .26Q.28 .4 .36 .42C.34 .24 .42 .1 .56 0Z') },
  { key: 'crown', about: 'crown', draw: pct([[0, 18], [26, 52], [50, 0], [74, 52], [100, 18], [90, 100], [10, 100]]) },
  {
    key: 'paw', about: 'paw print',
    draw: (w, h) =>
      [[0.13, 0.42, 0.15], [0.36, 0.17, 0.17], [0.64, 0.17, 0.17], [0.87, 0.42, 0.15]].map(([x, y, r]) => oval(w * x, h * y, w * 0.12, h * r)).join('') +
      path('M.5 .45C.7 .45 .84 .7 .8 .87C.75 1.04 .6 .95 .5 .95C.4 .95 .25 1.04 .2 .87C.16 .7 .3 .45 .5 .45Z')(w, h),
  },
  { key: 'pine', about: 'pine tree', draw: pct([[50, 0], [76, 30], [64, 30], [88, 58], [72, 58], [100, 88], [57, 88], [57, 100], [43, 100], [43, 88], [0, 88], [28, 58], [12, 58], [36, 30], [24, 30]]) },
  {
    key: 'snowflake', about: 'snowflake',
    draw: (w, h) =>
      Array.from({ length: 6 }, (_, i) => {
        const p = arm(w, h, (i / 6) * TAU - Math.PI / 2)
        const t = 0.026
        return line([p(0.045, -t), p(0.24, -t), p(0.36, -0.13), p(0.395, -0.095), p(0.3, -t), p(0.5, -t), p(0.5, t), p(0.3, t), p(0.395, 0.095), p(0.36, 0.13), p(0.24, t), p(0.045, t)])
      }).join('') + line(Array.from({ length: 6 }, (_, i) => arm(w, h, (i / 6) * TAU)(0.052, 0))),
  },
  { key: 'check', about: 'fat check mark', draw: pct([[0, 56], [17, 38], [38, 60], [83, 6], [100, 22], [39, 96]]) },
  { key: 'plus', about: 'plus sign', draw: pct([[35, 0], [65, 0], [65, 35], [100, 35], [100, 65], [65, 65], [65, 100], [35, 100], [35, 65], [0, 65], [0, 35], [35, 35]]) },
  {
    key: 'arrow', about: 'straight arrow pointing right',
    draw: (w, h) => {
      const d = least(h * 0.62, w * 0.5)
      const t = h * 0.17
      return line([[0, h / 2 - t], [w - d, h / 2 - t], [w - d, 0], [w, h / 2], [w - d, h], [w - d, h / 2 + t], [0, h / 2 + t]])
    },
  },
  { key: 'arrow-swoop', about: 'hand-drawn arrow that curves down to the right', draw: path('M0 .06C.34 -.08 .78 .1 .84 .62L1 .5L.86 1L.6 .6L.74 .62C.68 .24 .38 .08 0 .16Z') },
  { key: 'underline', about: 'quick tapered underline', draw: path('M0 .55Q.5 -.2 1 .15Q.55 .3 .1 1Q.03 .9 0 .55Z') },
  {
    key: 'squiggle', about: 'even wavy line',
    draw: (w, h) => {
      const { count } = fit(w, h * 2.4)
      const t = h * 0.12
      const k = (TAU * count) / w
      const N = least(count * 32, 600)
      const side = (d: 1 | -1) =>
        Array.from({ length: N + 1 }, (_, i): P => {
          const x = (i / N) * w
          const slope = Math.cos(x * k) * (h / 2 - t) * k
          const l = Math.hypot(1, slope)
          return [x + (d * slope * t) / l, h / 2 + Math.sin(x * k) * (h / 2 - t) - (d * t) / l]
        })
      return line([...side(1), ...side(-1).reverse()])
    },
  },
  {
    key: 'circled', about: 'loose hand-drawn loop for ringing a word',
    draw: path('M.62 .05C.24 -.07 0 .2 0 .54C0 .88 .28 1 .55 1C.86 1 1 .76 1 .46C1 .16 .72 -.02 .34 .09L.35 .13C.7 .05 .965 .2 .965 .47C.965 .74 .84 .94 .55 .94C.3 .94 .035 .84 .035 .54C.035 .24 .26 .02 .6 .1Z'),
  },
  {
    key: 'splat', about: 'paint splat',
    draw: (w, h) => {
      const r = rand(13)
      return round(ring(w, h, 40, (i) => (i % 4 === 0 ? 0.74 + r() * 0.26 : i % 4 === 2 ? 0.5 + r() * 0.06 : 0.56 + r() * 0.06)))
    },
  },
]

const byKey = new Map(SHAPES.map((x) => [x.key, x]))
export const shapeOf = (key: string | undefined) => (key ? byKey.get(key) : undefined)

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------

export interface LibPattern {
  key: string
  about: string
  /** One tile, where 1 is one repeat, and its marks in `ink` on whatever color is under it. */
  w: number
  h: number
  draw: (ink: string) => string
}

const fill = (ink: string, d: string) => `<path d="${d}" fill="${ink}"/>`
const stroke = (ink: string, d: string, width: number) => `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${width}"/>`
const dot = (ink: string, x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${ink}"/>`
const n2 = (v: number) => String(Math.round(v * 1000) / 1000)
/** Marks near an edge are drawn again on the far side, so the repeat has no seam. */
const wrap = (size: number, marks: [number, number, number][], draw: (i: number) => string) =>
  marks
    .flatMap(([x, y, a], i) =>
      [-size, 0, size].flatMap((dx) =>
        [-size, 0, size].flatMap((dy) => {
          const [px, py] = [x + dx, y + dy]
          return px < -0.3 || py < -0.3 || px > size + 0.3 || py > size + 0.3 ? [] : [`<g transform="translate(${n2(px)} ${n2(py)}) rotate(${n2(a)})">${draw(i)}</g>`]
        }),
      ),
    )
    .join('')
/** Sixteen loose marks over a 2 by 2 tile, evenly enough that none bunch up. */
const tossed = (seed: number, turn: number): [number, number, number][] => {
  const r = rand(seed)
  return Array.from({ length: 16 }, (_, i) => [((i % 4) + 0.2 + r() * 0.6) / 2, (Math.floor(i / 4) + 0.2 + r() * 0.6) / 2, r() * turn])
}

export const PATTERNS: LibPattern[] = [
  { key: 'stripes', about: 'even upright stripes', w: 1, h: 1, draw: (c) => fill(c, 'M0 0H.5V1H0Z') },
  { key: 'bands', about: 'even level stripes', w: 1, h: 1, draw: (c) => fill(c, 'M0 0H1V.5H0Z') },
  { key: 'diagonal', about: 'slanted stripes', w: 1, h: 1, draw: (c) => fill(c, 'M0 0H.5L0 .5ZM1 0V.5L.5 1H0Z') },
  { key: 'pinstripe', about: 'thin upright lines', w: 1, h: 1, draw: (c) => fill(c, 'M.44 0H.56V1H.44Z') },
  { key: 'ticking', about: 'mattress ticking: one wide stripe, two thin', w: 1.4, h: 1, draw: (c) => fill(c, 'M0 0H.4V1H0ZM.66 0H.74V1H.66ZM1.06 0H1.14V1H1.06Z') },
  { key: 'dots', about: 'polka dots', w: 1, h: 1, draw: (c) => dot(c, 0.25, 0.25, 0.15) + dot(c, 0.75, 0.75, 0.15) },
  { key: 'spots', about: 'big close dots', w: 1, h: 1, draw: (c) => dot(c, 0.5, 0.5, 0.38) },
  { key: 'halftone', about: 'newsprint halftone', w: 1, h: 1, draw: (c) => [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]].map(([x, y]) => dot(c, x, y, 0.28)).join('') },
  { key: 'checker', about: 'checkerboard', w: 1, h: 1, draw: (c) => fill(c, 'M0 0H.5V.5H0ZM.5 .5H1V1H.5Z') },
  { key: 'gingham', about: 'picnic gingham', w: 1, h: 1, draw: (c) => `<g opacity=".5">${fill(c, 'M0 0H.5V1H0Z')}</g><g opacity=".5">${fill(c, 'M0 0H1V.5H0Z')}</g>` },
  { key: 'grid', about: 'thin square grid', w: 1, h: 1, draw: (c) => stroke(c, 'M0 .5H1M.5 0V1', 0.06) },
  { key: 'tile', about: 'square tile with thin gaps', w: 1, h: 1, draw: (c) => fill(c, 'M.04 .04H.96V.96H.04Z') },
  { key: 'bricks', about: 'brickwork', w: 1, h: 1, draw: (c) => fill(c, 'M.03 .04H.97V.46H.03ZM0 .54H.47V.96H0ZM.53 .54H1V.96H.53Z') },
  { key: 'harlequin', about: 'tall diamonds', w: 1, h: 1.6, draw: (c) => fill(c, 'M.5 0L1 .8L.5 1.6L0 .8Z') },
  { key: 'zigzag', about: 'chevron zigzag', w: 1, h: 0.8, draw: (c) => fill(c, 'M0 .4L.5 0L1 .4V.8L.5 .4L0 .8Z') },
  { key: 'waves', about: 'rolling waves', w: 1, h: 0.6, draw: (c) => stroke(c, 'M-.25 .3Q0 0 .25 .3T.75 .3T1.25 .3', 0.14) },
  { key: 'scales', about: 'fish scales', w: 1, h: 1, draw: (c) => stroke(c, 'M0 0A.5 .5 0 0 0 1 0M-.5 .5A.5 .5 0 0 0 .5 .5A.5 .5 0 0 0 1.5 .5M0 1A.5 .5 0 0 0 1 1', 0.09) },
  { key: 'arches', about: 'rows of nested arches', w: 1, h: 0.5, draw: (c) => stroke(c, 'M.06 .5A.44 .44 0 0 1 .94 .5M.24 .5A.26 .26 0 0 1 .76 .5M.4 .5A.1 .1 0 0 1 .6 .5', 0.08) },
  { key: 'crosses', about: 'little plus signs', w: 1, h: 1, draw: (c) => stroke(c, 'M.12 .25H.38M.25 .12V.38M.62 .75H.88M.75 .62V.88', 0.07) },
  { key: 'stars', about: 'rows of small stars', w: 1, h: 1, draw: (c) => [[0.25, 0.25, 0], [0.75, 0.75, 20]].map(([x, y, a]) => `<path transform="translate(${x} ${y}) rotate(${a})" d="M0 -.15L.04 -.04H.15L.06 .03L.09 .14L0 .07L-.09 .14L-.06 .03L-.15 -.04H-.04Z" fill="${c}"/>`).join('') },
  { key: 'confetti', about: 'tossed confetti', w: 2, h: 2, draw: (c) => wrap(2, tossed(6, 180), (i) => (i % 3 ? `<rect x="-.1" y="-.035" width=".2" height=".07" fill="${c}"/>` : `<circle r=".055" fill="${c}"/>`)) },
  {
    key: 'terrazzo', about: 'stone chips', w: 2, h: 2,
    draw: (c) =>
      wrap(2, tossed(15, 360), (i) => {
        const k = 0.08 + ((i * 7) % 5) * 0.025
        return `<path d="M${n2(-k)} ${n2(-k * 0.5)}L${n2(k * 0.3)} ${n2(-k)}L${n2(k)} ${n2(k * 0.2)}L${n2(-k * 0.2)} ${n2(k * 0.8)}Z" fill="${c}"/>`
      }),
  },
  { key: 'brushed', about: 'short loose brush dashes', w: 2, h: 2, draw: (c) => wrap(2, tossed(31, 30).map(([x, y, a]): [number, number, number] => [x, y, a - 35]), () => `<path d="M-.19 .01Q0 -.08 .19 -.02Q.02 .06 -.19 .01Z" fill="${c}"/>`) },
  {
    key: 'weave', about: 'basket weave', w: 1, h: 1,
    draw: (c) => fill(c, [0.05, 0.2, 0.35].map((v) => `M.02 ${v}h.46v.1h-.46ZM${n2(v + 0.5)} .02h.1v.46h-.1ZM${v} .52h.1v.46h-.1ZM.52 ${n2(v + 0.5)}h.46v.1h-.46Z`).join('')),
  },
]
const patternBy = new Map(PATTERNS.map((p) => [p.key, p]))
export const patternOf = (key: string | undefined) => (key ? patternBy.get(key) : undefined)
