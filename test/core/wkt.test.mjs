import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toWkt, toWkbHex } from '../../src/core/wkt.js'

test('WKT for every geometry type, with rounding and Z', () => {
  assert.equal(toWkt({ type: 'Point', coordinates: [1, 2] }), 'POINT (1 2)')
  assert.equal(toWkt({ type: 'Point', coordinates: [1.23456789, 2, 3] }, 3), 'POINT Z (1.235 2 3)')
  assert.equal(toWkt({ type: 'LineString', coordinates: [[0, 0], [1, 1]] }), 'LINESTRING (0 0, 1 1)')
  assert.equal(toWkt({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }), 'POLYGON ((0 0, 1 0, 1 1, 0 0))')
  assert.equal(toWkt({ type: 'MultiPoint', coordinates: [[0, 0], [1, 1]] }), 'MULTIPOINT ((0 0), (1 1))')
  assert.equal(toWkt({ type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [0, 0]]]] }), 'MULTIPOLYGON (((0 0, 1 0, 0 0)))')
  assert.equal(toWkt({ type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2] }] }), 'GEOMETRYCOLLECTION (POINT (1 2))')
  assert.equal(toWkt({ type: 'LineString', coordinates: [] }), 'LINESTRING EMPTY')
})

test('WKB is ISO little-endian (checked against PostGIS output)', () => {
  // SELECT ST_AsBinary('POINT(1 2)'::geometry, 'NDR')
  assert.equal(toWkbHex({ type: 'Point', coordinates: [1, 2] }), '0101000000000000000000F03F0000000000000040')
  // SELECT ST_AsBinary('LINESTRING(0 0,1 1)'::geometry, 'NDR')
  assert.equal(toWkbHex({ type: 'LineString', coordinates: [[0, 0], [1, 1]] }),
    '010200000002000000' + '0'.repeat(32) + '000000000000F03F000000000000F03F')
  // ISO Z: type 1001
  assert.ok(toWkbHex({ type: 'Point', coordinates: [1, 2, 3] }).startsWith('01E9030000'))
})
