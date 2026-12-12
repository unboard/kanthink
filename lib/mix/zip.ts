/** A plain zip with nothing compressed: everything in a pack is already JPEG, PNG or PDF. */

let table: Uint32Array | null = null
export function crc32(data: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
      let c = i
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[i] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder()
  const entries = files.map((f) => ({ name: enc.encode(f.name), data: f.data, crc: crc32(f.data) }))
  const size = entries.reduce((n, e) => n + 30 + 46 + 2 * e.name.length + e.data.length, 22)
  const out = new Uint8Array(size)
  const view = new DataView(out.buffer)
  let at = 0
  const starts: number[] = []
  // 0x0800: names are UTF-8. 0x0021: 1 January 1980, the zip epoch.
  const common = (o: number, e: (typeof entries)[number]) => {
    view.setUint16(o, 20, true)
    view.setUint16(o + 2, 0x0800, true)
    view.setUint16(o + 8, 0x0021, true)
    view.setUint32(o + 10, e.crc, true)
    view.setUint32(o + 14, e.data.length, true)
    view.setUint32(o + 18, e.data.length, true)
    view.setUint16(o + 22, e.name.length, true)
  }
  for (const e of entries) {
    starts.push(at)
    view.setUint32(at, 0x04034b50, true)
    common(at + 4, e)
    out.set(e.name, at + 30)
    out.set(e.data, at + 30 + e.name.length)
    at += 30 + e.name.length + e.data.length
  }
  const dir = at
  entries.forEach((e, i) => {
    view.setUint32(at, 0x02014b50, true)
    view.setUint16(at + 4, 20, true)
    common(at + 6, e)
    view.setUint32(at + 42, starts[i], true)
    out.set(e.name, at + 46)
    at += 46 + e.name.length
  })
  view.setUint32(at, 0x06054b50, true)
  view.setUint16(at + 8, entries.length, true)
  view.setUint16(at + 10, entries.length, true)
  view.setUint32(at + 12, at - dir, true)
  view.setUint32(at + 16, dir, true)
  return out
}
