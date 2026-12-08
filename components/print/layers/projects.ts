'use client'

import type { LayerProject } from '@/lib/print/layers'

/**
 * Layers projects live in this browser, in IndexedDB: a live-type SVG carries its fonts
 * and photos inline and runs past localStorage's few megabytes. Images themselves are
 * stored server-side; a project is only their arrangement.
 */

const DB = 'kanthink-layers'
const STORE = 'projects'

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

export async function listProjects(): Promise<LayerProject[]> {
  const all = await run<LayerProject[]>('readonly', (s) => s.getAll() as IDBRequest<LayerProject[]>).catch(() => [])
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveProject(p: LayerProject): Promise<void> {
  await run('readwrite', (s) => s.put(p)).catch(() => {})
}

export async function deleteProject(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id)).catch(() => {})
}
