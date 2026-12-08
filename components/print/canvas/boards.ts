'use client'

/**
 * Canvas boards live in this browser, in IndexedDB (an SVG item carries its fonts inline
 * and runs past localStorage's few megabytes). Images are stored server-side; a board is
 * only their arrangement and history.
 */

export type ItemKind = 'image' | 'frame' | 'svg'

export interface Item {
  id: string
  kind: ItemKind
  /** World position and size, in board units (1 unit = 1 screen px at 100%). */
  x: number
  y: number
  w: number
  h: number
  url?: string
  /** Natural pixel size of the image. */
  iw?: number
  ih?: number
  alpha?: boolean
  /** Continue this image's Nano Banana 3 interaction on the next edit. */
  interactionId?: string | null
  /** Where it came from: drawn as a line from each parent. */
  parents?: string[]
  /** What made it: the prompt or the action. */
  label?: string
  svg?: string
  /** A frame's product, from the print catalog. */
  productKey?: string
  /** Waiting on the model: what for, and since when. */
  pending?: { label: string; at: number }
}

export interface Board {
  id: string
  name: string
  items: Item[]
  view: { x: number; y: number; k: number }
  cents: number
  createdAt: number
  updatedAt: number
}

const DB = 'kanthink-canvas'
const STORE = 'boards'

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

export async function listBoards(): Promise<Board[]> {
  const all = await run<Board[]>('readonly', (s) => s.getAll() as IDBRequest<Board[]>).catch(() => [])
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveBoard(b: Board): Promise<void> {
  // Pending placeholders never outlive the tab that was waiting on them.
  await run('readwrite', (s) => s.put({ ...b, items: b.items.filter((i) => !i.pending) })).catch(() => {})
}

export async function deleteBoard(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id)).catch(() => {})
}
