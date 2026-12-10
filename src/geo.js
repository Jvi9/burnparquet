// Coordinate reference systems, reprojection to WGS84 and bounding boxes.
import proj4 from 'proj4'

const LONLAT = new Set(['OGC:CRS84', 'EPSG:4326', 'OGC:CRS83', 'EPSG:4269', 'EPSG:4258', 'EPSG:4979'])

/**
 * Works out the CRS of a geometry column. GeoParquet keeps it as PROJJSON in the "geo"
 * metadata; native Parquet GEOMETRY columns keep it as a string on the logical type.
 * A missing CRS means OGC:CRS84 (lon/lat WGS84) in both specs; an explicit null means unknown.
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

/** proj4 definition for codes proj4 cannot know by itself without a lookup. */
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
 * Returns { forward([x, y]) -> [lon, lat], inverse([lon, lat]) -> [x, y] } or null
 * when the CRS cannot be resolved. Unknown EPSG codes are looked up on epsg.io
 * (only the code is sent, never data) when online.
 */
export async function makeProjection(crs, { fetchDefinition = lookupEpsg } = {}) {
  if (crs.unknown) return null
  if (crs.geographic) return { identity: true, forward: p => p, inverse: p => p }
  let def = crs.def ?? builtinDefinition(crs.code)
  if (!def && crs.code) def = await fetchDefinition(crs.code)
  if (!def) return null
  try {
    const converter = proj4(def, 'EPSG:4326')
    return { identity: false, forward: p => converter.forward(p), inverse: p => converter.inverse(p) }
  } catch {
    return null
  }
}

async function lookupEpsg(code) {
  const m = /^EPSG:(\d+)$/.exec(code)
  if (!m || !navigator.onLine) return null
  try {
    const res = await fetch(`https://epsg.io/${m[1]}.proj4`)
    if (!res.ok) return null
    const text = (await res.text()).trim()
    return text.startsWith('+') ? text : null
  } catch {
    return null
  }
}

export function mapCoordinates(geom, fn) {
  if (!geom) return geom
  if (geom.type === 'GeometryCollection') return { type: geom.type, geometries: geom.geometries.map(g => mapCoordinates(g, fn)) }
  const walk = c => (typeof c[0] === 'number' ? fn(c) : c.map(walk))
  return { type: geom.type, coordinates: walk(geom.coordinates) }
}

/** [minx, miny, maxx, maxy] of a GeoJSON geometry, or null when it has no coordinates. */
export function geometryBbox(geom) {
  if (!geom) return null
  const b = [Infinity, Infinity, -Infinity, -Infinity]
  const visit = g => {
    if (g.type === 'GeometryCollection') { g.geometries.forEach(visit); return }
    const walk = c => {
      if (typeof c[0] === 'number') {
        if (c[0] < b[0]) b[0] = c[0]
        if (c[1] < b[1]) b[1] = c[1]
        if (c[0] > b[2]) b[2] = c[0]
        if (c[1] > b[3]) b[3] = c[1]
      } else c.forEach(walk)
    }
    if (g.coordinates) walk(g.coordinates)
  }
  visit(geom)
  return Number.isFinite(b[0]) ? b : null
}

export function unionBbox(a, b) {
  if (!a) return b
  if (!b) return a
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
}

export function bboxIntersects(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
}

export function isLonLatBbox(b) {
  return b && b[0] >= -180.5 && b[2] <= 180.5 && b[1] >= -90.5 && b[3] <= 90.5
}

/**
 * Builds the map layer for rows: features reprojected to WGS84 with the row index as id,
 * and each row's WGS84 bbox for filtering.
 */
export function buildFeatures(rows, geomCol, projection, startIndex = 0, colorCol = null) {
  const features = []
  const bboxes = new Array(rows.length).fill(null)
  let extent = null
  for (let i = 0; i < rows.length; i++) {
    const g = rows[i][geomCol]
    if (!g || typeof g !== 'object' || !g.type) continue
    const geometry = projection.identity ? g : mapCoordinates(g, projection.forward)
    const b = geometryBbox(geometry)
    if (!b) continue
    bboxes[i] = b
    extent = unionBbox(extent, b)
    const properties = { rid: startIndex + i }
    if (colorCol) properties.v = rows[i][colorCol]
    features.push({ type: 'Feature', id: startIndex + i, properties, geometry })
  }
  return { features, bboxes, extent }
}

export function geometrySummary(g) {
  if (!g || typeof g !== 'object' || !g.type) return ''
  if (g.type === 'Point') return `Point (${g.coordinates.map(c => +c.toFixed(5)).join(', ')})`
  if (g.type === 'GeometryCollection') return `GeometryCollection · ${g.geometries.length} parts`
  let n = 0
  const walk = c => { if (typeof c[0] === 'number') n++; else c.forEach(walk) }
  walk(g.coordinates)
  return `${g.type} · ${n.toLocaleString('en-US')} vertices`
}

export function bboxToWkt([minx, miny, maxx, maxy]) {
  return `POLYGON((${minx} ${miny}, ${maxx} ${miny}, ${maxx} ${maxy}, ${minx} ${maxy}, ${minx} ${miny}))`
}

/** Bbox in another CRS: projects the four corners plus edge midpoints and takes their extent. */
export function transformBbox([minx, miny, maxx, maxy], fn) {
  const pts = []
  for (let i = 0; i <= 4; i++) {
    const t = i / 4
    pts.push([minx + (maxx - minx) * t, miny], [minx + (maxx - minx) * t, maxy], [minx, miny + (maxy - miny) * t], [maxx, miny + (maxy - miny) * t])
  }
  const out = pts.map(fn)
  return [Math.min(...out.map(p => p[0])), Math.min(...out.map(p => p[1])), Math.max(...out.map(p => p[0])), Math.max(...out.map(p => p[1]))]
}

/** Accepts "minx, miny, maxx, maxy", "[...]" or space-separated numbers. */
export function parseBbox(text) {
  const nums = (text.match(/-?\d+(\.\d+)?(e-?\d+)?/gi) ?? []).map(Number)
  if (nums.length !== 4 || nums.some(n => !Number.isFinite(n))) return null
  const [a, b, c, d] = nums
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]
}
