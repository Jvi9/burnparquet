// Generates the small sample files in samples/ used to try and test BurnParquet.
// Run with: npm run samples
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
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

// 5. GeoParquet, several items over time: soil sensors, hourly for a week, sorted by sensor
//    (like a real export: the item column is a hex sensor_id, with a readable name next to it).
{
  const sensors = Array.from({ length: 6 }, (_, k) => ({
    id: Array.from({ length: 20 }, () => '0123456789abcdef'[Math.floor(rand() * 16)]).join(''),
    name: `Pulse-${String(k + 1).padStart(4, '0')}`,
    at: [round(-8.32 + between(0, 0.06), 6), round(41.42 + between(0, 0.04), 6)],
    wet: between(0.22, 0.38),
  }))
  const t0 = Date.UTC(2026, 5, 22, 15)
  const ts = [], id = [], name = [], battery = [], moisture = [], temp = [], geoms = []
  for (const s of sensors) {
    let bat = between(3.6, 3.7)
    for (let h = 0; h < 24 * 7; h++) {
      if (s.name === 'Pulse-0005' && h > 24 * 5) break // stopped reporting: its latest position is older
      bat -= between(0, 0.0008)
      ts.push(new Date(t0 + h * 3600_000)); id.push(s.id); name.push(s.name)
      battery.push(round(bat, 3))
      moisture.push(round(s.wet - h * 0.0004 + (h % 24 === 6 ? 0.03 : 0) + between(-0.003, 0.003), 4))
      temp.push(round(22 + 6 * Math.sin(((h + 9) / 24) * 2 * Math.PI) + between(-0.5, 0.5), 1))
      geoms.push({ type: 'Point', coordinates: s.at })
    }
  }
  write('soil_sensors_multi.parquet', [
    { name: 'timestamp', data: ts, type: 'TIMESTAMP' },
    { name: 'sensor_id', data: id, type: 'STRING' },
    { name: 'name', data: name, type: 'STRING' },
    { name: 'battery', data: battery, type: 'DOUBLE' },
    { name: 'moisture_content', data: moisture, type: 'DOUBLE' },
    { name: 'temperature', data: temp, type: 'DOUBLE' },
    { name: 'geometry', data: geoms.map(geojsonToWkb), type: 'BYTE_ARRAY' },
  ], geoMetadata(geoms, ['Point'], undefined))
}

// 6. Long format with several items: station | date | variable | value, pivoted on (station, date).
{
  const station = [], date = [], variable = [], value = []
  const stations = ['ST-01', 'ST-02', 'ST-03', 'ST-04']
  for (const [k, st] of stations.entries()) {
    for (let d = 0; d < 90; d++) {
      const day = new Date(Date.UTC(2025, 0, 1) + d * 86400_000)
      station.push(st); date.push(day); variable.push('flow_m3_s'); value.push(round(20 + k * 8 + 6 * Math.sin(d / 14) + between(-1, 1), 2))
      station.push(st); date.push(day); variable.push('conductivity_us_cm'); value.push(round(900 + k * 150 + between(-40, 40), 0))
    }
  }
  write('stations_long_multi.parquet', [
    { name: 'station', data: station, type: 'STRING' },
    { name: 'date', data: date, type: 'TIMESTAMP' },
    { name: 'variable', data: variable, type: 'STRING' },
    { name: 'value', data: value, type: 'DOUBLE' },
  ])
}

// 7. CSV with lon/lat columns and several items over time: river gauges, daily.
{
  const gauges = [['RG-Loa-1', -68.92, -22.46], ['RG-Loa-2', -69.21, -22.09], ['RG-SanPedro', -68.2, -22.9], ['RG-Salado', -68.6, -22.3], ['RG-Toconce', -68.15, -22.25]]
  const lines = ['gauge_id,date,lon,lat,water_level_m,rain_mm']
  for (const [k, [g, lon, lat]] of gauges.entries()) {
    for (let d = 0; d < 60; d++) {
      const day = new Date(Date.UTC(2025, 1, 1) + d * 86400_000).toISOString().slice(0, 10)
      const rain = rand() < 0.15 ? round(between(1, 25), 1) : 0
      lines.push([g, day, lon, lat, round(0.8 + k * 0.3 + 0.2 * Math.sin(d / 9) + rain / 60, 3), rain].join(','))
    }
  }
  writeFileSync(new URL('river_gauges_daily.csv', OUT), lines.join('\n') + '\n')
  console.log('samples/river_gauges_daily.csv')
}

// 8. GeoParquet, moving items: drifting buoys off Antofagasta, a fix every 2 hours for 5 days. Each
//    buoy drifts with its own current plus a tidal wobble; for the map's time slider.
{
  const buoys = Array.from({ length: 4 }, (_, k) => ({
    id: `BUOY-${String(k + 1).padStart(2, '0')}`,
    at: [-70.75 - k * 0.12, -23.55 - k * 0.08],
    drift: [between(-0.012, -0.004), between(-0.01, 0.006)],
    sst: between(15.5, 17.5),
  }))
  const t0 = Date.UTC(2026, 2, 10)
  const ts = [], id = [], sst = [], wave = [], geoms = []
  for (let h = 0; h < 5 * 24; h += 2) {
    for (const b of buoys) {
      b.at = [b.at[0] + b.drift[0] + 0.004 * Math.sin(h / 6.2), b.at[1] + b.drift[1] + 0.003 * Math.cos(h / 6.2)]
      ts.push(new Date(t0 + h * 3600_000)); id.push(b.id)
      sst.push(round(b.sst + 0.6 * Math.sin(((h - 15) / 24) * 2 * Math.PI) - h * 0.004 + between(-0.1, 0.1), 2))
      wave.push(round(1.2 + 0.5 * Math.sin(h / 17) + between(-0.15, 0.15), 2))
      geoms.push({ type: 'Point', coordinates: b.at.map(v => round(v, 5)) })
    }
  }
  write('buoys_drifting.parquet', [
    { name: 'buoy_id', data: id, type: 'STRING' },
    { name: 'timestamp', data: ts, type: 'TIMESTAMP' },
    { name: 'sea_temp_c', data: sst, type: 'DOUBLE' },
    { name: 'wave_height_m', data: wave, type: 'DOUBLE' },
    { name: 'geometry', data: geoms.map(geojsonToWkb), type: 'BYTE_ARRAY' },
  ], geoMetadata(geoms, ['Point'], undefined))
}

// 9. GeoPackage (SQLite, written with node:sqlite, Node 22.5+): land parcels in UTM 19S with the WKT
//    definition in gpkg_spatial_ref_sys, plus a second layer of points. One note is long enough to spill
//    onto SQLite overflow pages, and there are enough rows for interior B-tree pages.
{
  const { DatabaseSync } = await import('node:sqlite')
  const file = new URL('parcels_utm19s.gpkg', OUT)
  rmSync(file, { force: true })
  const db = new DatabaseSync(file.pathname)
  const utmWkt = 'PROJCS["WGS 84 / UTM zone 19S",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",-69],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",10000000],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Easting",EAST],AXIS["Northing",NORTH],AUTHORITY["EPSG","32719"]]'
  db.exec(`PRAGMA page_size = 4096; PRAGMA application_id = 1196444487; PRAGMA user_version = 10400;
    CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
    CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL, min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER);
    CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name));
    CREATE TABLE "parcels" ("fid" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, "geom" POLYGON, "parcel_code" TEXT(12), "owner" TEXT, "area_ha" REAL, "surveyed" DATE, "active" BOOLEAN, "notes" TEXT);
    CREATE TABLE "wells" ("fid" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, "geom" POINT, "name" TEXT, "depth_m" REAL);`)
  const srs = db.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES (?, ?, ?, ?, ?, ?)')
  srs.run('Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', null)
  srs.run('Undefined geographic SRS', 0, 'NONE', 0, 'undefined', null)
  srs.run('WGS 84 geodetic', 4326, 'EPSG', 4326, 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]', null)
  srs.run('WGS 84 / UTM zone 19S', 32719, 'EPSG', 32719, utmWkt, null)
  // GeoPackage binary: "GP", version 0, flags (little-endian, xy envelope), srs_id, envelope, WKB.
  const gpkgGeom = (g, srsId) => {
    const b = bboxOf([g])
    const head = new DataView(new ArrayBuffer(40))
    head.setUint8(0, 0x47); head.setUint8(1, 0x50); head.setUint8(2, 0); head.setUint8(3, 0b0011)
    head.setInt32(4, srsId, true)
    ;[b[0], b[2], b[1], b[3]].forEach((v, k) => head.setFloat64(8 + 8 * k, v, true))
    const wkb = geojsonToWkb(g)
    const out = new Uint8Array(40 + wkb.length)
    out.set(new Uint8Array(head.buffer)); out.set(wkb, 40)
    return out
  }
  const owners = ['Minera Norte', 'Cooperativa Loa', 'Estado de Chile', 'Agricola Calama', null]
  const insert = db.prepare('INSERT INTO parcels (geom, parcel_code, owner, area_ha, surveyed, active, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const polys = []
  for (let i = 0; i < 140; i++) {
    const x = 500000 + (i % 14) * 1500 + between(0, 300), y = 7500000 + Math.floor(i / 14) * 1500 + between(0, 300)
    const w = between(600, 1300), h = between(600, 1300)
    const g = { type: 'Polygon', coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(p => p.map(v => round(v, 2)))] }
    polys.push(g)
    const day = new Date(Date.UTC(2019, 0, 1) + Math.floor(between(0, 2000)) * 86400_000).toISOString().slice(0, 10)
    const notes = i === 7 ? `Boundary dispute. ${'Survey points re-measured after the 2021 flood; see field book pages 12 to 40. '.repeat(70)}` : i % 5 === 0 ? 'fenced' : null
    insert.run(gpkgGeom(g, 32719), `P-${String(i + 1).padStart(4, '0')}`, owners[i % owners.length], round((w * h) / 10000, 2), day, i % 4 === 0 ? 0 : 1, notes)
  }
  const wells = []
  const insertWell = db.prepare('INSERT INTO wells (geom, name, depth_m) VALUES (?, ?, ?)')
  for (let i = 0; i < 12; i++) {
    const g = { type: 'Point', coordinates: [round(500000 + between(0, 21000), 2), round(7500000 + between(0, 15000), 2)] }
    wells.push(g)
    insertWell.run(gpkgGeom(g, 32719), `W-${i + 1}`, round(between(40, 300), 1))
  }
  const pb = bboxOf(polys), wb = bboxOf(wells)
  const contents = db.prepare('INSERT INTO gpkg_contents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  contents.run('parcels', 'features', 'parcels', 'Land parcels', '2026-01-15T00:00:00.000Z', pb[0], pb[1], pb[2], pb[3], 32719)
  contents.run('wells', 'features', 'wells', 'Water wells', '2026-01-15T00:00:00.000Z', wb[0], wb[1], wb[2], wb[3], 32719)
  const cols = db.prepare('INSERT INTO gpkg_geometry_columns VALUES (?, ?, ?, ?, 0, 0)')
  cols.run('parcels', 'geom', 'POLYGON', 32719)
  cols.run('wells', 'geom', 'POINT', 32719)
  db.exec('VACUUM')
  db.close()
  console.log(`samples/parcels_utm19s.gpkg  ${(statSync(file).size / 1024).toFixed(1)} KiB`)
}
