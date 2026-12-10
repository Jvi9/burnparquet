// Which coordinate reference system a geometry column uses. Pure parsing, no projection library.

const LONLAT = new Set(['OGC:CRS84', 'EPSG:4326', 'OGC:CRS83', 'EPSG:4269', 'EPSG:4258', 'EPSG:4979'])

/**
 * @typedef {object} CrsInfo
 * @property {string|null} code    e.g. EPSG:32719
 * @property {string} label        for display
 * @property {object|string|null} def  PROJJSON, WKT or a proj4 string, when known
 * @property {boolean} geographic  coordinates are lon/lat (no projection needed)
 * @property {boolean} unknown     the file says it does not know
 *
 * On a column, `crs` may be: missing (lon/lat), a PROJJSON object or string, an "AUTH:CODE" / "srid:N" /
 * "projjson:key" string, WKT (a shapefile's .prj), or { unknown: 'why' } when the reader knows it is unknown.
 */

/**
 * GeoParquet keeps the CRS as PROJJSON in the "geo" metadata; native Parquet GEOMETRY columns
 * keep it as a string on the logical type. A missing CRS means OGC:CRS84 (lon/lat WGS84) in both
 * specs; an explicit null means unknown.
 */
/** @param {{ name: string, crs?: any }} column  @param {{ geoMeta?: any, kv?: any }} [meta] */
export function resolveCrs(column, { geoMeta, kv } = {}) {
  const entry = geoMeta?.columns?.[column.name]
  if (entry) {
    if (!('crs' in entry) || entry.crs === undefined) return lonlat('OGC:CRS84')
    if (entry.crs === null) return unknown('Not specified in file (crs: null)')
    return fromProjjson(entry.crs)
  }
  const crs = column.crs
  if (crs === undefined || crs === null || crs === '') return lonlat('OGC:CRS84')
  if (typeof crs === 'object' && typeof crs.unknown === 'string') return unknown(crs.unknown)
  if (typeof crs !== 'string') return fromProjjson(crs)
  const s = crs.trim()
  if (WKT.test(s)) return fromWkt(s)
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

const WKT = /^(PROJCS|GEOGCS|GEOCCS|COMPD_CS|PROJCRS|GEOGCRS|GEODCRS|BOUNDCRS|COMPOUNDCRS)\s*\[/i

/** WKT (1 or 2, ESRI flavour too): the name, the EPSG code when it says so, and the WKT itself for proj4. */
export function fromWkt(wkt) {
  const name = /^\w+\s*\[\s*"([^"]*)"/.exec(wkt)?.[1] ?? 'WKT'
  // The CRS's own code is the last AUTHORITY / ID in WKT1 / WKT2; ESRI WKT has none, but UTM names are regular.
  const ids = [...wkt.matchAll(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/gi)]
  let code = ids.length ? `EPSG:${ids.at(-1)[1]}` : null
  const utm = /^WGS_1984_UTM_Zone_(\d{1,2})([NS])$/i.exec(name)
  if (!code && utm) code = `EPSG:${(utm[2].toUpperCase() === 'N' ? 32600 : 32700) + Number(utm[1])}`
  if (/^(GEOGCS|GEOGCRS|GEODCRS)/i.test(wkt)) {
    // Shapefiles and GeoParquet keep x = longitude whatever the axis order says.
    if (!code || LONLAT.has(code)) return { ...lonlat(code ?? 'OGC:CRS84'), label: name.replace(/_/g, ' ') }
    return { code, label: `${name} · ${code}`, def: null, geographic: true, unknown: false }
  }
  return { code, label: [name.replace(/_/g, ' '), code].filter(Boolean).join(' · '), def: wkt, geographic: false, unknown: false }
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

/**
 * A CRS typed by hand (the map's "Coordinate system" card): "EPSG:32719", "32719", "epsg 32719",
 * "UTM 19S", a proj4 string, WKT or PROJJSON. Throws an Error with a readable message.
 * @param {string} text
 * @returns {CrsInfo}
 */
export function parseCrsText(text) {
  const s = String(text ?? '').trim()
  if (!s) throw new Error('Type an EPSG code, a proj4 string or WKT.')
  if (WKT.test(s)) return fromWkt(s)
  if (s.startsWith('{')) {
    let pj
    try { pj = JSON.parse(s) } catch { throw new Error('This looks like PROJJSON but is not valid JSON.') }
    return fromProjjson(pj)
  }
  if (s.startsWith('+')) {
    if (!/\+proj=\w+/.test(s)) throw new Error('A proj4 string needs +proj=…')
    const geographic = /\+proj=(longlat|latlong|lonlat|latlon)\b/.test(s)
    return { code: null, label: s.length > 60 ? `${s.slice(0, 57)}…` : s, def: geographic ? null : s, geographic, unknown: false }
  }
  const utm = /^(?:WGS\s*84\s*\/?\s*)?UTM\s*(?:zone\s*)?(\d{1,2})\s*([NS])$/i.exec(s)
  if (utm) {
    const zone = Number(utm[1])
    if (zone < 1 || zone > 60) throw new Error('UTM zones go from 1 to 60.')
    return fromCode(`EPSG:${(utm[2].toUpperCase() === 'N' ? 32600 : 32700) + zone}`)
  }
  const code = /^(?:(EPSG|ESRI|OGC|IAU_2015)\s*[: ]+\s*)?(\d{3,6}|CRS84)$/i.exec(s)
  if (code) {
    const auth = (code[1] ?? (code[2].toUpperCase() === 'CRS84' ? 'OGC' : 'EPSG')).toUpperCase()
    return fromCode(`${auth}:${code[2].toUpperCase()}`)
  }
  throw new Error(`Not a CRS: "${s.length > 40 ? `${s.slice(0, 37)}…` : s}". Try EPSG:32719, UTM 19S, a proj4 string or WKT.`)
}
