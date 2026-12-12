'use client'

import { mergeMixes } from '@/lib/mix/merge'
import type { MixProject } from '@/lib/mix/types'

/**
 * Mixes live in the account, with a copy in this browser so they open at once and survive
 * a dead signal. Every change lands in IndexedDB first and goes up a moment later; `sync`
 * brings down what other devices did.
 */

const DB = 'kanthink-mix'
const STORE = 'mixes'
const API = '/api/mix/saved'

/** A mix as this browser holds it. `rev` is the saved revision it's built on, 0 for never saved. */
type Held = MixProject & { rev?: number; dirty?: boolean; owner?: string }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

const held = () => run<Held[]>('readonly', (s) => s.getAll() as IDBRequest<Held[]>).catch(() => [] as Held[])
const one = (id: string) => run<Held | undefined>('readonly', (s) => s.get(id) as IDBRequest<Held | undefined>).catch(() => undefined)
const put = (h: Held) => run('readwrite', (s) => s.put(h)).then(() => {}, () => {})
const drop = (id: string) => run('readwrite', (s) => s.delete(id)).then(() => {}, () => {})

/** Whose browser this is right now, learned from the first sync. */
let owner: string | null = null

function bare(h: Held): MixProject {
  const { rev: _r, dirty: _d, owner: _o, ...mix } = h
  void [_r, _d, _o]
  return mix
}

export async function listMixes(): Promise<MixProject[]> {
  const all = await held()
  return all.filter((h) => !owner || !h.owner || h.owner === owner).sort((a, b) => b.updatedAt - a.updatedAt).map(bare)
}

// One change at a time per browser, so a save never reads a record another is halfway through.
let line: Promise<unknown> = Promise.resolve()
const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => {
  const next = line.then(fn, fn)
  line = next.catch(() => {})
  return next
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>()

export function saveMix(p: MixProject): Promise<void> {
  return inTurn(async () => {
    const was = await one(p.id)
    // A canvas still waiting on its layout never outlives the tab that asked for it.
    await put({ ...p, boards: p.boards.filter((b) => b.sides.length), rev: was?.rev ?? 0, owner: was?.owner ?? owner ?? undefined, dirty: true })
    clearTimeout(waiting.get(p.id))
    waiting.set(p.id, setTimeout(() => void push(p.id), 1500))
  })
}

async function push(id: string): Promise<void> {
  waiting.delete(id)
  if (!owner) return
  for (let tries = 0; tries < 3; tries++) {
    const h = await one(id)
    if (!h?.dirty || (h.owner && h.owner !== owner)) return
    const res = await fetch(`${API}/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mix: bare(h), base: h.rev ?? 0 }) }).catch(() => null)
    // No signal, or signed out: it stays marked, and the next sync sends it.
    if (!res) return
    if (res.ok) {
      const { rev } = (await res.json()) as { rev: number }
      await inTurn(async () => {
        const now = await one(id)
        if (now) await put({ ...now, rev, owner: owner!, dirty: now.updatedAt !== h.updatedAt })
      })
      return
    }
    if (res.status === 410) return void (await drop(id))
    if (res.status !== 409) return
    const theirs = await pull(id)
    if (!theirs) return
    await inTurn(async () => {
      const now = await one(id)
      if (now) await put({ ...mergeMixes(bare(now), theirs.mix), rev: theirs.rev, owner: owner!, dirty: true })
    })
    changed?.(id)
  }
}

const pull = (id: string) =>
  fetch(`${API}/${id}`).then((r) => (r.ok ? (r.json() as Promise<{ rev: number; mix: MixProject }>) : null), () => null)

/** Told when a mix changed under the page because another device had saved it. */
let changed: ((id: string) => void) | null = null
export const onMerged = (fn: ((id: string) => void) | null) => {
  changed = fn
}

/** Bring this browser and the account together. */
export async function sync(): Promise<void> {
  const res = await fetch(API).catch(() => null)
  if (!res?.ok) return
  const r = (await res.json()) as { owner: string; mixes: { id: string; rev: number; gone: boolean }[] }
  owner = r.owner
  const here = new Map((await held()).filter((h) => !h.owner || h.owner === owner).map((h) => [h.id, h]))
  const want = r.mixes.filter((m) => !m.gone && (here.get(m.id)?.rev ?? 0) < m.rev)
  for (const m of r.mixes) if (m.gone && here.has(m.id)) await drop(m.id)
  for (let i = 0; i < want.length; i += 5)
    await Promise.all(
      want.slice(i, i + 5).map(async ({ id }) => {
        const theirs = await pull(id)
        if (!theirs) return
        await inTurn(async () => {
          const now = await one(id)
          await put({ ...(now?.dirty ? mergeMixes(bare(now), theirs.mix) : theirs.mix), rev: theirs.rev, owner: owner!, dirty: !!now?.dirty })
        })
        changed?.(id)
      }),
    )
  // Anything made here that the account hasn't heard about, including mixes from before it kept them.
  const gone = new Set(r.mixes.filter((m) => m.gone).map((m) => m.id))
  const known = new Set(r.mixes.map((m) => m.id))
  for (const h of await held()) {
    if (gone.has(h.id) || (h.owner && h.owner !== owner) || (known.has(h.id) && !h.dirty)) continue
    if (!h.dirty) await put({ ...h, dirty: true })
    await push(h.id)
  }
}

export async function deleteMix(id: string): Promise<void> {
  clearTimeout(waiting.get(id))
  waiting.delete(id)
  await inTurn(() => drop(id))
  await fetch(`${API}/${id}`, { method: 'DELETE' }).catch(() => {})
}
