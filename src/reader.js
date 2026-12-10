// Reading Parquet and JSON files into plain row objects.
import { asyncBufferFromBlob, cachedAsyncBuffer, parquetMetadataAsync, parquetReadObjects, parquetSchema } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import { looksLikeTimeColumn, isDate } from './util.js'

export const PAGE_ROWS = 10_000

/** Opens a Parquet file lazily: only the footer is read here, rows are read on demand. */
export async function openParquet(file) {
  const buffer = cachedAsyncBuffer(asyncBufferFromBlob(file))
  const metadata = await parquetMetadataAsync(buffer)
  const tree = parquetSchema(metadata)
  const kv = Object.fromEntries((metadata.key_value_metadata ?? []).map(({ key, value }) => [key, value]))

  let geoMeta = null
  if (kv.geo) {
    try { geoMeta = JSON.parse(kv.geo) } catch { geoMeta = null }
  }

  const columns = tree.children.map(child => describeColumn(child, metadata))
  return {
    kind: 'parquet',
    buffer,
    metadata,
    kv,
    geoMeta,
    columns,
    numRows: Number(metadata.num_rows),
    readRows: (rowStart, rowEnd) => readParquetRows(buffer, metadata, rowStart, rowEnd),
  }
}

function describeColumn(node, metadata) {
  const el = node.element
  const lt = el.logical_type
  let type
  if (node.children.length) type = lt?.type ?? el.converted_type ?? 'GROUP'
  else type = lt?.type ?? el.converted_type ?? el.type
  const isGeo = lt?.type === 'GEOMETRY' || lt?.type === 'GEOGRAPHY'

  // Compression of the column across row groups (first leaf that matches the name).
  const codecs = new Set()
  for (const rg of metadata.row_groups) {
    for (const c of rg.columns) {
      if (c.meta_data?.path_in_schema?.[0] === el.name) codecs.add(c.meta_data.codec)
    }
  }
  return {
    name: el.name,
    type,
    physical: el.type ?? 'GROUP',
    nullable: el.repetition_type !== 'REQUIRED',
    isGeo,
    geoKind: isGeo ? lt.type : null,
    crs: isGeo ? lt.crs : undefined,
    codecs: [...codecs],
  }
}

async function readParquetRows(buffer, metadata, rowStart, rowEnd) {
  const rows = await parquetReadObjects({ file: buffer, metadata, compressors, rowStart, rowEnd })
  return rows.map(cleanRow)
}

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

/**
 * Long format is "key columns | variable | value". Returns the key columns
 * (everything except variable and value) or null when the rows are not long format.
 */
export function detectLongFormat(columnNames) {
  if (!columnNames.includes('variable') || !columnNames.includes('value')) return null
  const keys = columnNames.filter(c => c !== 'variable' && c !== 'value')
  return keys.length ? keys : null
}

const keyPart = v => (isDate(v) ? v.toISOString() : v)

/** Pivots long rows to wide rows: one row per unique combination of key columns. */
export function pivotLongToWide(rows, keyColumns, varCol = 'variable', valCol = 'value') {
  const byKey = new Map()
  const variables = new Set()
  for (const row of rows) {
    const key = JSON.stringify(keyColumns.map(k => keyPart(row[k])))
    let out = byKey.get(key)
    if (!out) {
      out = {}
      for (const k of keyColumns) out[k] = row[k]
      byKey.set(key, out)
    }
    const name = String(row[varCol])
    variables.add(name)
    out[name] = row[valCol]
  }
  const wide = [...byKey.values()]
  // Every row gets every variable, so tables and charts line up.
  for (const r of wide) for (const v of variables) if (!(v in r)) r[v] = null

  const timeCol = keyColumns.find(k => looksLikeTimeColumn(k) || isDate(wide[0]?.[k]))
  if (timeCol) wide.sort((a, b) => toTime(a[timeCol]) - toTime(b[timeCol]))
  return { rows: wide, variables: [...variables], timeCol }
}

function toTime(v) {
  if (isDate(v)) return v.getTime()
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? 0 : t
}

/**
 * Interprets JSON text: a GeoJSON FeatureCollection or an array of objects becomes rows,
 * anything else is only shown in the record viewer.
 */
export function parseJsonData(text) {
  const data = JSON.parse(text)
  if (data?.type === 'FeatureCollection' && Array.isArray(data.features)) {
    const rows = data.features.map(f => ({ ...(f.properties ?? {}), geometry: f.geometry ?? null }))
    return { kind: 'geojson', data, rows }
  }
  if (data?.type === 'Feature' && data.geometry) {
    return { kind: 'geojson', data, rows: [{ ...(data.properties ?? {}), geometry: data.geometry }] }
  }
  if (Array.isArray(data) && data.length && data.every(r => r && typeof r === 'object' && !Array.isArray(r))) {
    return { kind: 'json-rows', data, rows: data }
  }
  return { kind: 'json', data, rows: null }
}

/** Column descriptions for rows that do not come from Parquet (JSON). */
export function inferColumns(rows) {
  const names = []
  const seen = new Set()
  for (const r of rows.slice(0, 1000)) {
    for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); names.push(k) }
  }
  return names.map(name => {
    const sample = rows.find(r => r[name] !== null && r[name] !== undefined)?.[name]
    const isGeo = name === 'geometry' && sample && typeof sample === 'object' && 'type' in sample
    let type = typeof sample
    if (isGeo) type = 'GEOMETRY'
    else if (sample === undefined) type = 'null'
    else if (Array.isArray(sample)) type = 'array'
    return { name, type, physical: 'JSON', nullable: true, isGeo, geoKind: isGeo ? 'GEOMETRY' : null, crs: undefined, codecs: [] }
  })
}
