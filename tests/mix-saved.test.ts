import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as schema from '../lib/db/schema'
import { CREATE_TABLE_STATEMENTS } from '../lib/db/migrations.mjs'
import { mergeMixes } from '../lib/mix/merge'
import type { MixProject, WordsEl } from '../lib/mix/types'

const h = vi.hoisted(() => ({ db: null as unknown, user: 'ann' as string | null }))
vi.mock('@/lib/db', () => ({ get db() { return h.db } }))
vi.mock('@/lib/print/server/store', () => ({ printUser: async () => h.user, now: () => 1000 }))
vi.mock('@/lib/print/server/images', () => ({ isOwnImageUrl: (u: string) => u.startsWith('https://ours/') }))

const mix = (over: Partial<MixProject> = {}): MixProject => ({ id: 'm1', prompt: 'p', pieces: [], boards: [], facts: { name: '', phone: '', web: '' }, cents: 0, createdAt: 1, updatedAt: 1, ...over })
const piece = (id: string) => ({ id, name: id, role: 'object' as const, url: 'https://ours/x.png', w: 1, h: 1 })

beforeAll(async () => {
  const client = createClient({ url: ':memory:' })
  for (const s of CREATE_TABLE_STATEMENTS.filter((s: string) => /EXISTS (mixes|mix_finds) /.test(s))) await client.execute(s.replace(/,\s*FOREIGN KEY[\s\S]*cascade/, ''))
  h.db = drizzle(client, { schema })
})

const call = async (method: 'GET' | 'PUT' | 'DELETE', id: string, body?: unknown) => {
  const r = await import('../app/api/mix/saved/[id]/route')
  const res = await r[method](new Request('http://x', { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id }) })
  return { status: res.status, body: await res.json() }
}

describe('mixes saved to the account', () => {
  it('refuses to save over another device, and lets a merged copy through', async () => {
    expect((await call('PUT', 'm1', { mix: mix(), base: 0 })).body.rev).toBe(1)
    expect((await call('PUT', 'm1', { mix: mix({ pieces: [piece('phone')] }), base: 1 })).body.rev).toBe(2)
    const stale = await call('PUT', 'm1', { mix: mix({ pieces: [piece('laptop')] }), base: 1 })
    expect([stale.status, stale.body.rev]).toEqual([409, 2])
    const theirs = (await call('GET', 'm1')).body
    const both = mergeMixes(mix({ pieces: [piece('laptop')], updatedAt: 5 }), theirs.mix)
    expect((await call('PUT', 'm1', { mix: both, base: 2 })).body.rev).toBe(3)
    expect((await call('GET', 'm1')).body.mix.pieces.map((p: { id: string }) => p.id).sort()).toEqual(['laptop', 'phone'])
  })
  it('keeps people apart and deleted mixes deleted', async () => {
    h.user = 'bob'
    expect((await call('GET', 'm1')).status).toBe(404)
    await call('DELETE', 'm1')
    h.user = null
    expect((await call('GET', 'm1')).status).toBe(401)
    h.user = 'ann'
    expect((await call('GET', 'm1')).status).toBe(200)
    await call('DELETE', 'm1')
    expect((await call('PUT', 'm1', { mix: mix(), base: 3 })).status).toBe(410)
    expect((await call('PUT', 'm1', { mix: mix(), base: 0 })).status).toBe(410)
  })
  it('only deletes your own finds', async () => {
    const { GET, POST, DELETE } = await import('../app/api/mix/finds/route')
    const post = (b: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(b) }))
    const { id } = await (await post({ url: 'https://ours/a.jpg', w: 10, h: 20 })).json()
    expect((await post({ url: 'https://elsewhere/a.jpg', w: 10, h: 20 })).status).toBe(400)
    h.user = 'bob'
    await DELETE(new Request('http://x', { method: 'DELETE', body: JSON.stringify({ ids: [id] }) }))
    h.user = 'ann'
    expect((await (await GET()).json()).finds).toHaveLength(1)
  })
})

describe('merging two devices', () => {
  it('never redoes finished work or brings back what was tossed', () => {
    const a = mix({ updatedAt: 9, pieces: [{ ...piece('snap'), todo: 5 }, piece('old')] })
    const b = mix({ updatedAt: 3, pieces: [{ ...piece('snap'), name: 'Door' }, { ...piece('old'), tossed: true }] })
    const m = mergeMixes(a, b).pieces
    expect(m[0]).toMatchObject({ name: 'Door' })
    expect(m[0].todo).toBeUndefined()
    expect(m[1].tossed).toBe(true)
  })
})

describe('contact details a shop doesn’t have', () => {
  it('drops the blank and keeps the rest', async () => {
    const { withoutBlanks } = await import('../lib/mix/server/bake')
    const el = (text: string) => ({ id: 'w', t: 'words', text, font: 'text', color: '#000000', align: 'left', x: 0, y: 0, w: 1, h: 1 }) as WordsEl
    const shop = { name: 'Tartine', phone: '', web: 'tartine.com' }
    expect(withoutBlanks(el('{phone}'), shop)).toBeNull()
    expect(withoutBlanks(el('{name}\n{phone} · {web}'), shop)?.text).toBe('{name}\n{web}')
    expect(withoutBlanks(el('{phone}'), { name: '', phone: '', web: '' })?.text).toBe('{phone}')
  })
})
