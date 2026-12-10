// ReaderPort for CSV and TSV. The whole file is parsed in memory (CSV has no index to read lazily),
// then served in pages like Parquet.
//   delimiter  sniffed from the first lines: , ; tab |
//   types      per column from its first 2,000 non-empty values, wherever they are in the file (n/a, NA,
//              NaN, null, none and - count as empty): numbers (also "3,5" when the delimiter is ;),
//              true/false, ISO dates and timestamps; anything else stays text
//   geometry   a WKT / EWKT / hex (E)WKB column (geometry, geom, wkt, the_geom, …) becomes GeoJSON;
//              without one, a lon/lat pair of columns becomes points. EWKT/EWKB SRID sets the CRS,
//              otherwise lon/lat (OGC:CRS84) is assumed
import { parseWkt, parseWkbHex } from '../../core/wkt.js'

/** @type {import('../../ports/index.js').Reader} */
export const csvReader = {
  id: 'csv',
  accepts: name => /\.(csv|tsv)$/i.test(name),
  async open(file) {
    return csvSource(await file.text(), file.name)
  },
}

const DELIMITERS = [',', ';', '\t', '|']
const GEOM_NAME = /^(geometry|geom|the_geom|wkt|wkb|wkb_geometry|shape|geometria)$/i
const LON = /^(lon|lng|long|longitude|longitud|x|x_coord|easting)$/i
const LAT = /^(lat|latitude|latitud|y|y_coord|northing)$/i
const DATE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2}|UTC)?)?$/i
const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
const COMMA_NUMBER = /^[-+]?\d+,\d+$/
const TYPE_SAMPLE = 2000
/** Usual "no value" markers: read as empty (null), so they never turn a numeric column into text. */
const MISSING = new Set(['na', 'n/a', 'nan', 'null', 'none', '-', '#n/a', 'nd', 's/d'])
const isMissing = v => v === '' || MISSING.has(v.toLowerCase())

/** Picks the delimiter that splits the first lines into the same, largest number of fields. */
export function sniffDelimiter(text) {
  const lines = text.split(/\r?\n/, 6).filter(Boolean)
  let best = ',', bestScore = 0
  for (const d of DELIMITERS) {
    const counts = lines.map(l => splitLine(l, d).length)
    const consistent = counts.every(c => c === counts[0])
    const score = counts[0] > 1 ? counts[0] * (consistent ? 2 : 1) : 0
    if (score > bestScore) { best = d; bestScore = score }
  }
  return best
}

function splitLine(line, d) {
  return parseCsv(line, d)[0] ?? []
}

/** RFC 4180: quoted fields, "" escapes, newlines inside quotes, \r\n or \n. Returns string[][]. */
export function parseCsv(text, d = ',') {
  const rows = []
  let row = [], field = '', i = 0, quoted = false
  const n = text.length
  if (text.charCodeAt(0) === 0xfeff) i = 1 // BOM
  while (i < n) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue }
        quoted = false; i++; continue
      }
      field += c; i++; continue
    }
    if (c === '"' && field === '') { quoted = true; i++; continue }
    if (c === d) { row.push(field); field = ''; i++; continue }
    if (c === '\n' || c === '\r') {
      row.push(field); field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1
      continue
    }
    field += c; i++
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

function inferType(values, d) {
  let numbers = 0, commaNumbers = 0, bools = 0, dates = 0, ints = 0, seen = 0
  for (const v of values) {
    if (v === '') continue
    seen++
    if (NUMBER.test(v)) { numbers++; if (/^[-+]?\d+$/.test(v)) ints++ }
    else if (d === ';' && COMMA_NUMBER.test(v)) commaNumbers++
    else if (/^(true|false)$/i.test(v)) bools++
    else if (DATE.test(v)) dates++
    if (seen >= TYPE_SAMPLE) break
  }
  if (!seen) return 'null'
  // Leading zeros ("00123") are codes, not numbers.
  if (numbers === seen && ints === seen && values.some(v => /^0\d/.test(v))) return 'string'
  // Numeric when every value is a number, or 98 % of a decent sample (a typo should not make it text).
  const num = numbers + commaNumbers
  if (num === seen || (seen >= 50 && num >= seen * 0.98)) return ints === num ? 'INT64' : 'DOUBLE'
  if (bools === seen) return 'BOOLEAN'
  if (dates === seen) return 'TIMESTAMP'
  return 'string'
}

function converter(type) {
  switch (type) {
    case 'INT64': case 'DOUBLE': return v => {
      if (v === '') return null
      const n = Number(v.replace(',', '.'))
      return Number.isNaN(n) ? v : n // anything else that is not a number stays visible as text
    }
    case 'BOOLEAN': return v => (v === '' ? null : /^true$/i.test(v))
    case 'TIMESTAMP': return v => {
      if (v === '') return null
      const iso = v.replace(' ', 'T').replace(/\s*UTC$/i, 'Z')
      const t = new Date(/T.*(Z|[+-]\d{2}:?\d{2})$/i.test(iso) || !iso.includes('T') ? iso : `${iso}Z`)
      return Number.isNaN(t.getTime()) ? v : t
    }
    case 'null': return () => null
    default: return v => (v === '' ? null : v)
  }
}

function parseGeometry(v) {
  if (!v) return null
  return parseWkt(v) ?? parseWkbHex(v.trim())
}

/** Builds a table Source from CSV text. */
export function csvSource(text, name = 'data.csv') {
  const d = /\.tsv$/i.test(name) ? '\t' : sniffDelimiter(text)
  const table = parseCsv(text, d)
  if (!table.length) return { kind: 'document', documentKind: 'text', data: text }
  // Header: names made unique and non-empty.
  const seen = new Map()
  const names = table[0].map((h, i) => {
    let base = h.trim() || `column_${i + 1}`
    const k = seen.get(base) ?? 0
    seen.set(base, k + 1)
    return k ? `${base}_${k + 1}` : base
  })
  const body = table.slice(1)
  // Up to TYPE_SAMPLE non-empty values per column, from anywhere in the file: a column that is empty in
  // its first rows and filled further down must not be typed "null" (that would drop its values).
  const raw = names.map((_, c) => {
    const out = []
    for (let r = 0; r < body.length && out.length < TYPE_SAMPLE; r++) {
      const v = (body[r][c] ?? '').trim()
      if (!isMissing(v)) out.push(v)
    }
    return out
  })

  // Geometry: a named column whose values parse as WKT/WKB.
  let geomIdx = -1, srid = null
  names.forEach((n, c) => {
    if (geomIdx >= 0 || !GEOM_NAME.test(n)) return
    const sample = raw[c].filter(Boolean).slice(0, 50)
    const parsed = sample.map(parseGeometry)
    if (sample.length && parsed.every(Boolean)) { geomIdx = c; srid = parsed.find(p => p.srid)?.srid ?? null }
  })
  const types = names.map((_, c) => (c === geomIdx ? 'GEOMETRY' : inferType(raw[c], d)))

  // Without a geometry column, a lon/lat pair (values in range) becomes points.
  let lonIdx = -1, latIdx = -1
  if (geomIdx < 0) {
    const numeric = c => types[c] === 'DOUBLE' || types[c] === 'INT64'
    const inRange = (c, lim) => raw[c].every(v => v === '' || Math.abs(Number(v.replace(',', '.'))) <= lim)
    lonIdx = names.findIndex((n, c) => LON.test(n) && numeric(c) && inRange(c, 180))
    latIdx = names.findIndex((n, c) => LAT.test(n) && numeric(c) && inRange(c, 90))
    if (lonIdx < 0 || latIdx < 0) lonIdx = latIdx = -1
  }
  const pointName = lonIdx >= 0 ? (names.includes('geometry') ? 'point_geometry' : 'geometry') : null

  const convert = types.map(converter)
  const rows = new Array(body.length)
  for (let r = 0; r < body.length; r++) {
    const line = body[r]
    const row = {}
    for (let c = 0; c < names.length; c++) {
      const cell = (line[c] ?? '').trim()
      const v = types[c] !== 'string' && isMissing(cell) ? '' : cell
      row[names[c]] = c === geomIdx ? (parseGeometry(v)?.geometry ?? null) : convert[c](v)
    }
    if (pointName) {
      const x = row[names[lonIdx]], y = row[names[latIdx]]
      row[pointName] = typeof x === 'number' && typeof y === 'number' ? { type: 'Point', coordinates: [x, y] } : null
    }
    rows[r] = row
  }

  const delimiterName = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' }[d]
  const columns = names.map((n, c) => ({
    name: n, type: types[c], physical: `CSV (${delimiterName})`, nullable: true,
    isGeo: c === geomIdx, geoKind: c === geomIdx ? 'GEOMETRY' : null,
    crs: c === geomIdx && srid ? `EPSG:${srid}` : undefined, codecs: [],
  }))
  if (pointName) {
    columns.push({ name: pointName, type: 'GEOMETRY', physical: `from ${names[lonIdx]}, ${names[latIdx]}`, nullable: true, isGeo: true, geoKind: 'GEOMETRY', crs: undefined, codecs: [] })
  }
  return {
    kind: 'csv', numRows: rows.length, columns,
    meta: { delimiter: delimiterName, geometryFrom: pointName ? [names[lonIdx], names[latIdx]] : geomIdx >= 0 ? names[geomIdx] : null },
    readRows: async (s, e) => rows.slice(s, e),
  }
}
