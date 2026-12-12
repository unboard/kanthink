import { NextResponse } from 'next/server'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { db } from '@/lib/db'
import { mixFinds } from '@/lib/db/schema'
import { isOwnImageUrl } from '@/lib/print/server/images'
import { now, printUser } from '@/lib/print/server/store'

/** Pictures waiting to be used. GET → { finds }. POST { url, w, h } → { id }. DELETE { ids }. */

export async function GET() {
  const userId = await printUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const rows = await db.select().from(mixFinds).where(eq(mixFinds.userId, userId)).orderBy(desc(mixFinds.createdAt)).limit(60)
  return NextResponse.json({ finds: rows.map((r) => ({ id: r.id, url: r.url, w: r.width, h: r.height, alpha: false })) })
}

export async function POST(request: Request) {
  const userId = await printUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = (await request.json().catch(() => null)) as { url?: unknown; w?: unknown; h?: unknown } | null
  if (typeof b?.url !== 'string' || !isOwnImageUrl(b.url) || !(Number(b.w) > 0) || !(Number(b.h) > 0)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const id = nanoid(10)
  await db.insert(mixFinds).values({ id, userId, url: b.url, width: Math.round(Number(b.w)), height: Math.round(Number(b.h)), createdAt: now() })
  return NextResponse.json({ id })
}

export async function DELETE(request: Request) {
  const userId = await printUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = (await request.json().catch(() => null)) as { ids?: unknown } | null
  const ids = Array.isArray(b?.ids) ? b.ids.filter((i): i is string => typeof i === 'string').slice(0, 60) : []
  if (ids.length) await db.delete(mixFinds).where(and(eq(mixFinds.userId, userId), inArray(mixFinds.id, ids)))
  return NextResponse.json({ ok: true })
}
