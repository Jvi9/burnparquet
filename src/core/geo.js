// Geometry helpers: bounding boxes, reprojected features, summaries. Pure.
import { tableOf } from './columns.js'
// A "projection" here is the object a ProjectionPort returns: { identity, forward, inverse }.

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
  return !!b && b[0] >= -180.5 && b[2] <= 180.5 && b[1] >= -90.5 && b[3] <= 90.5
}

/**
 * Map features for rows: reprojected to WGS84, with the row index as id,
 * plus each row's WGS84 bbox (used by the bbox filter).
 */
export function buildFeatures(rows, geomCol, projection, startIndex = 0) {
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
    features.push({ type: 'Feature', id: startIndex + i, properties: { rid: startIndex + i }, geometry })
  }
  return { features, bboxes, extent }
}

/**
 * A stand-in projection for data whose CRS is unknown: shift and scale its own coordinates into a
 * 2-degree square at 0,0, where the map's Web Mercator is flat to well under 0.1 %, so shapes, angles
 * and relative distances look right. It says nothing about where the data is on Earth.
 * @param {number[]} extent  [minx, miny, maxx, maxy] in the file's coordinates
 */
export function localFrame([minx, miny, maxx, maxy]) {
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2
  const k = 2 / (Math.max(maxx - minx, maxy - miny) || 1)
  return {
    identity: false,
    local: true,
    forward: c => { const o = c.slice(); o[0] = (c[0] - cx) * k; o[1] = (c[1] - cy) * k; return o },
    inverse: c => { const o = c.slice(); o[0] = c[0] / k + cx; o[1] = c[1] / k + cy; return o },
  }
}

/** Rounds a coordinate back from a projection round trip: 1e-9 for degrees, 1e-6 for metres or feet. */
const tidy = v => { const k = Math.abs(v) <= 360 ? 1e9 : 1e6; return Math.round(v * k) / k }

/**
 * Store geometry once. For a projected file the features already hold the geometry (in lon/lat), so
 * each row's own copy is replaced by a getter that projects it back on demand (record panel, "Copy WKT
 * (file CRS)", CSV export). Rows whose geometry did not project keep their copy.
 * @param {object[]} rows
 * @param {string} geomCol
 * @param {any[]} features  features with id = rid, for rows from `start` on
 * @param {{ identity: boolean, inverse: Function }} projection
 */
export function slimGeometry(rows, geomCol, features, projection) {
  if (projection.identity) return // features share the rows' objects: nothing is stored twice
  const back = c => projection.inverse(c).map(tidy)
  const table = tableOf(rows[0])
  for (const f of features) {
    const lonlat = f.geometry
    if (table) { table.setLazy(geomCol, f.id, () => mapCoordinates(lonlat, back)); continue } // core/columns.js rows
    const row = rows[f.id]
    const own = Object.getOwnPropertyDescriptor(row, geomCol)
    if (!own || own.get) continue
    Object.defineProperty(row, geomCol, { get: () => mapCoordinates(lonlat, back), enumerable: true, configurable: true })
  }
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

/** Bbox in another CRS: projects the corners and edge midpoints and takes their extent. */
/** @param {number[]} bbox  @param {(p: number[]) => number[]} fn */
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
