// Tiny shapefile and zip writers, for tests only.

/** Polygons as lists of rings ([[x, y], …]), in the given winding. */
export function writeShp(shapeType, shapes) {
  const recs = shapes.map(rings => {
    if (shapeType === 1) {
      const b = new DataView(new ArrayBuffer(20))
      b.setInt32(0, 1, true); b.setFloat64(4, rings[0], true); b.setFloat64(12, rings[1], true)
      return new Uint8Array(b.buffer)
    }
    const pts = rings.flat()
    const b = new DataView(new ArrayBuffer(44 + 4 * rings.length + 16 * pts.length))
    b.setInt32(0, shapeType, true)
    b.setInt32(36, rings.length, true)
    b.setInt32(40, pts.length, true)
    let start = 0
    rings.forEach((r, i) => { b.setInt32(44 + 4 * i, start, true); start += r.length })
    pts.forEach((p, i) => { b.setFloat64(44 + 4 * rings.length + 16 * i, p[0], true); b.setFloat64(52 + 4 * rings.length + 16 * i, p[1], true) })
    return new Uint8Array(b.buffer)
  })
  const total = 100 + recs.reduce((n, r) => n + 8 + r.length, 0)
  const out = new Uint8Array(total)
  const dv = new DataView(out.buffer)
  dv.setInt32(0, 9994, false)
  dv.setInt32(24, total / 2, false)
  dv.setInt32(28, 1000, true)
  dv.setInt32(32, shapeType, true)
  const all = shapes.flat(shapeType === 1 ? 0 : 1)
  const xs = shapeType === 1 ? shapes.map(p => p[0]) : all.map(p => p[0])
  const ys = shapeType === 1 ? shapes.map(p => p[1]) : all.map(p => p[1])
  ;[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((v, i) => dv.setFloat64(36 + 8 * i, v, true))
  let o = 100
  recs.forEach((r, i) => { dv.setInt32(o, i + 1, false); dv.setInt32(o + 4, r.length / 2, false); out.set(r, o + 8); o += 8 + r.length })
  return out
}

export function writeDbf(fields, records, encode = s => new TextEncoder().encode(s)) {
  const headerLength = 32 + 32 * fields.length + 1
  const recordLength = 1 + fields.reduce((n, f) => n + f.length, 0)
  const out = new Uint8Array(headerLength + recordLength * records.length + 1)
  const dv = new DataView(out.buffer)
  out[0] = 3
  dv.setUint32(4, records.length, true)
  dv.setUint16(8, headerLength, true)
  dv.setUint16(10, recordLength, true)
  fields.forEach((f, i) => {
    out.set(new TextEncoder().encode(f.name), 32 + 32 * i)
    out[32 + 32 * i + 11] = f.type.charCodeAt(0)
    out[32 + 32 * i + 16] = f.length
    out[32 + 32 * i + 17] = f.decimals ?? 0
  })
  out[headerLength - 1] = 0x0d
  records.forEach((rec, r) => {
    let o = headerLength + r * recordLength
    out[o++] = rec.deleted ? 0x2a : 0x20
    for (const f of fields) {
      const bytes = new Uint8Array(f.length).fill(0x20); bytes.set(encode(String(rec[f.name] ?? '')).subarray(0, f.length))
      out.set(bytes.subarray(0, f.length), o)
      o += f.length
    }
  })
  out[out.length - 1] = 0x1a
  return out
}

export const square = (x, y, s, cw) => { const r = [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]; return cw ? r.reverse() : r }

export function makeZip(entries) {
  const enc = new TextEncoder()
  const locals = [], centrals = []
  let offset = 0
  for (const e of entries) {
    const name = enc.encode(e.name)
    const local = new Uint8Array(30 + name.length + e.data.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(8, e.method, true)
    lv.setUint32(18, e.data.length, true); lv.setUint32(22, e.size ?? e.data.length, true); lv.setUint16(26, name.length, true)
    local.set(name, 30); local.set(e.data, 30 + name.length)
    const central = new Uint8Array(46 + name.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, e.method, true)
    cv.setUint32(20, e.data.length, true); cv.setUint32(24, e.size ?? e.data.length, true)
    cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true)
    central.set(name, 46)
    locals.push(local); centrals.push(central)
    offset += local.length
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true)
  const parts = [...locals, ...centrals, end]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
