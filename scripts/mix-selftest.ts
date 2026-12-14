/**
 * End-to-end check of The Mix (/mix) against the real models.
 *
 *   npx tsx scripts/mix-selftest.ts cloud "<prompt>"          plan, then every ingredient
 *   npx tsx scripts/mix-selftest.ts again <project.json> "<prompt>"   the same business's next mix
 *   npx tsx scripts/mix-selftest.ts site <address>            what a website gives, and what's lifted from its photos
 *   npx tsx scripts/mix-selftest.ts photos <file> …           a whole cloud from snapshots alone
 *   npx tsx scripts/mix-selftest.ts gather <file> …           add snapshots to the saved cloud
 *   npx tsx scripts/mix-selftest.ts like <file> flyer-letter …   make pieces that work the way a photo does
 *   npx tsx scripts/mix-selftest.ts bake postcard-6x4 yard-sign …   bake from that cloud
 *
 * State is kept in MIX_OUT/project.json, so baking can be run again and again against
 * one cloud (a cloud is about a dollar, a canvas a few cents). Boards are rendered in
 * headless Chromium by the same code the page uses. Uses OWNER_GOOGLE_API_KEY. Nothing
 * is saved to the database; images go to Cloudinary under mix-selftest.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { resolve } from 'path'

for (const line of readFileSync(resolve(__dirname, '..', '.env.local'), 'utf-8').split('\n')) {
  const t = line.trim()
  if (!t || t.startsWith('#')) continue
  const i = t.indexOf('=')
  if (i > 0 && !process.env[t.slice(0, i)]) process.env[t.slice(0, i)] = t.slice(i + 1).replace(/^"|"$/g, '')
}

const OUT = process.env.MIX_OUT ?? process.cwd()
mkdirSync(OUT, { recursive: true })
const FILE = resolve(OUT, 'project.json')

type Project = import('../lib/mix/types').MixProject
const load = (): Project => JSON.parse(readFileSync(FILE, 'utf8'))
const save = (p: Project) => writeFileSync(FILE, JSON.stringify(p, null, 1))

async function cloud(ctx: { userId: string; apiKey: string }, prompt: string, was?: Project) {
  const { makePlan } = await import('../lib/mix/server/plan')
  const { makeCutouts, makeScenes, makeSurfaces, sheetOf } = await import('../lib/mix/server/ingredients')
  const t0 = Date.now()
  const secs = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`
  const before = was && { pieces: was.pieces, style: was.plan!.style, fonts: was.plan!.fonts }
  const site = was && { name: was.facts.name, phone: was.facts.phone, web: was.facts.web, about: was.prompt, text: '', colors: was.plan!.palette.map((c) => c.hex), fonts: [was.plan!.fonts.display, was.plan!.fonts.text] }
  const { tintIn } = await import('../lib/mix/tint')
  const { plan, keep, cents } = await makePlan(ctx, prompt, [], [], site, before, tintIn(prompt) ?? undefined)
  const kept = was?.pieces.filter((x) => keep.includes(x.id)) ?? []
  if (was) console.log(`kept ${kept.length}: ${kept.map((x) => x.name).join(', ')}`)
  console.log(`plan ${secs()} ${cents.toFixed(1)}¢\n  ${plan.style}\n  ${plan.hows?.map((h) => `[${h.name}] ${h.how}`).join('\n  ')}\n  ${plan.palette.map((c) => `${c.hex} ${c.name}`).join(', ')}\n  ${plan.fonts.display} ${plan.fonts.displayWeight} + ${plan.fonts.text}\n  ${plan.words.join(' | ')}\n  ${plan.formats.map((f) => `${f.key} (${f.why})`).join(', ')}`)
  const p: Project = { id: 'selftest', prompt, plan, pieces: kept, boards: [], facts: was?.facts ?? plan.facts, cents, createdAt: Date.now(), updatedAt: Date.now() }
  save(p)
  const run = async (name: string, fn: () => Promise<{ pieces: Project['pieces']; cents: number }>) => {
    try {
      const r = await fn()
      p.pieces.push(...r.pieces)
      p.cents += r.cents
      save(p)
      console.log(`${name} ${secs()} ${r.cents.toFixed(1)}¢ ${r.pieces.length} pieces: ${r.pieces.map((x) => x.name + (x.cut?.length ? ` [cut ${x.cut}]` : '')).join(', ')}`)
    } catch (e) {
      console.log(`${name} FAILED ${secs()}`, (e as Error).message)
    }
  }
  await Promise.all([
    ...[0, 1, 2].filter((n) => n < plan.hows!.length).map((n) => run(plan.hows?.[n]?.name ?? `sheet ${n}`, () => makeCutouts(ctx, plan, sheetOf(plan, n)))),
    run('surfaces', () => makeSurfaces(ctx, plan)),
    run('scenes', () => makeScenes(ctx, plan)),
  ])
  console.log(`\n${p.pieces.length} ingredients, ${p.cents.toFixed(0)}¢, ${secs()}`)
}

async function harvest(ctx: { userId: string; apiKey: string }, mode: string, args: string[]) {
  const { makePlan } = await import('../lib/mix/server/plan')
  const { lift, readSite } = await import('../lib/mix/server/harvest')
  const { makeCutouts } = await import('../lib/mix/server/ingredients')
  const { normalizeUpload, storeImage } = await import('../lib/print/server/images')
  const t0 = Date.now()
  const say = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a)
  let site: import('../lib/mix/types').Site | undefined
  let urls: string[]
  let images: Awaited<ReturnType<typeof readSite>>['images'] = []
  if (mode === 'site') {
    const r = await readSite(ctx, args[0])
    site = r.site
    images = r.images
    urls = r.images.map((i) => i.url)
    say('site', JSON.stringify({ ...r.site, text: r.site.text.slice(0, 400) }, null, 1), r.images)
  } else urls = await Promise.all(args.map(async (f) => (await storeImage(await normalizeUpload(readFileSync(f), { keepAlpha: false, maxEdge: 3000 }), ctx.userId, 'assets')).url))
  let p: Project
  if (mode === 'gather') p = load()
  else {
    const { plan, attached, cents } = await makePlan(ctx, '', urls, [], site)
    say(`plan ${cents.toFixed(1)}¢`, plan.title, '\n ', plan.style, '\n ', plan.palette.map((c) => `${c.hex} ${c.name}`).join(', '), '\n ', plan.words.join(' | '), '\n ', attached, plan.facts)
    const { nanoid } = await import('nanoid')
    const logo = images.find((i) => i.logo)
    p = { id: 'selftest', prompt: site ? `From their website, as facts only: ${site.name}\n${site.about}\n${site.text}` : 'A collection gathered from pictures.', plan, pieces: logo ? [{ id: nanoid(6), name: 'Logo', role: 'logo', url: logo.url, w: logo.w, h: logo.h }] : [], boards: [], facts: site ? { name: site.name, phone: site.phone, web: site.web } : plan.facts, cents, createdAt: Date.now(), updatedAt: Date.now() }
    urls = urls.filter((_, i) => attached[i].role === 'photo' || attached[i].role === 'inspiration').slice(0, 4)
    const c = await makeCutouts(ctx, plan, plan.objects.slice(0, 16), urls)
    p.pieces.push(...c.pieces)
    p.cents += c.cents
    say(`cutouts ${c.cents.toFixed(1)}¢ ${c.pieces.length}`)
  }
  save(p)
  if (!urls.length) return
  const r = await lift(ctx, p.plan!, urls, mode === 'gather')
  say(`lift ${r.cents.toFixed(1)}¢`, r.pictures, r.pieces.map((x) => `${x.name} (${x.role} ${x.w}×${x.h})`).join(', '), '\n ', r.style, r.colors)
  writeFileSync(resolve(OUT, 'lifted.json'), JSON.stringify(r.pieces))
  p.pieces.push(...r.pieces)
  p.cents += r.cents
  save(p)
}

async function bakeAll(ctx: { userId: string; apiKey: string }, keys: string[], like?: { images: string[]; recipe: string }) {
  const { bake } = await import('../lib/mix/server/bake')
  const { formatOf } = await import('../lib/mix/formats')
  const { chromium } = await import('playwright')
  const esbuild = await import('esbuild')
  const p = load()
  const plan = p.plan!
  const js = await esbuild.build({ entryPoints: [resolve(__dirname, '../lib/mix/browser.ts')], bundle: true, write: false, format: 'iife', globalName: 'Mix' })
  const browser = await chromium.launch()
  const page = await browser.newPage()
  await page.setContent('<body></body>')
  await page.addScriptTag({ content: js.outputFiles[0].text })
  const render = async (board: Project['boards'][number]) =>
    (await page.evaluate(
      async ({ p, board }) => {
        const M = (window as unknown as { Mix: typeof import('../lib/mix/browser') }).Mix
        const mended = await M.mend(p, board)
        return { ...(await M.look(p, mended, 1100)), board: mended }
      },
      { p, board },
    )) as { images: string[]; problems: string[]; board: typeof board }
  const others: string[] = []
  await Promise.all(
    keys.map(async (key, n) => {
      const format = formatOf(key)!
      const t0 = Date.now()
      const first = await bake(ctx, { prompt: p.prompt, plan, facts: p.facts, pieces: p.pieces, format, like, others: like ? undefined : others, move: like ? undefined : n + Number(process.env.MIX_MOVE ?? 0) })
      const board = { id: key, format: key, idea: first.idea, sides: first.sides }
      const a = await render(board)
      const put = (tag: string, imgs: string[]) => imgs.forEach((u, i) => writeFileSync(resolve(OUT, `${key}-${i}-${tag}.jpg`), Buffer.from(u.split(',')[1], 'base64')))
      put('1', a.images)
      const t1 = Date.now()
      const second = await bake(ctx, { prompt: p.prompt, plan, facts: p.facts, pieces: p.pieces, format, like, current: a.board.sides, seen: { images: a.images.map((u) => Buffer.from(u.split(',')[1], 'base64')), problems: a.problems } })
      const b = await render({ ...board, idea: second.idea || board.idea, sides: second.sides })
      const done = b.board
      put('2', b.images)
      p.boards = [...p.boards.filter((x) => x.id !== key), done]
      p.cents += first.cents + second.cents
      save(p)
      console.log(`${key}: "${done.idea}" ${first.cents.toFixed(1)}¢ ${((t1 - t0) / 1000).toFixed(0)}s → look ${second.cents.toFixed(1)}¢ ${((Date.now() - t1) / 1000).toFixed(0)}s; problems ${a.problems.length} → ${b.problems.length}`)
      if (b.problems.length) console.log('   ', b.problems.join('\n    '))
    }),
  )
  await browser.close()
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2)
  const apiKey = process.env.OWNER_GOOGLE_API_KEY
  if (!apiKey) throw new Error('OWNER_GOOGLE_API_KEY is not set')
  const ctx = { userId: 'mix-selftest', apiKey }
  if (mode === 'cloud') return cloud(ctx, rest[0])
  if (mode === 'again') return cloud(ctx, rest[1], JSON.parse(readFileSync(rest[0], 'utf8')))
  if (mode === 'site' || mode === 'photos' || mode === 'gather') return harvest(ctx, mode, rest)
  if (!existsSync(FILE)) throw new Error('Run "cloud" first.')
  if (mode === 'like') {
    const { study } = await import('../lib/mix/server/harvest')
    const { normalizeUpload, storeImage } = await import('../lib/print/server/images')
    const url = (await storeImage(await normalizeUpload(readFileSync(rest[0]), { keepAlpha: false, maxEdge: 3000 }), ctx.userId, 'assets')).url
    const p = load()
    const r = await study(ctx, p.plan!, [url], process.env.MIX_WISH ?? '')
    console.log(`study ${r.cents.toFixed(1)}¢\n  ${r.recipe}\n  ${r.pieces.map((x) => `${x.name} (${x.role})`).join(', ')}`)
    p.pieces.push(...r.pieces)
    save(p)
    return bakeAll(ctx, rest.slice(1), { images: [url], recipe: r.recipe })
  }
  return bakeAll(ctx, rest.length ? rest : ['postcard-6x4', 'yard-sign', 'social-square'])
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err)
    process.exit(1)
  },
)
