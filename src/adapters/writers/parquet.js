// ExporterPort: Parquet, or GeoParquet 1.1 when there is geometry (WKB, "geo" metadata). Geometry is
// written in lon/lat (OGC:CRS84) when its CRS is known, else as found with crs: null (unknown).
// hyparquet-writer is loaded only when someone exports (a split chunk on the site).
import { geometryBbox, unionBbox } from '../../core/geo.js'
import { toWkb } from '../../core/wkt.js'

const TYPES = { integer: 'INT64', number: 'DOUBLE', string: 'STRING', boolean: 'BOOLEAN', date: 'TIMESTAMP', json: 'JSON' }

/**
 * The column sources and key-value metadata for hyparquet-writer.
 * @param {import('../../core/export.js').ExportTable} table
 */
export function parquetColumns(table) {
  const columnData = []
  let geo = null
  for (const c of table.columns) {
    if (c.kind === 'geometry') {
      const lonlat = c.name === table.geoColumn && table.lonlat
      const types = new Set()
      let bbox = null
      const data = table.rows.map((r, i) => {
        const g = lonlat ? table.lonlat[i] : r[c.name]
        if (!g || typeof g !== 'object' || !g.type) return null
        types.add(g.type)
        bbox = unionBbox(bbox, geometryBbox(g))
        return toWkb(g)
      })
      columnData.push({ name: c.name, data, type: 'BYTE_ARRAY' })
      geo ??= { version: '1.1.0', primary_column: c.name, columns: {} }
      /** @type {Record<string, any>} */
      const meta = { encoding: 'WKB', geometry_types: [...types].sort() }
      if (bbox) meta.bbox = bbox
      if (!lonlat) meta.crs = null
      geo.columns[c.name] = meta
      continue
    }
    const data = table.rows.map(r => {
      const v = r[c.name]
      if (v === null || v === undefined) return null
      if (c.kind === 'integer') return BigInt(v)
      if (c.kind === 'string') return v instanceof Date ? v.toISOString() : String(v)
      return v
    })
    columnData.push({ name: c.name, data, type: TYPES[c.kind] })
  }
  const kvMetadata = geo ? [{ key: 'geo', value: JSON.stringify(geo) }] : []
  return { columnData, kvMetadata }
}

/** @type {import('../../ports/index.js').Exporter} */
export const parquetExporter = {
  id: 'parquet',
  label: 'Parquet',
  ext: 'parquet',
  hint: 'GeoParquet when there is geometry',
  supports: () => true,
  async write(table) {
    const { parquetWriteBuffer } = await import('hyparquet-writer')
    const buf = parquetWriteBuffer({ ...parquetColumns(table), createdBy: 'BurnParquet' })
    return new Blob([buf], { type: 'application/vnd.apache.parquet' })
  },
}

/**
 * Column sources and metadata for a burned table (core/usecases/burn.js): GeoParquet 1.1 with the
 * geometry as delivered and its CRS (PROJJSON, absent for lon/lat, null when unknown), plus the
 * 'geostriker' metadata block that GeoStriker writes, so `geos gate` and readers find the same keys.
 * @param {import('../../core/usecases/burn.js').BurnedTable} burned
 */
export function burnedParquetColumns(burned) {
  const columnData = []
  let geo = null
  for (const c of burned.columns) {
    if (c.kind === 'geometry') {
      const types = new Set()
      let bbox = null
      const data = c.values.map(g => {
        if (!g || typeof g !== 'object' || !g.type) return null
        types.add(g.type)
        bbox = unionBbox(bbox, geometryBbox(g))
        return toWkb(g)
      })
      columnData.push({ name: c.name, data, type: 'BYTE_ARRAY' })
      /** @type {Record<string, any>} */
      const meta = { encoding: 'WKB', geometry_types: [...types].sort() }
      if (bbox) meta.bbox = bbox
      if (c.name === burned.geoColumn && burned.geoCrs !== undefined) meta.crs = burned.geoCrs
      geo ??= { version: '1.1.0', primary_column: c.name, columns: {} }
      geo.columns[c.name] = meta
      continue
    }
    const data = c.values.map(v => {
      if (v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))) return null
      if (c.kind === 'integer') return BigInt(v)
      if (c.kind === 'string') return v instanceof Date ? v.toISOString() : String(v)
      return v
    })
    columnData.push({ name: c.name, data, type: TYPES[c.kind] })
  }
  const kvMetadata = [{ key: 'geostriker', value: JSON.stringify(burned.meta) }]
  if (geo) kvMetadata.unshift({ key: 'geo', value: JSON.stringify(geo) })
  return { columnData, kvMetadata }
}

/** @type {import('../../ports/index.js').BurnWriter} */
export const burnedParquetWriter = {
  async write(burned) {
    const { parquetWriteBuffer } = await import('hyparquet-writer')
    const buf = parquetWriteBuffer({ ...burnedParquetColumns(burned), createdBy: 'BurnParquet' })
    return new Blob([buf], { type: 'application/vnd.apache.parquet' })
  },
}
