import { NextResponse } from 'next/server'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { mixes } from '@/lib/db/schema'
import { now, printUser } from '@/lib/print/server/store'

/**
 * GET → { rev, mix }.
 * PUT { mix, base } → { rev }. `base` is the revision this copy started from (0 for a new
 *   mix). 409 when another device saved since: fetch, merge, try again. 410 once deleted.
 * DELETE → gone everywhere.
 */

type Params = { params: Promise<{ id: string }> }

// Under the platform's 4.5 MB body limit. A full mix is about 250 KB.
const MAX = 4_000_000

async function row(params: Params['params']) {
  const userId = await printUser()
  const { id } = await params
  const mine = and(eq(mixes.userId, userId ?? ''), eq(mixes.id, id))
  return { userId, id, mine }
}

export async function GET(_request: Request, { params }: Params) {
  const { userId, mine } = await row(params)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const r = await db.query.mixes.findFirst({ where: mine })
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (r.deletedAt || !r.data) return NextResponse.json({ error: 'Deleted' }, { status: 410 })
  return NextResponse.json({ rev: r.rev, mix: JSON.parse(r.data) })
}

export async function PUT(request: Request, { params }: Params) {
  const { userId, id, mine } = await row(params)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as { mix?: { id?: unknown; pieces?: unknown; boards?: unknown }; base?: unknown } | null
  const mix = body?.mix
  const base = typeof body?.base === 'number' ? body.base : 0
  if (!mix || mix.id !== id || id.length > 40 || !Array.isArray(mix.pieces) || !Array.isArray(mix.boards)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const data = JSON.stringify(mix)
  if (data.length > MAX) return NextResponse.json({ error: 'That mix is too big to save.' }, { status: 413 })

  if (base > 0) {
    const [done] = await db
      .update(mixes)
      .set({ data, rev: sql`${mixes.rev} + 1`, updatedAt: now() })
      .where(and(mine, eq(mixes.rev, base), isNull(mixes.deletedAt)))
      .returning({ rev: mixes.rev })
    if (done) return NextResponse.json({ rev: done.rev })
  } else {
    const [made] = await db.insert(mixes).values({ userId, id, data, rev: 1, updatedAt: now() }).onConflictDoNothing().returning({ rev: mixes.rev })
    if (made) return NextResponse.json({ rev: made.rev })
  }
  const r = await db.query.mixes.findFirst({ where: mine, columns: { rev: true, deletedAt: true } })
  return NextResponse.json({ error: r?.deletedAt ? 'Deleted' : 'Changed elsewhere', rev: r?.rev ?? 0 }, { status: r?.deletedAt ? 410 : 409 })
}

export async function DELETE(_request: Request, { params }: Params) {
  const { userId, mine } = await row(params)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await db.update(mixes).set({ data: null, deletedAt: now(), updatedAt: now(), rev: sql`${mixes.rev} + 1` }).where(mine)
  return NextResponse.json({ ok: true })
}
