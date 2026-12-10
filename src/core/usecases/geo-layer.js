// The map layer derived from the rows: reprojected features, per-row bboxes, and (for files with items)
// one feature per item at its latest row. Pure, given a projection from the ProjectionPort.
import { resolveCrs } from '../crs.js'
import { buildFeatures, geometryBbox, isLonLatBbox, localFrame, slimGeometry, unionBbox } from '../geo.js'

/**
 * Items over time show one feature per item, at its latest row. Groups without time (only by hand,
 * through "Items by") keep every row on the map, coloured by group: there is no "latest" to pick.
 */
export function regroupGeo(geo, rows, shape) {
  if (!geo?.allFeatures) return geo
  const grouped = shape && shape.kind !== 'records' && shape.kind !== 'single-series' && shape.items.length > 1
  if (!grouped) return { ...geo, features: geo.allFeatures, itemNote: null }
  if (!shape.timeCol) {
    const n = shape.items.length.toLocaleString('en-US')
    return { ...geo, features: geo.allFeatures, itemNote: `${n} groups by ${shape.itemCol} · every row shown, coloured by group` }
  }
  const latest = new Set(shape.items.map(it => it.lastRid))
  const features = geo.allFeatures.filter(f => latest.has(f.properties.rid))
  const total = shape.fileItems?.length ?? shape.items.length
  let when = ''
  let last = null
  for (const it of shape.items) if (it.last !== null && (last === null || it.last > last)) last = it.last
  if (last !== null) when = ` (latest: ${last instanceof Date ? last.toISOString().slice(0, 10) : last})`
  const loaded = total > shape.items.length ? ` · ${shape.items.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} items in the loaded rows` : ''
  const itemNote = `${shape.items.length.toLocaleString('en-US')} items by ${shape.itemCol} · each shown at its latest position${when}${loaded}`
  return { ...geo, features, itemNote }
}

/**
 * @param {import('../../ports/index.js').Projection} projection
 * @param {import('../../ports/index.js').Source} source
 * @param {object[]} rows
 * @param {import('../dataset.js').Column[]} geoCols  geometry columns
 * @param {any} previous  the layer before more rows were loaded (its projection and CRS choice are kept),
 *                        or { projection, override } for a CRS just picked by hand
 * @param {any} shape
 * @param {import('../crs.js').CrsInfo|null} [override]  a CRS set by hand (usecases/crs.js); wins over the file's
 */
export async function describeGeo(projection, source, rows, geoCols, previous, shape, override = previous?.override ?? null) {
  if (!geoCols.length) return null
  const primary = source.meta?.geoMeta?.primary_column
  const column = geoCols.find(c => c.name === primary) ?? geoCols[0]
  const fileCrs = resolveCrs(column, { geoMeta: source.meta?.geoMeta, kv: source.meta?.kv })
  const crs = override ?? fileCrs
  let proj = previous?.projection ?? await projection.make(crs)
  /** @type {any} */
  const geo = { column: column.name, crs, fileCrs, override, projection: proj, features: [], bboxes: [], extent: null, note: null, local: false }
  const why = crs.unknown
    ? `The file does not say which coordinate system it uses (${crs.label}).`
    : `Could not resolve ${crs.label} (offline, or not a known EPSG code).`
  if (!proj) {
    // Not placeable on Earth: still draw it, in its own coordinates on a blank map.
    let ext = null
    for (const r of rows) ext = unionBbox(ext, geometryBbox(r[column.name]))
    if (!ext) { geo.note = `${why} It cannot be placed on the map.`; return geo }
    proj = geo.projection = localFrame(ext)
  }
  if (proj.local) {
    geo.local = true
    geo.note = `${why} Drawn in its own coordinates on a blank map: shapes and distances are right, but not where it is on Earth.`
  }
  // More rows of the same file: only the new rows are projected; earlier features are kept.
  const from = previous?.allFeatures && previous.column === column.name && previous.rowCount <= rows.length ? previous.rowCount : 0
  const fresh = buildFeatures(from ? rows.slice(from) : rows, column.name, proj, from)
  if (from) {
    geo.features = previous.allFeatures.concat(fresh.features)
    geo.bboxes = previous.bboxes.concat(fresh.bboxes)
    geo.extent = fresh.extent ? unionBbox(previous.extent, fresh.extent) : previous.extent
  } else {
    Object.assign(geo, fresh)
  }
  slimGeometry(rows, column.name, fresh.features, proj)
  geo.allFeatures = geo.features
  geo.rowCount = rows.length
  if (!geo.local && geo.extent && !isLonLatBbox(geo.extent)) {
    geo.note = override
      ? `Coordinates are outside lon/lat range after using ${crs.label}. This is probably not the right coordinate system.`
      : `Coordinates are outside lon/lat range after using ${crs.label}. The file's CRS is probably wrong.`
  }
  return regroupGeo(geo, rows, shape)
}
