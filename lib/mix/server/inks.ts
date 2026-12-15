import sharp from 'sharp'
import { fetchOwnImage, storeImage } from '@/lib/print/server/images'

/**
 * A logo pulled apart into its inks, the way a print shop separates spot colors: one mask
 * per color, each white on clear. Laid back over each other, each filled with any color,
 * they make the same logo in a new scheme, sharp at any size, with nothing redrawn. Pure
 * pixel math, so it's free. A logo shaded like a photo doesn't separate into a few flat
 * colors; it comes back with no inks, and only whole-logo versions are offered for it.
 */

export interface Ink {
  url: string
  /** Its color in the original. */
  hex: string
  /** How much of the logo it is, 0–1. */
  share: number
}

const hex = (c: number[]) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const far = (a: number[], b: number[]) => 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2

/** The colors a logo is printed in, and which pixel is which. Exported for the tests. */
export function separate(px: Uint8Array | Buffer, most = 4): { centers: number[][]; of: Int8Array; share: number[]; flat: boolean } {
  const n = px.length / 4
  const solid: number[] = []
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] >= 160) solid.push(i)
  const of = new Int8Array(n).fill(-1)
  if (!solid.length) return { centers: [], of, share: [], flat: false }
  const step = Math.max(1, Math.floor(solid.length / 24000))
  const sample = solid.filter((_, k) => k % step === 0).map((i) => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]])
  // Spread-out starting colors: the commonest, then whatever is furthest from those so far.
  let centers = [sample[0]]
  while (centers.length < 6) {
    let best = sample[0]
    let d = -1
    for (const s of sample) {
      const m = Math.min(...centers.map((c) => far(s, c)))
      if (m > d) [d, best] = [m, s]
    }
    if (d < 900) break
    centers.push(best)
  }
  for (let round = 0; round < 10; round++) {
    const sum = centers.map(() => [0, 0, 0, 0])
    for (const s of sample) {
      let k = 0
      for (let j = 1; j < centers.length; j++) if (far(s, centers[j]) < far(s, centers[k])) k = j
      sum[k][0] += s[0]
      sum[k][1] += s[1]
      sum[k][2] += s[2]
      sum[k][3]++
    }
    centers = sum.filter((s) => s[3]).map((s) => [s[0] / s[3], s[1] / s[3], s[2] / s[3]])
  }
  // Near twins are one ink; slivers (edges blending two inks) belong to their neighbors.
  const count = (cs: number[][]) => {
    const c = cs.map(() => 0)
    for (const s of sample) {
      let k = 0
      for (let j = 1; j < cs.length; j++) if (far(s, cs[j]) < far(s, cs[k])) k = j
      c[k]++
    }
    return c
  }
  for (let merged = true; merged; ) {
    merged = false
    for (let a = 0; a < centers.length && !merged; a++)
      for (let b = a + 1; b < centers.length && !merged; b++)
        if (far(centers[a], centers[b]) < 2400) {
          centers[a] = centers[a].map((v, i) => (v + centers[b][i]) / 2)
          centers.splice(b, 1)
          merged = true
        }
  }
  let c = count(centers)
  centers = centers.filter((_, k) => c[k] / sample.length >= 0.012)
  c = count(centers)
  const order = centers.map((_, k) => k).sort((a, b) => c[b] - c[a]).slice(0, most)
  centers = order.map((k) => centers[k])
  // Flat inks are printed exactly: nearly every solid pixel is right on one. A gradient or a
  // photo can be cut into a few bands that look close on average, but few pixels sit on them.
  let on = 0
  for (const s of sample) if (Math.min(...centers.map((x) => far(s, x))) < 9 * 10 ** 2) on++
  const flat = on / sample.length > 0.8
  const tally = centers.map(() => 0)
  for (let i = 0; i < n; i++) {
    if (px[i * 4 + 3] < 8) continue
    const s = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]
    let k = 0
    for (let j = 1; j < centers.length; j++) if (far(s, centers[j]) < far(s, centers[k])) k = j
    of[i] = k
    if (px[i * 4 + 3] >= 160) tally[k]++
  }
  const all = tally.reduce((a, b) => a + b, 0) || 1
  return { centers, of, share: tally.map((t) => t / all), flat }
}

export async function inksOf(userId: string, url: string): Promise<{ inks: Ink[] }> {
  const { data, info } = await sharp(await fetchOwnImage(url)).ensureAlpha().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true })
  const { centers, of, share, flat } = separate(data)
  if (!flat || centers.length < 1) return { inks: [] }
  const inks = await Promise.all(
    centers.map(async (c, k) => {
      const mask = Buffer.alloc(data.length)
      for (let i = 0; i < of.length; i++) {
        if (of[i] !== k) continue
        mask[i * 4] = mask[i * 4 + 1] = mask[i * 4 + 2] = 255
        mask[i * 4 + 3] = data[i * 4 + 3]
      }
      const png = await sharp(mask, { raw: { width: info.width, height: info.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer()
      const s = await storeImage(png, userId, 'assets')
      return { url: s.url, hex: hex(c), share: Math.round(share[k] * 1000) / 1000 }
    }),
  )
  return { inks }
}
