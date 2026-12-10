// ReaderPort for CSV and TSV. The file is read as a stream and split into fields chunk by chunk (the
// whole text is never held as one string), then typed into columns (core/columns.js) batch by batch,
// dropping each line's strings as it goes. CSV has no index, so every line is read once on open.
//   delimiter  sniffed from the first lines: , ; tab |
//   types      per column from its first 2,000 non-empty values, wherever they are in the file (n/a, NA,
//              NaN, null, none and - count as empty): numbers (also "3,5" when the delimiter is ;),
//              true/false, ISO dates and timestamps; anything else stays text
//   geometry   a WKT / EWKT / hex (E)WKB column (geometry, geom, wkt, the_geom, …) becomes GeoJSON;
//              without one, a lon/lat pair of columns becomes points. EWKT/EWKB SRID sets the CRS,
//              otherwise lon/lat (OGC:CRS84) is assumed
import { parseWkt, parseWkbHex } from '../../core/wkt.js'
import { createTable } from '../../core/columns.js'

/** @type {import('../../ports/index.js').Reader} */
export const csvReader = {
  id: 'csv',
  accepts: name => /\.(csv|tsv)$/i.test(name),
  async open(file) {
    if (typeof file.stream !== 'function' || typeof TextDecoderStream !== 'function') return csvSource(await file.text(), file.name)
    return csvSourceFromStream(file.stream().pipeThrough(new TextDecoderStream()), file.name)
  },
}

/** Lines enough to pick the delimiter: the first chunk is held back until it has these. */
const SNIFF_CHARS = 64 * 1024

/**
 * Builds a table Source from a stream of text, parsing as the chunks arrive.
 * @param {ReadableStream<string>} stream
 */
export async function csvSourceFromStream(stream, name = 'data.csv') {
  const reader = stream.getReader()
  let head = ''
  let parser = null
  const table = []
  for (;;) {
    const { done, value } = await reader.read()
    if (!parser) {
      if (!done) head += value
      if (!done && head.length < SNIFF_CHARS && (head.match(/\n/g)?.length ?? 0) < 6) continue
      parser = createCsvParser(/\.tsv$/i.test(name) ? '\t' : sniffDelimiter(head))
      for (const r of parser.push(head)) table.push(r)
      head = null
    } else if (!done) {
      for (const r of parser.push(value)) table.push(r)
    }
    if (done) break
  }
  for (const r of parser.end()) table.push(r)
  return csvTable(table, parser.delimiter, () => '')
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
  const p = createCsvParser(d)
  const rows = p.push(text)
  for (const r of p.end()) rows.push(r)
  return rows
}

/**
 * The same parser, fed in chunks: a chunk may end anywhere (inside quotes, between \r and \n, between
 * the two quotes of an escaped ""). push() returns the rows completed so far; end() the last one.
 */
export function createCsvParser(d = ',') {
  let row = [], field = '', quoted = false, afterQuote = false, skipLF = false, first = true
  const endRow = out => {
    row.push(field); field = ''
    if (row.length > 1 || row[0] !== '') out.push(row)
    row = []
  }
  return {
    delimiter: d,
    push(text) {
      const out = []
      let i = 0
      const n = text.length
      if (first && n) { first = false; if (text.charCodeAt(0) === 0xfeff) i = 1 } // BOM
      let start = i // plain characters are copied in runs, not one by one
      const flush = () => { if (i > start) field += text.slice(start, i) }
      while (i < n) {
        const c = text[i]
        if (skipLF) { skipLF = false; if (c === '\n') { i++; start = i; continue } }
        if (quoted) {
          if (c === '"') { flush(); quoted = false; afterQuote = true; i++; start = i }
          else i++
          continue
        }
        if (c === '"') {
          flush()
          if (afterQuote) { field += '"'; quoted = true } // "" inside quotes
          else if (field === '') quoted = true
          else field += '"'
          afterQuote = false; i++; start = i; continue
        }
        afterQuote = false
        if (c === d) { flush(); row.push(field); field = ''; i++; start = i; continue }
        if (c === '\n' || c === '\r') {
          flush(); endRow(out)
          skipLF = c === '\r'
          i++; start = i; continue
        }
        i++
      }
      flush()
      return out
    },
    end() {
      const out = []
      if (field !== '' || row.length) endRow(out)
      return out
    },
  }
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
  return csvTable(parseCsv(text, d), d, () => text)
}

/** Types the columns, finds the geometry, and serves the rows in pages. `table` is consumed. */
function csvTable(table, d, textOf) {
  if (!table.length) return { kind: 'document', documentKind: 'text', data: textOf() }
  // Header: names made unique and non-empty.
  const seen = new Map()
  const names = table[0].map((h, i) => {
    let base = h.trim() || `column_${i + 1}`
    const k = seen.get(base) ?? 0
    seen.set(base, k + 1)
    return k ? `${base}_${k + 1}` : base
  })
  table.shift() // the header; the rest is the body, freed line by line as it is typed
  const body = table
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
  const numRows = body.length
  const typeRow = r => {
    const line = body[r]
    body[r] = null // the strings are not needed once the row is typed
    const row = {}
    for (let c = 0; c < names.length; c++) {
      const cell = (line[c] ?? '').trim()
      const v = types[c] !== 'string' && isMissing(cell) ? '' : cell
      row[names[c]] = c === geomIdx ? (parseGeometry(v)?.geometry ?? null) : convert[c](v)
    }
    return row
  }
  // Typed columns instead of string arrays; points from lon/lat are made only for the pages read.
  const store = createTable()
  const BATCH = 5000
  for (let s = 0; s < numRows; s += BATCH) {
    const batch = []
    for (let r = s; r < Math.min(numRows, s + BATCH); r++) batch.push(typeRow(r))
    store.append(batch)
  }
  body.length = 0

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
    kind: 'csv', numRows, columns,
    meta: { delimiter: delimiterName, geometryFrom: pointName ? [names[lonIdx], names[latIdx]] : geomIdx >= 0 ? names[geomIdx] : null },
    readRows: async (s, e) => store.rows.slice(s, Math.min(e, numRows)).map(r => {
      /** @type {Record<string, any>} */
      const row = {}
      for (const n of names) row[n] = r[n]
      if (pointName) {
        const x = row[names[lonIdx]], y = row[names[latIdx]]
        row[pointName] = typeof x === 'number' && typeof y === 'number' ? { type: 'Point', coordinates: [x, y] } : null
      }
      return row
    }),
  }
}
