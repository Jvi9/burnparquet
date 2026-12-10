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

/** @param {object} g GeoJSON geometry  @param {number} [digits] decimals to keep (default: all) */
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
