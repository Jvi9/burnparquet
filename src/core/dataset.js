// What a dataset is: rows of plain values plus column descriptions and roles.
import { isDate, looksLikeTimeColumn } from './format.js'

/**
 * @typedef {object} Column
 * @property {string} name
 * @property {string} type        logical or inferred type, for display
 * @property {string} physical    storage type (Parquet physical type, 'JSON', '(pivoted)')
 * @property {boolean} nullable
 * @property {boolean} isGeo      holds GeoJSON geometries
 * @property {string|null} geoKind GEOMETRY | GEOGRAPHY
 * @property {*} crs              CRS as found on the column (native Parquet geometry)
 * @property {string[]} codecs    compression codecs
 */

/** Makes values friendly for tables, charts and JSON: BigInt to Number, bytes to a short label. */
export function cleanValue(v) {
  if (typeof v === 'bigint') {
    return v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(v) : v.toString()
  }
  if (v instanceof Uint8Array) return `<binary ${v.length} bytes>`
  if (Array.isArray(v)) return v.map(cleanValue)
  if (v && typeof v === 'object' && !isDate(v)) {
    const out = {}
    for (const k in v) out[k] = cleanValue(v[k])
    return out
  }
  return v
}

export function cleanRow(row) {
  const out = {}
  for (const k in row) out[k] = cleanValue(row[k])
  return out
}

/** Column descriptions for rows that carry no schema (JSON, pivoted tables). */
export function inferColumns(rows) {
  const names = []
  const seen = new Set()
  for (const r of rows.slice(0, 1000)) {
    for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); names.push(k) }
  }
  return names.map(name => {
    const sample = rows.find(r => r[name] !== null && r[name] !== undefined)?.[name]
    const isGeo = name === 'geometry' && !!sample && typeof sample === 'object' && 'type' in sample
    let type = typeof sample
    if (isGeo) type = 'GEOMETRY'
    else if (sample === undefined) type = 'null'
    else if (isDate(sample)) type = 'date'
    else if (Array.isArray(sample)) type = 'array'
    return { name, type, physical: 'JSON', nullable: true, isGeo, geoKind: isGeo ? 'GEOMETRY' : null, crs: undefined, codecs: [] }
  })
}

/** Columns with at least one finite number (geometry excluded). */
export function numericColumnNames(rows, columns) {
  return columns
    .filter(c => !c.isGeo && rows.some(r => typeof r[c.name] === 'number' && Number.isFinite(r[c.name])))
    .map(c => c.name)
}

/** The column to use as time: Date values first, then time-like names whose text parses as a date. */
export function findTimeColumn(rows, columns) {
  return columns.find(c => rows.some(r => isDate(r[c.name])))?.name
    ?? columns.find(c => looksLikeTimeColumn(c.name) && rows.some(r => typeof r[c.name] === 'string' && !Number.isNaN(Date.parse(r[c.name]))))?.name
    ?? null
}
