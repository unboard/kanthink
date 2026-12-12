'use client'

import type { MixProject } from '@/lib/mix/types'

/** Mixes live in this browser (IndexedDB); their pictures live in Cloudinary. */

const DB = 'kanthink-mix'
const STORE = 'mixes'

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

export async function listMixes(): Promise<MixProject[]> {
  const all = await run<MixProject[]>('readonly', (s) => s.getAll() as IDBRequest<MixProject[]>).catch(() => [])
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveMix(p: MixProject): Promise<void> {
  // A canvas still waiting on its layout never outlives the tab that asked for it.
  await run('readwrite', (s) => s.put({ ...p, boards: p.boards.filter((b) => b.sides.length) })).catch(() => {})
}

export async function deleteMix(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id)).catch(() => {})
}
