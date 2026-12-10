// ReaderPort for GeoPackage (.gpkg), for a look on the map like shapefiles: the first feature table
// (the others are listed in the file details), its attributes and its geometry, read with the small
// SQLite reader next to this file. The whole file is read into memory; rows are decoded page by page.
//   geometry   GeoPackage binary: "GP" header, optional envelope, then WKB (Z kept, M dropped)
//   CRS        gpkg_spatial_ref_sys: the WKT definition when there is one (works offline), else the
//              EPSG code; srs_id 0 = lon/lat, -1 = unknown (the map then draws it in its own coordinates)
//   types      from the declared column types: INTEGER, REAL, TEXT, BOOLEAN, DATE / DATETIME, BLOB
import { parseWkb } from '../../core/wkt.js'
import { cleanValue } from '../../core/dataset.js'
import { openSqlite } from './sqlite.js'

/** @type {import('../../ports/index.js').Reader} */
export const gpkgReader = {
  id: 'gpkg',
  accepts: name => /\.gpkg$/i.test(name),
  async open(file) {
    return gpkgSource(new Uint8Array(await file.arrayBuffer()))
  },
}

const GEOM_TYPES = /^(GEOMETRY|POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION|CIRCULARSTRING|COMPOUNDCURVE|CURVEPOLYGON|MULTICURVE|MULTISURFACE|CURVE|SURFACE)$/i
const ENVELOPE_BYTES = [0, 32, 48, 48, 64]

/** GeoPackage geometry blob → GeoJSON geometry, or null (empty or not readable). */
export function parseGpkgGeometry(blob) {
  if (!(blob instanceof Uint8Array) || blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) return null
  const flags = blob[3]
  if (flags & 0x10) return null // empty geometry
  const env = ENVELOPE_BYTES[(flags >> 1) & 0x07]
  if (env === undefined) return null
  return parseWkb(blob.subarray(8 + env))?.geometry ?? null
}

function converter(type) {
  const t = type.toUpperCase()
  if (/^(BOOLEAN|BOOL)$/.test(t)) return v => (v === null ? null : typeof v === 'number' ? v !== 0 : v)
  if (/^(DATE|DATETIME|TIMESTAMP)$/.test(t)) return v => {
    if (typeof v !== 'string') return v
    const d = new Date(/T|\s\d/.test(v) && !/(Z|[+-]\d\d:?\d\d)$/i.test(v) ? `${v.replace(' ', 'T')}Z` : v)
    return Number.isNaN(d.getTime()) ? v : d
  }
  return v => v
}

function physicalType(type) {
  const t = type.toUpperCase()
  if (/INT/.test(t)) return 'INT64'
  if (/REAL|FLOA|DOUB/.test(t)) return 'DOUBLE'
  if (/BOOL/.test(t)) return 'BOOLEAN'
  if (/DATE|TIME/.test(t)) return 'TIMESTAMP'
  if (/BLOB/.test(t)) return 'BLOB'
  return 'string'
}

/** The column `crs` value (see core/crs.js) for a GeoPackage srs_id. */
function crsFor(db, srsId) {
  if (srsId === 0 || srsId === 4326) return undefined // undefined geographic / WGS 84: lon/lat
  if (srsId === -1 || srsId === null || srsId === undefined) return { unknown: 'GeoPackage srs_id -1 (undefined Cartesian)' }
  const srs = db.table('gpkg_spatial_ref_sys')
  for (let i = 0; srs && i < srs.count; i++) {
    const r = srs.row(i)
    if (r.srs_id !== srsId) continue
    const def = typeof r.definition === 'string' ? r.definition.trim() : ''
    if (/^(PROJCS|GEOGCS|PROJCRS|GEOGCRS|GEODCRS|COMPD_CS|COMPOUNDCRS)\s*\[/i.test(def)) return def
    if (String(r.organization).toUpperCase() === 'EPSG') return `EPSG:${r.organization_coordsys_id}`
    return { unknown: `GeoPackage srs_id ${srsId} has no usable definition` }
  }
  return `EPSG:${srsId}`
}

/** @param {Uint8Array} bytes */
export function gpkgSource(bytes) {
  const db = openSqlite(bytes)
  const contents = db.table('gpkg_contents')
  if (!contents) throw new Error('This SQLite file is not a GeoPackage (no gpkg_contents table).')
  const layers = []
  for (let i = 0; i < contents.count; i++) {
    const r = contents.row(i)
    layers.push({ name: r.table_name, kind: r.data_type, srsId: r.srs_id })
  }
  const geomCols = new Map()
  const gc = db.table('gpkg_geometry_columns')
  for (let i = 0; gc && i < gc.count; i++) {
    const r = gc.row(i)
    geomCols.set(String(r.table_name).toLowerCase(), { column: r.column_name, type: r.geometry_type_name, srsId: r.srs_id })
  }
  const pick = layers.find(l => l.kind === 'features' && db.tables.some(t => t.name.toLowerCase() === String(l.name).toLowerCase()))
    ?? layers.find(l => db.tables.some(t => t.name.toLowerCase() === String(l.name).toLowerCase()))
  if (!pick) throw new Error('This GeoPackage has no table to show.')
  const def = db.tables.find(t => t.name.toLowerCase() === String(pick.name).toLowerCase())
  const table = db.table(def.name)
  const geom = geomCols.get(def.name.toLowerCase()) ?? null
  const geomName = geom?.column ?? def.columns.find(c => GEOM_TYPES.test(c.type))?.name ?? null

  const convert = new Map(def.columns.map(c => [c.name, converter(c.type)]))
  const columns = def.columns.map(c => {
    const isGeo = c.name === geomName
    return {
      name: c.name,
      type: isGeo ? 'GEOMETRY' : physicalType(c.type),
      physical: `GPKG ${c.type || 'any'}${c.rowid ? ' (primary key)' : ''}`,
      nullable: !c.rowid, isGeo, geoKind: isGeo ? 'GEOMETRY' : null,
      crs: isGeo ? crsFor(db, geom?.srsId ?? pick.srsId) : undefined, codecs: [],
    }
  })
  const others = layers.filter(l => l !== pick).map(l => `${l.name} (${l.kind})`)
  return {
    kind: 'gpkg',
    numRows: table.count,
    columns,
    meta: { layer: pick.name, geometryType: geom?.type ?? null, otherLayers: others, pageSize: db.pageSize },
    readRows: async (s, e) => {
      const out = []
      for (let i = s; i < Math.min(e, table.count); i++) {
        const raw = table.row(i)
        /** @type {Record<string, any>} */
        const row = {}
        for (const c of def.columns) row[c.name] = c.name === geomName ? parseGpkgGeometry(raw[c.name]) : cleanValue(convert.get(c.name)(raw[c.name]))
        out.push(row)
      }
      return out
    },
  }
}
