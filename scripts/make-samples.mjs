// Generates the small sample files in samples/ used to try and test BurnParquet.
// Run with: npm run samples
import { mkdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { geojsonToWkb, parquetWriteBuffer } from 'hyparquet-writer'
import proj4 from 'proj4'

const OUT = new URL('../samples/', import.meta.url)
mkdirSync(OUT, { recursive: true })

// Deterministic pseudo-random numbers so the samples never change between runs.
let seed = 42
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const between = (a, b) => a + rand() * (b - a)
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d

function write(name, columnData, kvMetadata, extra = {}) {
  const buf = parquetWriteBuffer({ columnData, kvMetadata, ...extra })
  writeFileSync(new URL(name, OUT), new Uint8Array(buf))
  console.log(`samples/${name}  ${(buf.byteLength / 1024).toFixed(1)} KiB`)
}

function bboxOf(geoms) {
  const b = [Infinity, Infinity, -Infinity, -Infinity]
  const visit = c => {
    if (typeof c[0] === 'number') {
      b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1])
      b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1])
    } else c.forEach(visit)
  }
  geoms.forEach(g => visit(g.coordinates))
  return b.map(v => round(v, 6))
}

function geoMetadata(geoms, types, crs) {
  const column = { encoding: 'WKB', geometry_types: types, bbox: bboxOf(geoms) }
  if (crs) column.crs = crs
  return [{ key: 'geo', value: JSON.stringify({ version: '1.1.0', primary_column: 'geometry', columns: { geometry: column } }) }]
}

// 1. GeoParquet 1.1, points in WGS84 (no crs = OGC:CRS84): water monitoring wells.
{
  const n = 1500
  const t0 = Date.UTC(2025, 0, 1)
  const geoms = [], ids = [], basin = [], ph = [], cond = [], depth = [], at = [], active = []
  const basins = ['Salar de Atacama', 'Loa', 'Salar de Punta Negra', 'Pampa del Tamarugal']
  const centres = [[-68.25, -23.5], [-69.0, -22.3], [-68.9, -24.6], [-69.4, -20.6]]
  for (let i = 0; i < n; i++) {
    const k = i % 4
    geoms.push({ type: 'Point', coordinates: [round(centres[k][0] + between(-0.45, 0.45), 6), round(centres[k][1] + between(-0.4, 0.4), 6)] })
    ids.push(`W-${String(i + 1).padStart(4, '0')}`)
    basin.push(basins[k])
    ph.push(rand() < 0.03 ? null : round(between(6.2, 8.9)))
    cond.push(round(between(800, 45000), 0))
    depth.push(round(between(5, 320), 1))
    at.push(new Date(t0 + i * 3600_000 * 5))
    active.push(rand() > 0.15)
  }
  write('wells_points_wgs84.parquet', [
    { name: 'well_id', data: ids, type: 'STRING' },
    { name: 'basin', data: basin, type: 'STRING' },
    { name: 'ph', data: ph, type: 'DOUBLE' },
    { name: 'conductivity_us_cm', data: cond, type: 'DOUBLE' },
    { name: 'depth_m', data: depth, type: 'DOUBLE' },
    { name: 'measured_at', data: at, type: 'TIMESTAMP' },
    { name: 'active', data: active, type: 'BOOLEAN' },
    { name: 'geometry', data: geoms.map(geojsonToWkb), type: 'BYTE_ARRAY' },
  ], geoMetadata(geoms, ['Point'], undefined))
}

// 2. GeoParquet 1.1, polygons in UTM 19S (EPSG:32719, PROJJSON crs), gzip: mining concessions.
{
  const utm = '+proj=utm +zone=19 +south +datum=WGS84 +units=m +no_defs'
  const projjson = {
    $schema: 'https://proj.org/schemas/v0.7/projjson.schema.json',
    type: 'ProjectedCRS',
    name: 'WGS 84 / UTM zone 19S',
    base_crs: {
      name: 'WGS 84',
      datum: { type: 'GeodeticReferenceFrame', name: 'World Geodetic System 1984', ellipsoid: { name: 'WGS 84', semi_major_axis: 6378137, inverse_flattening: 298.257223563 } },
      coordinate_system: { subtype: 'ellipsoidal', axis: [
        { name: 'Geodetic latitude', abbreviation: 'Lat', direction: 'north', unit: 'degree' },
        { name: 'Geodetic longitude', abbreviation: 'Lon', direction: 'east', unit: 'degree' },
      ] },
    },
    conversion: {
      name: 'UTM zone 19S',
      method: { name: 'Transverse Mercator', id: { authority: 'EPSG', code: 9807 } },
      parameters: [
        { name: 'Latitude of natural origin', value: 0, unit: 'degree' },
        { name: 'Longitude of natural origin', value: -69, unit: 'degree' },
        { name: 'Scale factor at natural origin', value: 0.9996, unit: 'unity' },
        { name: 'False easting', value: 500000, unit: 'metre' },
        { name: 'False northing', value: 10000000, unit: 'metre' },
      ],
    },
    coordinate_system: { subtype: 'Cartesian', axis: [
      { name: 'Easting', abbreviation: 'E', direction: 'east', unit: 'metre' },
      { name: 'Northing', abbreviation: 'N', direction: 'north', unit: 'metre' },
    ] },
    id: { authority: 'EPSG', code: 32719 },
  }
  const [x0, y0] = proj4('EPSG:4326', utm, [-68.9, -23.2])
  const geoms = [], ids = [], owner = [], area = [], grade = [], granted = []
  const owners = ['Andes Cobre', 'Litio Norte', 'Minera Pampa', 'Desierto Gold']
  let i = 0
  for (let gx = 0; gx < 14; gx++) {
    for (let gy = 0; gy < 10; gy++) {
      if (rand() < 0.25) continue
      const w = between(1500, 3800), h = between(1500, 3800)
      const x = x0 + gx * 4000, y = y0 + gy * 4000
      const ring = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(([a, b]) => [round(a, 1), round(b, 1)])
      geoms.push({ type: 'Polygon', coordinates: [ring] })
      ids.push(`MC-${++i}`)
      owner.push(owners[Math.floor(rand() * owners.length)])
      area.push(round((w * h) / 10_000, 1))
      grade.push(round(between(0.2, 1.9), 3))
      granted.push(new Date(Date.UTC(2000 + Math.floor(rand() * 25), Math.floor(rand() * 12), 1)))
    }
  }
  write('concessions_polygons_utm19s.parquet', [
    { name: 'concession_id', data: ids, type: 'STRING' },
    { name: 'owner', data: owner, type: 'STRING' },
    { name: 'area_ha', data: area, type: 'DOUBLE' },
    { name: 'cu_grade_pct', data: grade, type: 'DOUBLE' },
    { name: 'granted_on', data: granted, type: 'TIMESTAMP' },
    { name: 'geometry', data: geoms.map(geojsonToWkb), type: 'BYTE_ARRAY' },
  ], geoMetadata(geoms, ['Polygon'], projjson), { codec: 'GZIP', compressors: { GZIP: b => gzipSync(b) } })
}

// 3. Native Parquet GEOMETRY logical type (no "geo" metadata): water pipelines.
{
  const geoms = [], names = [], diameter = [], flow = []
  for (let i = 0; i < 40; i++) {
    let x = -69.6 + between(0, 1.6), y = -24.2 + between(0, 2.2)
    const coords = [[round(x, 5), round(y, 5)]]
    for (let s = 0; s < 6 + Math.floor(rand() * 8); s++) {
      x += between(-0.05, 0.08); y += between(-0.06, 0.06)
      coords.push([round(x, 5), round(y, 5)])
    }
    geoms.push({ type: 'LineString', coordinates: coords })
    names.push(`Pipeline ${i + 1}`)
    diameter.push(BigInt([200, 300, 450, 600][i % 4]))
    flow.push(round(between(10, 900), 1))
  }
  write('pipelines_lines_native.parquet', [
    { name: 'name', data: names, type: 'STRING' },
    { name: 'diameter_mm', data: diameter, type: 'INT64' },
    { name: 'flow_l_s', data: flow, type: 'DOUBLE' },
    { name: 'geom', data: geoms, type: 'GEOMETRY' },
  ])
}

// 4. Plain long-format telemetry (timestamp | variable | value), pivoted to wide by the app.
{
  const t = [], variable = [], value = []
  const vars = { level_m: [12, 2], temp_c: [18, 6], turbidity_ntu: [4, 3] }
  for (let h = 0; h < 24 * 30; h++) {
    const ts = new Date(Date.UTC(2025, 5, 1) + h * 3600_000)
    for (const [name, [base, amp]] of Object.entries(vars)) {
      if (name === 'turbidity_ntu' && h < 48) continue // starts later: tests sparse series
      t.push(ts); variable.push(name)
      value.push(round(base + amp * Math.sin((h / 24) * 2 * Math.PI) + between(-amp, amp) * 0.2, 3))
    }
  }
  write('telemetry_long.parquet', [
    { name: 'timestamp', data: t, type: 'TIMESTAMP' },
    { name: 'variable', data: variable, type: 'STRING' },
    { name: 'value', data: value, type: 'DOUBLE' },
  ])
}

writeFileSync(new URL('station.json', OUT), JSON.stringify({
  station: 'Punta Negra 3', elevation_m: 2950, sensors: ['level_m', 'temp_c', 'turbidity_ntu'], owner: { name: 'Demo', contact: null }, active: true,
}, null, 2))
console.log('samples/station.json')
