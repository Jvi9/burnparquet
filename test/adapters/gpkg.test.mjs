// GeoPackage through the small SQLite reader: the sample, and SQLite corner cases written by node:sqlite.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gpkgSource, parseGpkgGeometry } from '../../src/adapters/readers/gpkg.js'
import { openSqlite, parseColumns } from '../../src/adapters/readers/sqlite.js'
import { resolveCrs } from '../../src/core/crs.js'
import { toWkb } from '../../src/core/wkt.js'

const sqlite = await import('node:sqlite').catch(() => null)

test('the sample: first feature layer, typed columns, CRS from the WKT definition', async () => {
  const src = gpkgSource(new Uint8Array(readFileSync(new URL('../../samples/parcels_utm19s.gpkg', import.meta.url))))
  assert.equal(src.numRows, 140)
  assert.equal(src.meta.layer, 'parcels')
  assert.deepEqual(src.meta.otherLayers, ['wells (features)'])
  const geom = src.columns.find(c => c.isGeo)
  assert.equal(geom.name, 'geom')
  assert.equal(resolveCrs(geom).code, 'EPSG:32719')
  const rows = await src.readRows(0, 140)
  assert.equal(rows[0].fid, 1, 'INTEGER PRIMARY KEY is the rowid')
  assert.equal(rows[139].fid, 140)
  assert.equal(rows[0].geom.type, 'Polygon')
  assert.ok(rows[0].geom.coordinates[0][0][1] > 7_000_000, 'metres, as stored')
  assert.ok(rows[0].surveyed instanceof Date)
  assert.equal(typeof rows[0].active, 'boolean')
  assert.ok(rows[7].notes.length > 4096, 'a long text read across overflow pages')
  assert.ok(rows[7].notes.startsWith('Boundary dispute.'))
})

test('GeoPackage geometry blobs: envelopes, empty geometries, not a blob', () => {
  const wkb = toWkb({ type: 'Point', coordinates: [1, 2] })
  for (const [flags, env] of [[0b0001, 0], [0b0011, 32], [0b0101, 48], [0b1001, 64]]) {
    const blob = new Uint8Array(8 + env + wkb.length)
    blob.set([0x47, 0x50, 0, flags]); blob.set(wkb, 8 + env)
    assert.deepEqual(parseGpkgGeometry(blob), { type: 'Point', coordinates: [1, 2] }, `envelope ${env}`)
  }
  assert.equal(parseGpkgGeometry(new Uint8Array([0x47, 0x50, 0, 0b10001, 0, 0, 0, 0])), null, 'empty flag')
  assert.equal(parseGpkgGeometry('POINT (1 2)'), null)
})

test('CREATE TABLE columns: quoting, types with commas, constraints', () => {
  const cols = parseColumns('CREATE TABLE "t" ("a b" INTEGER PRIMARY KEY, `c` DECIMAL(10, 2) NOT NULL, [d] TEXT, e, CONSTRAINT pk UNIQUE (c), CHECK (c > 0))')
  assert.deepEqual(cols, [
    { name: 'a b', type: 'INTEGER', rowid: true },
    { name: 'c', type: 'DECIMAL', rowid: false },
    { name: 'd', type: 'TEXT', rowid: false },
    { name: 'e', type: '', rowid: false },
  ])
})

test('SQLite corner cases: deep B-trees, UTF-16, big integers, unknown CRS', { skip: !sqlite && 'needs node:sqlite (Node 22.5+)' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bp-gpkg-'))
  try {
    const path = join(dir, 'x.gpkg')
    const db = new sqlite.DatabaseSync(path)
    db.exec(`PRAGMA page_size = 512; PRAGMA encoding = 'UTF-16le';
      CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, srs_id INTEGER);
      CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER);
      CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT, srs_id INTEGER PRIMARY KEY, organization TEXT, organization_coordsys_id INTEGER, definition TEXT);
      CREATE TABLE skipme (k TEXT PRIMARY KEY, v) WITHOUT ROWID;
      CREATE TABLE pts (id INTEGER PRIMARY KEY, g POINT, name TEXT, big INTEGER, small INTEGER, x REAL);
      INSERT INTO gpkg_contents VALUES ('pts', 'features', -1);
      INSERT INTO gpkg_geometry_columns VALUES ('pts', 'g', 'POINT', -1);`)
    const ins = db.prepare('INSERT INTO pts (g, name, big, small, x) VALUES (?, ?, ?, ?, ?)')
    db.exec('BEGIN')
    for (let i = 0; i < 3000; i++) {
      const wkb = toWkb({ type: 'Point', coordinates: [i * 10, -i] })
      const blob = new Uint8Array(8 + wkb.length)
      blob.set([0x47, 0x50, 0, 1, 0xff, 0xff, 0xff, 0xff]); blob.set(wkb, 8)
      ins.run(blob, `Ñandú ${i} ✓`, i === 1 ? 2 ** 40 + 7 : i === 2 ? 9007199254740993n : i, -i * 1000, i / 3)
    }
    db.exec('COMMIT')
    db.close()
    const bytes = new Uint8Array(readFileSync(path))
    assert.equal(openSqlite(bytes).tables.some(t => t.name === 'skipme'), false, 'WITHOUT ROWID tables are skipped')
    const src = gpkgSource(bytes)
    assert.equal(src.numRows, 3000)
    assert.deepEqual(resolveCrs(src.columns.find(c => c.isGeo)).unknown, true)
    return src.readRows(0, 3000).then(rows => {
      assert.equal(rows[2999].id, 3000)
      assert.equal(rows[2999].name, 'Ñandú 2999 ✓')
      assert.equal(rows[1].big, 2 ** 40 + 7)
      assert.equal(rows[2].big, '9007199254740993', 'beyond 2^53 stays exact as text')
      assert.equal(rows[2999].small, -2999000)
      assert.deepEqual(rows[2999].g.coordinates, [29990, -2999])
      assert.equal(rows[3].x, 1)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('not a GeoPackage: a readable error', () => {
  assert.throws(() => gpkgSource(new Uint8Array(200)), /not a SQLite/)
})
