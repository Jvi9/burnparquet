// Which coordinate reference system a geometry column uses. Pure parsing, no projection library.

const LONLAT = new Set(['OGC:CRS84', 'EPSG:4326', 'OGC:CRS83', 'EPSG:4269', 'EPSG:4258', 'EPSG:4979'])

/**
 * @typedef {object} CrsInfo
 * @property {string|null} code    e.g. EPSG:32719
 * @property {string} label        for display
 * @property {object|null} def     PROJJSON when the file carries it
 * @property {boolean} geographic  coordinates are lon/lat (no projection needed)
 * @property {boolean} unknown     the file says it does not know
 */

/**
 * GeoParquet keeps the CRS as PROJJSON in the "geo" metadata; native Parquet GEOMETRY columns
 * keep it as a string on the logical type. A missing CRS means OGC:CRS84 (lon/lat WGS84) in both
 * specs; an explicit null means unknown.
 */
export function resolveCrs(column, { geoMeta, kv } = {}) {
  const entry = geoMeta?.columns?.[column.name]
  if (entry) {
    if (!('crs' in entry) || entry.crs === undefined) return lonlat('OGC:CRS84')
    if (entry.crs === null) return unknown('Not specified in file (crs: null)')
    return fromProjjson(entry.crs)
  }
  const crs = column.crs
  if (crs === undefined || crs === null || crs === '') return lonlat('OGC:CRS84')
  if (typeof crs !== 'string') return fromProjjson(crs)
  const s = crs.trim()
  if (s.startsWith('{')) {
    try { return fromProjjson(JSON.parse(s)) } catch { return unknown(s) }
  }
  if (/^srid:/i.test(s)) return fromCode(`EPSG:${s.slice(5)}`)
  if (/^projjson:/i.test(s)) {
    const text = kv?.[s.slice(9)]
    try { return fromProjjson(JSON.parse(text)) } catch { return unknown(s) }
  }
  return fromCode(s)
}

function lonlat(code) {
  return { code, label: code === 'OGC:CRS84' ? 'WGS 84 (lon/lat)' : code, def: null, geographic: true, unknown: false }
}

function unknown(label) {
  return { code: null, label, def: null, geographic: false, unknown: true }
}

function fromCode(code) {
  const norm = code.toUpperCase().replace(/^EPSG::?/, 'EPSG:')
  if (LONLAT.has(norm)) return lonlat(norm)
  return { code: norm, label: norm, def: null, geographic: false, unknown: false }
}

function fromProjjson(pj) {
  const code = pj?.id ? `${pj.id.authority}:${pj.id.code}` : null
  const label = [pj?.name, code].filter(Boolean).join(' · ') || 'PROJJSON'
  if (code && LONLAT.has(code.toUpperCase())) return lonlat(code.toUpperCase())
  // GeoParquet always stores x = longitude for geographic CRSs, whatever the axis order says.
  const geographic = pj?.type === 'GeographicCRS' || pj?.type === 'GeodeticCRS'
  if (geographic) return { code, label, def: null, geographic: true, unknown: false }
  return { code, label, def: pj, geographic: false, unknown: false }
}

/** proj4 definition strings for codes that need no lookup (UTM WGS84 zones, Web Mercator). */
export function builtinDefinition(code) {
  const m = /^EPSG:(\d+)$/.exec(code ?? '')
  if (!m) return null
  const n = Number(m[1])
  if (n === 3857 || n === 900913) return 'EPSG:3857'
  if (n >= 32601 && n <= 32660) return `+proj=utm +zone=${n - 32600} +datum=WGS84 +units=m +no_defs`
  if (n >= 32701 && n <= 32760) return `+proj=utm +zone=${n - 32700} +south +datum=WGS84 +units=m +no_defs`
  return null
}
