import { NextResponse } from 'next/server'
import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { mixes } from '@/lib/db/schema'
import { printUser } from '@/lib/print/server/store'

/** GET → { owner, mixes: [{ id, rev, gone }] }: what exists, so a browser fetches only what changed. */
export async function GET() {
  const userId = await printUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const rows = await db.select({ id: mixes.id, rev: mixes.rev, deletedAt: mixes.deletedAt }).from(mixes).where(eq(mixes.userId, userId)).orderBy(desc(mixes.updatedAt)).limit(300)
  return NextResponse.json({ owner: userId, mixes: rows.map((r) => ({ id: r.id, rev: r.rev, gone: !!r.deletedAt })) })
}
