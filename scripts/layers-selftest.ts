/**
 * End-to-end check of Layers (/print/layers) against the real Nano Banana 3.
 *
 *   npx tsx scripts/layers-selftest.ts [productKey] [brief]
 *
 * Draws four ideas, develops the first into layers, edits only the words, restyles only the background, adds
 * a piece, refits the set onto a postcard, makes the print file, and sets a live-type
 * SVG. Writes each stage as a PNG to PRINT_OUT (or the cwd), and checks the one claim
 * the surface makes: an edit to one layer leaves every other layer's image identical.
 * Uses OWNER_GOOGLE_API_KEY. Nothing is saved to the database.
 */
import { readFileSync, writeFileSync } from 'fs'
import { resolve } from 'path'

for (const line of readFileSync(resolve(__dirname, '..', '.env.local'), 'utf-8').split('\n')) {
  const t = line.trim()
  if (!t || t.startsWith('#')) continue
  const i = t.indexOf('=')
  if (i > 0 && !process.env[t.slice(0, i)]) process.env[t.slice(0, i)] = t.slice(i + 1).replace(/^"|"$/g, '')
}

const OUT = process.env.PRINT_OUT ?? process.cwd()

async function main() {
  const [productKey = 'flyer-letter', brief = 'Grand opening for a neighborhood bakery called Hearth & Crumb — free cinnamon roll with every coffee this Saturday, 7am–noon, 412 Elm Street'] = process.argv.slice(2)
  const { catalogProduct } = await import('../lib/print/spec')
  const L = await import('../lib/print/server/layers')
  const { fetchOwnImage } = await import('../lib/print/server/images')
  const apiKey = process.env.OWNER_GOOGLE_API_KEY
  if (!apiKey) throw new Error('OWNER_GOOGLE_API_KEY is not set')
  const ctx = { userId: 'layers-selftest', apiKey }
  const spec = catalogProduct(productKey)!.spec
  let total = 0
  const t0 = Date.now()
  const step = (name: string, cents: number) => {
    total += cents
    console.log(`✓ ${name.padEnd(22)} ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s   ${cents.toFixed(1)}¢`)
  }
  const save = async (name: string, layers: Awaited<ReturnType<typeof L.develop>>['layers'], w: number, h: number) =>
    writeFileSync(resolve(OUT, `${name}.png`), await L.flattenLayers(layers, w, h))

  const ideas = await L.ideas(ctx, spec, brief)
  for (const [i, idea] of ideas.ideas.entries()) writeFileSync(resolve(OUT, `0-idea-${i + 1}.jpg`), await fetchOwnImage(idea.url))
  step(`${ideas.ideas.length} ideas`, ideas.cents)
  console.log('   ', ideas.ideas.map((i) => i.name).join(' · '))

  const s = await L.develop(ctx, ideas.ideas[0].url, spec)
  step(`develop (${s.layers.length} layers)`, s.cents)
  console.log('   ', s.layers.map((l) => `${l.name} [${l.kind}]`).join(' · '))
  await save('1-split', s.layers, s.width, s.height)
  const sheet = { width: s.width, height: s.height }
  let layers = s.layers

  // The last words layer: on a flyer that's the details, where the day is.
  const words = [...layers].reverse().find((l) => l.kind === 'words')
  if (words) {
    const e = await L.editLayer(ctx, words, sheet, 'Change Saturday to Sunday', brief)
    const before = layers
    layers = layers.map((l) => (l.id === words.id ? { ...l, url: e.url, box: e.box, edits: 1 } : l))
    const others = layers.filter((l) => l.id !== words.id)
    const same = others.every((l) => before.find((b) => b.id === l.id)?.url === l.url)
    step('edit words', e.cents)
    console.log(`    other ${others.length} layers untouched: ${same ? 'yes' : 'NO'}`)
    await save('2-words', layers, s.width, s.height)
  }

  const bg = layers.find((l) => l.kind === 'background')!
  const r = await L.restyleBackground(ctx, bg.url, 'Deep navy with soft gold flecks, for the holidays', brief, { layers, sheet })
  layers = layers.map((l) => (l.id === bg.id ? { ...l, url: r.url, edits: 1 } : l))
  step('restyle background', r.cents)
  await save('3-background', layers, s.width, s.height)

  const a = await L.addElement(ctx, 'a round gold badge that says "Free coffee"', sheet)
  layers = [...layers, a.layer]
  step('add a piece', a.cents)
  await save('4-added', layers, s.width, s.height)

  const f = await L.refitToProduct(ctx, layers, sheet, catalogProduct('postcard-6x4')!.spec, brief)
  step('refit to postcard', f.cents)
  await save('5-postcard', f.layers, f.width, f.height)

  const p = await L.printFile(ctx, layers, sheet, spec)
  writeFileSync(resolve(OUT, '6-print.jpg'), await fetchOwnImage(p.url))
  step(`print ${p.width}×${p.height} ${p.dpi}dpi ${p.upscaled ?? ''}`, p.cents)

  const t = await L.liveType(ctx, spec, ideas.ideas[1] ?? ideas.ideas[0])
  writeFileSync(resolve(OUT, '7-live-type.svg'), t.svg)
  const texts = [...t.svg.matchAll(/<text\b/g)].length
  step(`live type (${texts} texts, ${(t.svg.length / 1024).toFixed(0)} KB)`, t.cents)
  console.log(`    fonts embedded: ${/@font-face/.test(t.svg) ? 'yes' : 'no'}`)

  console.log(`\nTotal ${total.toFixed(1)}¢ in ${((Date.now() - t0) / 1000).toFixed(0)} s → ${OUT}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
