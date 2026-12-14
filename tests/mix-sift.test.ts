import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { cssColors, fullSize } from '../lib/print/server/crawl'
import { enlarge, unbox } from '../lib/mix/server/sift'

const px = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)]
}
// A green ring on a white box: white outside it, and white inside.
const ring = () =>
  sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#fff"/><circle cx="100" cy="100" r="60" fill="#fff" stroke="#0a7a3c" stroke-width="20"/></svg>')).png().toBuffer()

describe('reading a website for free', () => {
  it('finds the original behind a shrunken copy', () => {
    expect(fullSize('https://a.com/wp-content/uploads/truck-768x512.jpg')).toBe('https://a.com/wp-content/uploads/truck.jpg')
    expect(fullSize('https://static.wixstatic.com/media/ab12~mv2.png/v1/fill/w_120,h_40,al_c/logo.png')).toBe('https://static.wixstatic.com/media/ab12~mv2.png')
    expect(fullSize('https://a.com/_next/image?url=%2Flogo.png&w=128&q=75')).toBe('https://a.com/logo.png')
    expect(fullSize('https://img1.wsimg.com/isteam/ip/x/logo.png/:/rs=w:200')).toBe('https://img1.wsimg.com/isteam/ip/x/logo.png')
    expect(fullSize('data:image/svg+xml;base64,AA')).toBe('data:image/svg+xml;base64,AA')
  })
  it('puts the brand’s colors ahead of stock ones, and is quick on a hostile stylesheet', () => {
    const c = cssColors('/* #ff00ff */ :root{--primary:#0a7a3c;--wp--preset--color--vivid-red:#cf2e2e} .btn{background:var(--primary)} p{color:#224488}')
    expect([...c.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0])).toEqual(['#0A7A3C', '#224488'])
    const t = Date.now()
    cssColors('/*'.repeat(200_000) + 'a'.repeat(500_000))
    expect(Date.now() - t).toBeLessThan(1500)
  })
  it('takes a logo off its box, keeping white that’s part of the drawing unless told not to', async () => {
    const kept = await unbox(await ring(), false)
    expect((await px(kept, 2, 2))[3]).toBe(0)
    expect((await px(kept, 100, 100))[3]).toBe(255)
    expect((await px(await unbox(await ring(), true), 100, 100))[3]).toBe(0)
    expect(await px(kept, 100, 40)).toEqual([10, 122, 60, 255])
  })
  it('enlarges a small flat logo in its own colors', async () => {
    const small = await sharp(await unbox(await ring(), true)).resize(80).png().toBuffer()
    const big = await enlarge(small)
    expect((await sharp(big).metadata()).width).toBe(1400)
    const [r, g, b, a] = await px(big, 700, 280)
    expect(a).toBe(255)
    expect(Math.abs(r - 10) + Math.abs(g - 122) + Math.abs(b - 60)).toBeLessThan(12)
  })
})
