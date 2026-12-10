// GeoJSON geometry → WKT text and WKB (ISO, little-endian, as hex). Pure; used by the map's copy buttons.
// Z values are kept when every position has a third number (WKT "Z", WKB type + 1000).

const CODES = { Point: 1, LineString: 2, Polygon: 3, MultiPoint: 4, MultiLineString: 5, MultiPolygon: 6, GeometryCollection: 7 }

function hasZ(g) {
  if (g.type === 'GeometryCollection') return g.geometries.length > 0 && g.geometries.every(hasZ)
  let z = true, any = false
  const walk = c => { if (typeof c[0] === 'number') { any = true; z &&= c.length > 2 && Number.isFinite(c[2]) } else c.forEach(walk) }
  walk(g.coordinates)
  return any && z
}

const num = (v, digits) => (digits === undefined ? String(v) : String(+v.toFixed(digits)))

/** @param {any} g GeoJSON geometry  @param {number} [digits] decimals to keep (default: all) */
export function toWkt(g, digits) {
  if (!g?.type || !(g.type in CODES)) throw new Error('Not a GeoJSON geometry')
  const z = hasZ(g)
  const pos = c => (z ? c.slice(0, 3) : c.slice(0, 2)).map(v => num(v, digits)).join(' ')
  const ring = cs => `(${cs.map(pos).join(', ')})`
  const poly = rs => `(${rs.map(ring).join(', ')})`
  const tag = g.type.toUpperCase() + (z ? ' Z' : '')
  const empty = c => !c || c.length === 0
  switch (g.type) {
    case 'Point': return empty(g.coordinates) ? `${tag} EMPTY` : `${tag} (${pos(g.coordinates)})`
    case 'LineString': return empty(g.coordinates) ? `${tag} EMPTY` : `${tag} ${ring(g.coordinates)}`
    case 'Polygon': return empty(g.coordinates) ? `${tag} EMPTY` : `${tag} ${poly(g.coordinates)}`
    case 'MultiPoint': return empty(g.coordinates) ? `${tag} EMPTY` : `${tag} (${g.coordinates.map(c => `(${pos(c)})`).join(', ')})`
    case 'MultiLineString': return empty(g.coordinates) ? `${tag} EMPTY` : `${tag} (${g.coordinates.map(ring).join(', ')})`
    case 'MultiPolygon': return empty(g.coordinates) ? `${tag} EMPTY` : `${tag} (${g.coordinates.map(poly).join(', ')})`
    case 'GeometryCollection': return empty(g.geometries) ? `${tag} EMPTY` : `${tag} (${g.geometries.map(x => toWkt(x, digits)).join(', ')})`
  }
}

/** @returns {Uint8Array} ISO WKB, little-endian */
export function toWkb(g) {
  if (!g?.type || !(g.type in CODES)) throw new Error('Not a GeoJSON geometry')
  const parts = []
  const write = geom => {
    const z = hasZ(geom)
    const dims = z ? 3 : 2
    const header = new DataView(new ArrayBuffer(5))
    header.setUint8(0, 1)
    header.setUint32(1, CODES[geom.type] + (z ? 1000 : 0), true)
    parts.push(new Uint8Array(header.buffer))
    const u32 = n => { const d = new DataView(new ArrayBuffer(4)); d.setUint32(0, n, true); parts.push(new Uint8Array(d.buffer)) }
    const pt = c => { const d = new DataView(new ArrayBuffer(8 * dims)); for (let i = 0; i < dims; i++) d.setFloat64(8 * i, c?.[i] ?? NaN, true); parts.push(new Uint8Array(d.buffer)) }
    const line = cs => { u32(cs.length); cs.forEach(pt) }
    const poly = rs => { u32(rs.length); rs.forEach(line) }
    const sub = (type, items) => { u32(items.length); items.forEach(coordinates => write({ type, coordinates })) }
    const c = geom.coordinates
    switch (geom.type) {
      case 'Point': pt(c?.length ? c : null); break // empty point = NaN coordinates (the usual convention)
      case 'LineString': line(c); break
      case 'Polygon': poly(c); break
      case 'MultiPoint': sub('Point', c); break
      case 'MultiLineString': sub('LineString', c); break
      case 'MultiPolygon': sub('Polygon', c); break
      case 'GeometryCollection': u32(geom.geometries.length); geom.geometries.forEach(write); break
    }
  }
  write(g)
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

export const toWkbHex = g => Array.from(toWkb(g), b => b.toString(16).padStart(2, '0')).join('').toUpperCase()

// ---- parsing (CSV geometry columns) -------------------------------------------

const TYPES = Object.fromEntries(Object.entries(CODES).map(([k, v]) => [v, k]))
const UPPER = Object.fromEntries(Object.keys(CODES).map(k => [k.toUpperCase(), k]))

/**
 * WKT or EWKT ("SRID=32719;POINT(…)") → { geometry, srid }. Z is kept, M is dropped.
 * Returns null when the text is not WKT.
 */
export function parseWkt(text) {
  if (typeof text !== 'string') return null
  let s = text.trim()
  let srid = null
  const m = /^SRID=(\d+);/i.exec(s)
  if (m) { srid = Number(m[1]); s = s.slice(m[0].length) }
  let i = 0
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++ }
  const word = () => { ws(); const st = i; while (i < s.length && /[A-Za-z]/.test(s[i])) i++; return s.slice(st, i).toUpperCase() }
  const expect = c => { ws(); if (s[i] !== c) throw new Error(`expected ${c}`); i++ }
  const peek = () => { ws(); return s[i] }
  const position = () => {
    const nums = []
    for (;;) {
      ws()
      const st = i
      while (i < s.length && /[-+0-9.eE]/.test(s[i])) i++
      if (st === i) break
      nums.push(Number(s.slice(st, i)))
    }
    if (nums.length < 2 || nums.some(Number.isNaN)) throw new Error('bad position')
    return nums
  }
  const list = item => { expect('('); const out = [item()]; while (peek() === ',') { i++; out.push(item()) } expect(')'); return out }
  const geometry = () => {
    const type = UPPER[word()]
    if (!type) throw new Error('unknown type')
    const empty = () => (type === 'GeometryCollection' ? { type, geometries: [] } : { type, coordinates: [] })
    const dims = word() // '', 'Z', 'M', 'ZM' or 'EMPTY'
    if (dims === 'EMPTY') return empty()
    if (dims && word() === 'EMPTY') return empty()
    const keep = p => (dims === 'M' ? p.slice(0, 2) : p.slice(0, 3))
    const pt = () => keep(position())
    const line = () => list(pt)
    const poly = () => list(line)
    const mpoint = () => list(() => (peek() === '(' ? (expect('('), (p => (expect(')'), p))(pt())) : pt()))
    switch (type) {
      case 'Point': { expect('('); const p = pt(); expect(')'); return { type, coordinates: p } }
      case 'LineString': return { type, coordinates: line() }
      case 'Polygon': return { type, coordinates: poly() }
      case 'MultiPoint': return { type, coordinates: mpoint() }
      case 'MultiLineString': return { type, coordinates: list(line) }
      case 'MultiPolygon': return { type, coordinates: list(poly) }
      case 'GeometryCollection': return { type, geometries: list(geometry) }
    }
  }
  try {
    const g = geometry()
    ws()
    if (i !== s.length) return null
    return { geometry: g, srid }
  } catch {
    return null
  }
}

/** Hex WKB or EWKB (PostGIS) → { geometry, srid }, or null. */
export function parseWkbHex(text) {
  if (typeof text !== 'string' || text.length < 10 || text.length % 2 || !/^0[01][0-9a-fA-F]+$/.test(text)) return null
  const bytes = new Uint8Array(text.length / 2)
  for (let k = 0; k < bytes.length; k++) bytes[k] = parseInt(text.substr(k * 2, 2), 16)
  return parseWkb(bytes)
}

/**
 * WKB or EWKB bytes (ISO or extended Z/M flags) → { geometry, srid }, or null. M values are dropped.
 * @param {Uint8Array} bytes
 */
export function parseWkb(bytes) {
  if (!bytes || bytes.length < 5) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let o = 0
  let srid = null
  const read = () => {
    const le = dv.getUint8(o) === 1
    o += 1
    let t = dv.getUint32(o, le)
    o += 4
    let z = false, m = false
    if (t & 0x20000000) { srid = dv.getUint32(o, le); o += 4 }
    if (t & 0x80000000) z = true
    if (t & 0x40000000) m = true
    t &= 0x0fffffff
    if (t >= 3000) { z = m = true; t -= 3000 } else if (t >= 2000) { m = true; t -= 2000 } else if (t >= 1000) { z = true; t -= 1000 }
    const type = TYPES[t]
    if (!type) throw new Error('unknown WKB type')
    const dims = 2 + Number(z) + Number(m)
    const u32 = () => { const v = dv.getUint32(o, le); o += 4; return v }
    const pt = () => { const p = []; for (let d = 0; d < dims; d++) { p.push(dv.getFloat64(o, le)); o += 8 } return z ? p.slice(0, 3) : p.slice(0, 2) }
    const line = () => Array.from({ length: u32() }, pt)
    const many = () => Array.from({ length: u32() }, () => read())
    switch (type) {
      case 'Point': { const p = pt(); return { type, coordinates: p.some(Number.isNaN) ? [] : p } }
      case 'LineString': return { type, coordinates: line() }
      case 'Polygon': return { type, coordinates: Array.from({ length: u32() }, line) }
      case 'GeometryCollection': return { type, geometries: many() }
      default: return { type, coordinates: many().map(g => g.coordinates) }
    }
  }
  try {
    const geometry = read()
    return o === bytes.length ? { geometry, srid } : null
  } catch {
    return null
  }
}

// ---- pasted text (the map's paste bar) ---------------------------------------------

const NEXT_WKT = /(?<=\))\s*[,;]?\s*(?=(?:SRID=\d+;)?(?:POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)\b)/i

/**
 * Geometries pasted as text: one WKT / EWKT / hex (E)WKB, or several (one per line, one after the other,
 * or hex strings separated by spaces or commas). Hex may carry a "0x" or "\x" prefix.
 * Returns { shapes: [{ geometry, srid, text }], bad: [the start of each part that is neither] }.
 */
export function parseGeometryText(text) {
  const one = t => {
    const s = t.trim()
    return parseWkbHex(s.replace(/^(0x|\\x)/i, '').replace(/\s+/g, '')) ?? parseWkt(s)
  }
  const all = String(text ?? '')
  const whole = one(all)
  if (whole) return { shapes: [{ ...whole, text: all.trim() }], bad: [] }
  const shapes = [], bad = []
  const parts = all.split(/\r?\n/).flatMap(line => line.split(NEXT_WKT))
    .flatMap(p => (/^[\s,;]*((0x|\\x)?[0-9a-f]+[\s,;]+)+(0x|\\x)?[0-9a-f]+[\s,;]*$/i.test(p) ? p.split(/[\s,;]+/) : [p]))
  for (const part of parts) {
    if (!part.trim()) continue
    const g = one(part)
    if (g) shapes.push({ ...g, text: part.trim() })
    else bad.push(part.trim().slice(0, 24))
  }
  return { shapes, bad }
}
