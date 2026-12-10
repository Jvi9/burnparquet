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
    /** @type {string} */
    let type = typeof sample
    if (isGeo) type = 'GEOMETRY'
    else if (sample === undefined) type = 'null'
    else if (isDate(sample)) type = 'date'
    else if (Array.isArray(sample)) type = 'array'
    return { name, type, physical: 'JSON', nullable: true, isGeo, geoKind: isGeo ? 'GEOMETRY' : null, crs: undefined, codecs: [] }
  })
}

// ---- column roles ---------------------------------------------------------------
// Coordinates and row ids are numbers but not measurements: averaging latitudes or charting a row id
// means nothing, and every row has its own value, so they never name items either.

/** Words that make a column a coordinate wherever they appear in its name (gps_lat, latitude_wgs84, decimalLongitude). */
const COORD_WORDS = new Set(['lat', 'lats', 'latitude', 'latitud', 'latitudes', 'lon', 'lng', 'lons', 'longitude', 'longitud', 'longitudes', 'easting', 'northing', 'eastings', 'northings'])
/** Names that are coordinates only as a whole (x, utm_x, coord_y…): "long" or "x" alone in a longer name mean other things. */
const COORD_NAMES = /^(long|x|y|z|xcoord|ycoord|coordx|coordy|xcoordinate|ycoordinate|utmx|utmy|utme|utmn|utmeast|utmnorth|posx|posy|pointx|pointy|este|norte|coordenadax|coordenaday)$/
const ID_WORDS = new Set(['id', 'fid', 'gid', 'oid', 'objectid', 'uid', 'uuid', 'guid', 'pk', 'index', 'idx', 'rowid', 'row', 'unnamed'])

const words = name => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/** True when the name says latitude/longitude/easting/northing or x/y, in any of the usual spellings. */
export function isCoordinateName(name) {
  const w = words(name ?? '')
  if (!w.length) return false
  if (w.some(t => COORD_WORDS.has(t))) return true
  return COORD_NAMES.test(w.join(''))
}

/**
 * Roles of the numeric columns: coordinates (by name), row ids (an id-like name and a different value on
 * every row) and measures (the rest: what charts, item means and "colour by" use).
 * @returns {{ numeric: string[], measures: string[], coordinates: string[], rowIds: string[] }}
 */
export function columnRoles(rows, columns) {
  const numeric = columns
    .filter(c => !c.isGeo && rows.some(r => typeof r[c.name] === 'number' && Number.isFinite(r[c.name])))
    .map(c => c.name)
  const coordinates = numeric.filter(isCoordinateName)
  const rowIds = numeric.filter(n => !coordinates.includes(n) && isRowId(rows, n))
  const measures = numeric.filter(n => !coordinates.includes(n) && !rowIds.includes(n))
  return { numeric, measures, coordinates, rowIds }
}

function isRowId(rows, name) {
  if (!words(name).some(t => ID_WORDS.has(t))) return false
  const seen = new Set()
  for (const r of rows) {
    const v = r[name]
    if (v === null || v === undefined) continue
    if (seen.has(v)) return false
    seen.add(v)
  }
  return seen.size >= 2
}

/** Measure columns: numeric, and neither coordinates nor row ids. */
export function numericColumnNames(rows, columns) {
  return columnRoles(rows, columns).measures
}

/** The column to use as time: Date values first, then time-like names whose text parses as a date. */
export function findTimeColumn(rows, columns) {
  return columns.find(c => rows.some(r => isDate(r[c.name])))?.name
    ?? columns.find(c => looksLikeTimeColumn(c.name) && rows.some(r => typeof r[c.name] === 'string' && !Number.isNaN(Date.parse(r[c.name]))))?.name
    ?? null
}
