/**
 * End-to-end check of The Mix (/mix) against the real models.
 *
 *   npx tsx scripts/mix-selftest.ts cloud "<prompt>"          plan, then every ingredient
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

async function cloud(ctx: { userId: string; apiKey: string }, prompt: string) {
  const { makePlan } = await import('../lib/mix/server/plan')
  const { makeCutouts, makeGraphics, makeScenes } = await import('../lib/mix/server/ingredients')
  const t0 = Date.now()
  const secs = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`
  const { plan, cents } = await makePlan(ctx, prompt, [], [])
  console.log(`plan ${secs()} ${cents.toFixed(1)}¢\n  ${plan.style}\n  ${plan.palette.map((c) => `${c.hex} ${c.name}`).join(', ')}\n  ${plan.fonts.display} ${plan.fonts.displayWeight} + ${plan.fonts.text}\n  ${plan.words.join(' | ')}\n  ${plan.formats.map((f) => `${f.key} (${f.why})`).join(', ')}`)
  const p: Project = { id: 'selftest', prompt, plan, pieces: [], boards: [], facts: plan.facts, cents, createdAt: Date.now(), updatedAt: Date.now() }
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
    run('cutouts A', () => makeCutouts(ctx, plan, plan.objects.slice(0, 16))),
    run('cutouts B', () => makeCutouts(ctx, plan, plan.objects.slice(16, 32))),
    run('graphics A', () => makeGraphics(ctx, plan, plan.graphics.slice(0, 16))),
    run('graphics B', () => makeGraphics(ctx, plan, plan.graphics.slice(16, 32))),
    run('scenes', () => makeScenes(ctx, plan)),
  ])
  console.log(`\n${p.pieces.length} ingredients, ${p.cents.toFixed(0)}¢, ${secs()}`)
}

async function bakeAll(ctx: { userId: string; apiKey: string }, keys: string[]) {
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
      const first = await bake(ctx, { prompt: p.prompt, plan, facts: p.facts, pieces: p.pieces, format, others, move: n + Number(process.env.MIX_MOVE ?? 0) })
      const board = { id: key, format: key, idea: first.idea, sides: first.sides }
      const a = await render(board)
      const put = (tag: string, imgs: string[]) => imgs.forEach((u, i) => writeFileSync(resolve(OUT, `${key}-${i}-${tag}.jpg`), Buffer.from(u.split(',')[1], 'base64')))
      put('1', a.images)
      const t1 = Date.now()
      const second = await bake(ctx, { prompt: p.prompt, plan, facts: p.facts, pieces: p.pieces, format, current: a.board.sides, seen: { images: a.images.map((u) => Buffer.from(u.split(',')[1], 'base64')), problems: a.problems } })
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
  if (!existsSync(FILE)) throw new Error('Run "cloud" first.')
  return bakeAll(ctx, rest.length ? rest : ['postcard-6x4', 'yard-sign', 'social-square'])
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err)
    process.exit(1)
  },
)
