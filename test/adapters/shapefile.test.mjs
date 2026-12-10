import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shapefileReader, shapefileSource, polygonFromRings, listZip } from '../../src/adapters/readers/shapefile.js'
import { ndjsonReader, parseNdjson } from '../../src/adapters/readers/ndjson.js'
import { resolveCrs } from '../../src/core/crs.js'
import { writeShp, writeDbf, square, makeZip } from '../helpers/shapefile-writer.mjs'

const asFile = (bytes, name) => new File([bytes], name)

// ---- tests -----------------------------------------------------------------------------

test('polygon rings: clockwise outer rings, counter-clockwise holes, rewound for GeoJSON', () => {
  const g = polygonFromRings([square(0, 0, 10, true), square(2, 2, 2, false), square(20, 0, 5, true)])
  assert.equal(g.type, 'MultiPolygon')
  assert.equal(g.coordinates.length, 2)
  assert.equal(g.coordinates[0].length, 2, 'the hole stays with its outer ring')
  const area = r => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + (p[0] * q[1] - q[0] * p[1]) }, 0)
  assert.ok(area(g.coordinates[0][0]) > 0, 'outer ring counter-clockwise')
  assert.ok(area(g.coordinates[0][1]) < 0, 'hole clockwise')
})

test('a .shp with .dbf and .prj: attributes, geometry and the CRS from the WKT', async () => {
  const shp = writeShp(5, [[square(350000, 7400000, 1000, true)], [square(360000, 7400000, 500, true)]])
  const dbf = writeDbf(
    [{ name: 'name', type: 'C', length: 16 }, { name: 'area_ha', type: 'N', length: 8, decimals: 2 }, { name: 'ok', type: 'L', length: 1 }, { name: 'since', type: 'D', length: 8 }],
    [{ name: 'Campo Ñandú', area_ha: '100.50', ok: 'T', since: '20240131' }, { name: 'B', area_ha: '', ok: '?', since: '' }],
  )
  const prj = 'PROJCS["WGS_1984_UTM_Zone_19S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-69.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]'
  const files = { dbf: asFile(dbf, 'fields.dbf'), prj: asFile(prj, 'fields.prj') }
  assert.ok(shapefileReader.accepts('fields.SHP'))
  const src = await shapefileReader.open(asFile(shp, 'fields.shp'), { sibling: async ext => files[ext] ?? null })
  assert.equal(src.numRows, 2)
  const rows = await src.readRows(0, 2)
  assert.deepEqual(rows[0].name, 'Campo Ñandú')
  assert.equal(rows[0].area_ha, 100.5)
  assert.equal(rows[0].ok, true)
  assert.equal(rows[0].since.toISOString().slice(0, 10), '2024-01-31')
  assert.equal(rows[1].area_ha, null)
  assert.equal(rows[1].ok, null)
  assert.equal(rows[0].geometry.type, 'Polygon')
  const geo = src.columns.find(c => c.isGeo)
  assert.equal(resolveCrs(geo).code, 'EPSG:32719')
})

test('a .shp alone: lon/lat when the extent fits, unknown CRS otherwise', async () => {
  const lonlat = shapefileSource({ shp: writeShp(1, [[-70.4, -23.6], [-70.1, -23.2]]) })
  assert.equal(lonlat.numRows, 2)
  assert.equal(resolveCrs(lonlat.columns.find(c => c.isGeo)).code, 'OGC:CRS84')
  assert.deepEqual(lonlat.meta.missing, ['dbf', 'prj'])
  const metres = shapefileSource({ shp: writeShp(1, [[350000, 7400000]]) })
  assert.equal(resolveCrs(metres.columns.find(c => c.isGeo)).unknown, true)
})

test('deleted dbf records are skipped and latin-1 text is decoded', () => {
  const latin1 = s => Uint8Array.from(s, ch => ch.charCodeAt(0))
  const dbf = writeDbf([{ name: 'name', type: 'C', length: 8 }], [{ name: 'Peñón' }, { name: 'gone', deleted: true }], latin1)
  const src = shapefileSource({ shp: writeShp(1, [[1, 1]]), dbf })
  return src.readRows(0, 1).then(rows => assert.equal(rows[0].name, 'Peñón'))
})

test('a zipped shapefile (stored and deflated entries)', async () => {
  const shp = writeShp(1, [[-70, -23]])
  const dbf = writeDbf([{ name: 'id', type: 'N', length: 4 }], [{ id: 7 }])
  const deflate = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
  const entries = [
    { name: 'data/pts.shp', data: shp, method: 0 },
    { name: 'data/pts.dbf', data: await deflate(dbf), method: 8, size: dbf.length },
  ]
  const zip = makeZip(entries)
  assert.deepEqual(listZip(zip).map(e => e.name), ['data/pts.shp', 'data/pts.dbf'])
  const src = await shapefileReader.open(asFile(zip, 'pts.zip'))
  const rows = await src.readRows(0, 1)
  assert.equal(rows[0].id, 7)
  assert.deepEqual(rows[0].geometry, { type: 'Point', coordinates: [-70, -23] })
  await assert.rejects(shapefileReader.open(asFile(makeZip([{ name: 'a.txt', data: new Uint8Array(3), method: 0 }]), 'x.zip')), /no \.shp/)
})

test('NDJSON: objects per line, GeoJSON features become geometry rows, bad lines are reported', async () => {
  assert.ok(ndjsonReader.accepts('a.jsonl') && ndjsonReader.accepts('b.geojsonl') && !ndjsonReader.accepts('c.json'))
  const rows = parseNdjson('{"a":1}\n\n{"a":2,"b":"x"}\r\n')
  assert.deepEqual(rows, [{ a: 1 }, { a: 2, b: 'x' }])
  const src = await ndjsonReader.open(new File(['\u001e{"type":"Feature","properties":{"n":1},"geometry":{"type":"Point","coordinates":[1,2]}}\n'], 'f.geojsonl'))
  assert.ok(src.columns.find(c => c.name === 'geometry').isGeo)
  assert.throws(() => parseNdjson('{"a":1}\nnope'), /Line 2/)
})

test('unknown CRS: drawn in its own coordinates (local frame), not exported as lon/lat', async () => {
  const { createApp } = await import('../../src/core/app.js')
  const { createProj4Projection } = await import('../../src/adapters/projection/proj4.js')
  const { exportTable } = await import('../../src/core/export.js')
  const app = createApp({ readers: [shapefileReader], projection: createProj4Projection({ fetchDefinition: async () => null }) })
  const shp = writeShp(1, [[350000, 7400000], [351000, 7400500], [350500, 7402000]])
  await app.openEntry({ path: 'wells.shp', getFile: async () => asFile(shp, 'wells.shp'), sibling: async () => null })
  const s = app.store.get()
  assert.equal(s.geo.local, true)
  assert.equal(s.geo.features.length, 3)
  assert.match(s.geo.note, /own coordinates/)
  const [x, y] = s.geo.features[1].geometry.coordinates
  assert.ok(Math.abs(x) <= 1 && Math.abs(y) <= 1, `inside the 2-degree frame: ${x}, ${y}`)
  // Shapes keep their proportions: 1000 m east and 500 m north stay 2:1.
  const [x0, y0] = s.geo.features[0].geometry.coordinates
  assert.ok(Math.abs((x - x0) / (y - y0) - 2) < 1e-9)
  // The row still reads its own coordinates, and export does not call the frame lon/lat.
  assert.deepEqual(s.rows[1].geometry.coordinates.slice(0, 2), [351000, 7400500])
  assert.equal(exportTable(s).lonlat, null)
})

test('repair the CRS: a .shp without .prj placed with UTM 19S, remembered per file, then reset', async () => {
  const { createApp } = await import('../../src/core/app.js')
  const { createProj4Projection } = await import('../../src/adapters/projection/proj4.js')
  const { exportTable } = await import('../../src/core/export.js')
  const saved = new Map()
  const prefs = { get: k => saved.get(k) ?? null, set: (k, v) => saved.set(k, v) }
  const lookups = []
  const projection = createProj4Projection({ fetchDefinition: async code => { lookups.push(code); return null } })
  const app = createApp({ readers: [shapefileReader], projection, prefs })
  const shp = writeShp(1, [[350000, 7400000], [351000, 7400500], [350500, 7402000]])
  const open = () => app.openEntry({ path: 'wells.shp', getFile: async () => asFile(shp, 'wells.shp'), sibling: async () => null })
  await open()
  assert.equal(app.store.get().geo.local, true)
  app.setBbox([-1, -1, 1, 1], true)
  const seen = []
  app.store.subscribe((_, changes) => seen.push([...changes]))

  // Errors come back as a message and change nothing.
  assert.match((await app.setCrs('not a crs')).message, /Not a CRS/)
  assert.match((await app.setCrs('EPSG:2154')).message, /epsg\.io/)
  assert.deepEqual(lookups, ['EPSG:2154'])
  assert.equal(app.store.get().geo.local, true)

  assert.equal(await app.setCrs('UTM 19S'), null)
  let s = app.store.get()
  assert.equal(s.geo.local, false)
  assert.equal(s.geo.note, null)
  assert.equal(s.geo.crs.code, 'EPSG:32719')
  assert.equal(s.geo.override.text, 'UTM 19S')
  assert.equal(s.geo.fileCrs.unknown, true)
  assert.ok(seen.at(-1).includes('geo'))
  assert.equal(s.bbox, null, 'a bbox drawn in the old frame is cleared')
  assert.equal(s.view.length, 3)
  const [lon, lat] = s.geo.features[0].geometry.coordinates
  assert.ok(lon > -71 && lon < -70 && lat > -24 && lat < -23, `northern Chile: ${lon}, ${lat}`)
  // Rows still read the file's coordinates; export now has real lon/lat.
  assert.deepEqual(s.rows[1].geometry.coordinates.slice(0, 2), [351000, 7400500])
  assert.notEqual(exportTable(s).lonlat, null)
  assert.equal(saved.get('crs:wells.shp:3'), 'UTM 19S')

  // Opening the file again uses the remembered CRS, also after loading more rows.
  await open()
  s = app.store.get()
  assert.equal(s.geo.crs.code, 'EPSG:32719')
  assert.equal(s.geo.local, false)

  // Reset: back to the file's own (unknown → local frame), and forgotten.
  assert.equal(await app.setCrs(null), null)
  s = app.store.get()
  assert.equal(s.geo.local, true)
  assert.equal(s.geo.override, null)
  assert.deepEqual(s.rows[1].geometry.coordinates.slice(0, 2), [351000, 7400500])
  assert.equal(saved.get('crs:wells.shp:3'), '')
  await open()
  assert.equal(app.store.get().geo.local, true)
})
