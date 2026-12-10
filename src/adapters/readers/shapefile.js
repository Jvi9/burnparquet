// ReaderPort for ESRI shapefiles, for a quick look on the map: a .shp with its .dbf (attributes), .prj
// (CRS, as WKT) and .cpg (text encoding) next to it, or a .zip holding them. Read whole, in memory.
//   geometry   Point, MultiPoint, PolyLine, Polygon (Z and M kept as 2D); rings are grouped into polygons
//              by orientation (clockwise = outer ring) and rewound to GeoJSON's order; MultiPatch is skipped
//   CRS        the .prj WKT (proj4 reads it); without a .prj, lon/lat is assumed when the extent fits,
//              otherwise the CRS is unknown and the map says so
//   zip        stored or deflated entries (DecompressionStream); no Zip64
/** @type {import('../../ports/index.js').Reader} */
export const shapefileReader = {
  id: 'shapefile',
  accepts: name => /\.(shp|zip)$/i.test(name),
  async open(file, { sibling = async () => null } = {}) {
    let parts
    if (/\.zip$/i.test(file.name)) {
      parts = await shapefileFromZip(new Uint8Array(await file.arrayBuffer()))
    } else {
      const [dbf, prj, cpg] = await Promise.all(['dbf', 'prj', 'cpg'].map(ext => sibling(ext)))
      parts = {
        name: file.name,
        shp: new Uint8Array(await file.arrayBuffer()),
        dbf: dbf ? new Uint8Array(await dbf.arrayBuffer()) : null,
        prj: prj ? await prj.text() : null,
        cpg: cpg ? await cpg.text() : null,
      }
    }
    return shapefileSource(parts)
  },
}

/** { shp, dbf?, prj?, cpg? } → a table Source with a geometry column. */
export function shapefileSource({ shp, dbf = null, prj = null, cpg = null, name = '' }) {
  const { geometries, shapeType, bbox } = readShp(shp)
  const table = dbf ? readDbf(dbf, cpg) : { fields: [], records: [] }
  const geomName = table.fields.some(f => f.name === 'geometry') ? 'geometry_shp' : 'geometry'
  const n = dbf ? Math.min(geometries.length, table.records.length) : geometries.length
  const rows = []
  for (let i = 0; i < n; i++) rows.push({ ...(table.records[i] ?? {}), [geomName]: geometries[i] })

  let crs
  if (prj?.trim()) crs = prj.trim()
  else if (bbox && bbox[0] >= -180.5 && bbox[2] <= 180.5 && bbox[1] >= -90.5 && bbox[3] <= 90.5) crs = undefined // lon/lat
  else crs = { unknown: 'No .prj file next to the .shp' }

  const columns = table.fields.map(f => ({
    name: f.name, type: f.kind, physical: `DBF ${f.type}(${f.length}${f.decimals ? `,${f.decimals}` : ''})`,
    nullable: true, isGeo: false, geoKind: null, crs: undefined, codecs: [],
  }))
  columns.push({ name: geomName, type: 'GEOMETRY', physical: `SHP ${SHAPE_NAMES[shapeType] ?? shapeType}`, nullable: true, isGeo: true, geoKind: 'GEOMETRY', crs, codecs: [] })
  const missing = ['dbf', 'prj'].filter(k => !{ dbf, prj }[k]?.length)
  return {
    kind: 'shapefile', numRows: rows.length, columns,
    meta: { shapeType: SHAPE_NAMES[shapeType] ?? String(shapeType), missing, encoding: table.encoding ?? null, name },
    readRows: async (s, e) => rows.slice(s, e),
  }
}

// ---- .shp ---------------------------------------------------------------------------

const SHAPE_NAMES = { 0: 'Null', 1: 'Point', 3: 'PolyLine', 5: 'Polygon', 8: 'MultiPoint', 11: 'PointZ', 13: 'PolyLineZ', 15: 'PolygonZ', 18: 'MultiPointZ', 21: 'PointM', 23: 'PolyLineM', 25: 'PolygonM', 28: 'MultiPointM', 31: 'MultiPatch' }

export function readShp(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 100 || dv.getInt32(0, false) !== 9994) throw new Error('This is not a shapefile (.shp header not found).')
  const shapeType = dv.getInt32(32, true)
  const bbox = [dv.getFloat64(36, true), dv.getFloat64(44, true), dv.getFloat64(52, true), dv.getFloat64(60, true)]
  const end = Math.min(bytes.byteLength, dv.getInt32(24, false) * 2)
  const geometries = []
  let o = 100
  while (o + 12 <= end) {
    const length = dv.getInt32(o + 4, false) * 2
    const at = o + 8
    o = at + length
    if (o > bytes.byteLength) break
    geometries.push(readShape(dv, at))
  }
  return { geometries, shapeType, bbox: Number.isFinite(bbox[0]) ? bbox : null }
}

function readShape(dv, at) {
  const type = dv.getInt32(at, true)
  const point = o => [dv.getFloat64(o, true), dv.getFloat64(o + 8, true)]
  const base = type % 10 // 1 point, 3 polyline, 5 polygon, 8 multipoint (Z = +10, M = +20)
  if (type === 0 || type === 31) return null
  if (base === 1) return { type: 'Point', coordinates: point(at + 4) }
  if (base === 8) {
    const n = dv.getInt32(at + 36, true)
    const pts = Array.from({ length: n }, (_, i) => point(at + 40 + 16 * i))
    return n === 1 ? { type: 'Point', coordinates: pts[0] } : { type: 'MultiPoint', coordinates: pts }
  }
  if (base !== 3 && base !== 5) return null
  const numParts = dv.getInt32(at + 36, true)
  const numPoints = dv.getInt32(at + 40, true)
  const starts = Array.from({ length: numParts }, (_, i) => dv.getInt32(at + 44 + 4 * i, true))
  const p0 = at + 44 + 4 * numParts
  const parts = starts.map((s, i) => {
    const e = i + 1 < numParts ? starts[i + 1] : numPoints
    return Array.from({ length: e - s }, (_, k) => point(p0 + 16 * (s + k)))
  })
  if (!parts.length) return null
  if (base === 3) return parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts }
  return polygonFromRings(parts)
}

/** Twice the signed area: > 0 when the ring runs counter-clockwise. */
function ringArea(ring) {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1])
  return a
}

/** Shapefile rings: clockwise = outer, counter-clockwise = hole of the outer ring before it. */
export function polygonFromRings(rings) {
  const polys = []
  for (const r of rings) {
    if (r.length < 4) continue
    const ccw = ringArea(r) > 0
    if (!ccw || !polys.length) polys.push([ccw ? r : r.slice().reverse()]) // GeoJSON: outer rings counter-clockwise
    else polys.at(-1).push(r.slice().reverse()) // holes clockwise
  }
  if (!polys.length) return null
  return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }
}

// ---- .dbf ---------------------------------------------------------------------------

const KINDS = { C: 'string', N: 'number', F: 'number', L: 'boolean', D: 'date', I: 'number', B: 'number', O: 'number' }

function decoderFor(cpg, bytes) {
  const label = (cpg ?? '').trim().toLowerCase()
  const map = { '': null, utf8: 'utf-8', 'utf-8': 'utf-8', 1252: 'windows-1252', ansi_1252: 'windows-1252', 'iso-8859-1': 'iso-8859-1', 88591: 'iso-8859-1', 1251: 'windows-1251', 936: 'gbk', 932: 'shift_jis' }
  const name = label in map ? map[label] : label
  if (name) { try { return new TextDecoder(name) } catch { /* unknown label: guess below */ } }
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return new TextDecoder('utf-8') } catch { return new TextDecoder('windows-1252') }
}

export function readDbf(bytes, cpg = null) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = dv.getUint32(4, true)
  const headerLength = dv.getUint16(8, true)
  const recordLength = dv.getUint16(10, true)
  const ascii = new TextDecoder('latin1')
  const fields = []
  for (let o = 32; o + 32 <= headerLength && bytes[o] !== 0x0d; o += 32) {
    const raw = bytes.subarray(o, o + 11)
    const name = ascii.decode(raw.subarray(0, raw.indexOf(0) >= 0 ? raw.indexOf(0) : 11)).trim()
    const type = String.fromCharCode(bytes[o + 11])
    fields.push({ name, type, length: bytes[o + 16], decimals: bytes[o + 17], kind: KINDS[type] ?? 'string' })
  }
  const body = bytes.subarray(headerLength, Math.min(bytes.byteLength, headerLength + count * recordLength))
  const text = decoderFor(cpg, body)
  const records = []
  for (let r = 0; r < count; r++) {
    const start = headerLength + r * recordLength
    if (start + recordLength > bytes.byteLength) break
    if (bytes[start] === 0x2a) continue // '*': deleted record
    const rec = {}
    let o = start + 1
    for (const f of fields) {
      const cell = bytes.subarray(o, o + f.length)
      o += f.length
      rec[f.name] = fieldValue(f, cell, text, ascii)
    }
    records.push(rec)
  }
  return { fields, records, encoding: text.encoding }
}

function fieldValue(f, cell, text, ascii) {
  if (f.type === 'I') return new DataView(cell.buffer, cell.byteOffset, 4).getInt32(0, true)
  if (f.type === 'O' || (f.type === 'B' && f.length === 8)) return new DataView(cell.buffer, cell.byteOffset, 8).getFloat64(0, true)
  const s = (f.type === 'C' ? text : ascii).decode(cell).replace(/\0+$/, '').trim()
  if (f.type === 'C') return s
  if (!s || /^\*+$/.test(s)) return null
  if (f.type === 'N' || f.type === 'F' || f.type === 'B') { const v = Number(s); return Number.isFinite(v) ? v : null }
  if (f.type === 'L') return /^[TtYy]$/.test(s) ? true : /^[FfNn]$/.test(s) ? false : null
  if (f.type === 'D') {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null
  }
  return s
}

// ---- .zip ---------------------------------------------------------------------------

/** The first .shp in a zip, with its .dbf, .prj and .cpg. */
export async function shapefileFromZip(bytes) {
  const entries = listZip(bytes)
  const shp = entries.find(e => /\.shp$/i.test(e.name) && !e.name.startsWith('__MACOSX/'))
  if (!shp) throw new Error('This zip holds no .shp file.')
  const base = shp.name.slice(0, -4).toLowerCase()
  const side = ext => entries.find(e => e.name.toLowerCase() === `${base}.${ext}`)
  const read = async e => (e ? unzipEntry(bytes, e) : null)
  const [s, d, p, c] = await Promise.all([read(shp), read(side('dbf')), read(side('prj')), read(side('cpg'))])
  const utf8 = b => (b ? new TextDecoder().decode(b) : null)
  return { name: shp.name, shp: s, dbf: d, prj: utf8(p), cpg: utf8(c) }
}

export function listZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let o = bytes.byteLength - 22; o >= Math.max(0, bytes.byteLength - 22 - 65535); o--) {
    if (dv.getUint32(o, true) === 0x06054b50) { eocd = o; break }
  }
  if (eocd < 0) throw new Error('This is not a zip file.')
  const count = dv.getUint16(eocd + 10, true)
  let o = dv.getUint32(eocd + 16, true)
  if (o === 0xffffffff) throw new Error('Zip64 archives are not supported; unzip it and open the .shp.')
  const names = new TextDecoder()
  const entries = []
  for (let i = 0; i < count && dv.getUint32(o, true) === 0x02014b50; i++) {
    const method = dv.getUint16(o + 10, true)
    const size = dv.getUint32(o + 20, true)
    const nameLen = dv.getUint16(o + 28, true)
    const extraLen = dv.getUint16(o + 30, true)
    const commentLen = dv.getUint16(o + 32, true)
    const offset = dv.getUint32(o + 42, true)
    entries.push({ name: names.decode(bytes.subarray(o + 46, o + 46 + nameLen)), method, size, offset })
    o += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

async function unzipEntry(bytes, e) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (dv.getUint32(e.offset, true) !== 0x04034b50) throw new Error(`Damaged zip entry ${e.name}`)
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true)
  const data = bytes.subarray(start, start + e.size)
  if (e.method === 0) return data
  if (e.method !== 8) throw new Error(`${e.name} uses a zip compression this app cannot read (method ${e.method}).`)
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
