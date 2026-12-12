// "Export what you see": the rows of the current view, in view order, with a plain type per column so a
// writer (adapters/writers/) can encode them. Pure; the writers only turn this table into bytes.

/**
 * @typedef {'integer'|'number'|'string'|'boolean'|'date'|'json'|'geometry'} ExportKind
 * @typedef {{ name: string, kind: ExportKind }} ExportColumn
 * @typedef {object} ExportTable
 * @property {string} name            file name without extension, for the download
 * @property {ExportColumn[]} columns
 * @property {object[]} rows          the visible rows, in view order
 * @property {string|null} geoColumn  the geometry column (values are GeoJSON in the file's CRS)
 * @property {object[]|null} lonlat   per exported row, its geometry in WGS84 lon/lat (null when unknown);
 *                                    null when the file has no geometry or its CRS could not be resolved
 * @property {string} crsLabel        the file's CRS, for messages
 * @property {boolean} filtered       true when the view is a subset of the loaded rows
 */

/**
 * @param {any} state the store's state (status 'ready')
 * @returns {ExportTable}
 */
export function exportTable(state) {
  const rows = new Array(state.view.length)
  for (let i = 0; i < state.view.length; i++) rows[i] = state.rows[state.view[i]]
  const geoColumn = state.geo?.column ?? null
  let lonlat = null
  if (geoColumn && state.geo.projection && !state.geo.local) { // a local frame is not lon/lat
    const byRid = new Map()
    for (const f of state.geo.allFeatures ?? state.geo.features) byRid.set(f.properties.rid, f.geometry)
    lonlat = new Array(rows.length)
    for (let i = 0; i < rows.length; i++) lonlat[i] = byRid.get(state.view[i]) ?? null
  }
  const columns = state.columns.map(c => ({ name: c.name, kind: c.isGeo ? 'geometry' : kindOf(rows, c.name) }))
  const name = String(state.entry?.path ?? 'export').split('/').pop().replace(/\.[^.]+$/, '') || 'export'
  return { name, columns, rows, geoColumn, lonlat, crsLabel: state.geo?.crs?.label ?? '', filtered: state.view.length < state.rows.length }
}

/**
 * One kind for every value of a column. Mixed numbers and text become text; objects and arrays are JSON.
 * @returns {ExportKind}
 */
export function kindOf(rows, name) {
  return kindOfValues(rows, r => r[name])
}

/**
 * The same, over any list: kindOfValues(values) or kindOfValues(rows, r => r.x).
 * @param {any[]} list  @param {(x: any) => any} [get]
 * @returns {ExportKind}
 */
export function kindOfValues(list, get = x => x) {
  let kind = null
  for (const item of list) {
    const v = get(item)
    if (v === null || v === undefined) continue
    let k
    if (typeof v === 'number') k = Number.isSafeInteger(v) ? 'integer' : 'number'
    else if (typeof v === 'boolean') k = 'boolean'
    else if (typeof v === 'string') k = 'string'
    else if (v instanceof Date) k = Number.isNaN(v.getTime()) ? 'string' : 'date'
    else k = 'json'
    if (kind === null || kind === k) kind = k
    else if ((kind === 'integer' && k === 'number') || (kind === 'number' && k === 'integer')) kind = 'number'
    else if (kind === 'json' || k === 'json') return 'json'
    else kind = 'string'
  }
  return kind ?? 'string'
}

/** A value as plain text (CSV cells, GeoJSON properties of kind string). */
export function plainValue(v, kind) {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString()
  if (kind === 'json' && typeof v === 'object') return JSON.stringify(v)
  return v
}
