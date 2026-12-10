import { test } from 'node:test'
import assert from 'node:assert/strict'
import { csvSource, parseCsv, sniffDelimiter, csvReader } from '../../src/adapters/readers/csv.js'

test('RFC 4180 parsing: quotes, escaped quotes, newlines in quotes, CRLF, BOM', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n"multi\nline",2\n'), [['a', 'b'], ['x, y', 'say "hi"'], ['multi\nline', '2']])
})

test('delimiter sniffing', () => {
  assert.equal(sniffDelimiter('a;b;c\n1;2,5;3\n'), ';')
  assert.equal(sniffDelimiter('a\tb\n1\t2\n'), '\t')
  assert.equal(sniffDelimiter('a,b\n1,2\n'), ',')
})

test('types: numbers, comma decimals, booleans, timestamps, codes with leading zeros', async () => {
  const src = csvSource('id;code;v;ok;t\n1;007;3,5;true;2026-06-22 15:00:00\n2;012;4;false;2026-06-22T16:00:00Z\n', 'x.csv')
  const rows = await src.readRows(0, 2)
  assert.deepEqual(src.columns.map(c => c.type), ['INT64', 'string', 'DOUBLE', 'BOOLEAN', 'TIMESTAMP'])
  assert.equal(rows[0].code, '007')
  assert.equal(rows[0].v, 3.5)
  assert.equal(rows[0].ok, true)
  assert.equal(rows[0].t.toISOString(), '2026-06-22T15:00:00.000Z')
})

test('lon/lat columns become a point geometry column', async () => {
  const src = csvSource('sensor_id,lon,lat,temp\na,-8.29,41.44,27.2\nb,-8.30,41.45,\n')
  const geo = src.columns.find(c => c.isGeo)
  assert.equal(geo.name, 'geometry')
  const rows = await src.readRows(0, 2)
  assert.deepEqual(rows[0].geometry, { type: 'Point', coordinates: [-8.29, 41.44] })
  assert.equal(rows[1].temp, null)
  assert.deepEqual(src.meta.geometryFrom, ['lon', 'lat'])
})

test('WKT and EWKT geometry columns are parsed, SRID becomes the CRS', async () => {
  const src = csvSource('id,geometry\n1,"SRID=32719;POINT(500000 7400000)"\n2,"SRID=32719;LINESTRING(0 0, 1 1)"\n')
  const geo = src.columns.find(c => c.isGeo)
  assert.equal(geo.crs, 'EPSG:32719')
  assert.equal((await src.readRows(1, 2))[0].geometry.type, 'LineString')
})

test('hex ids are not mistaken for WKB', () => {
  const src = csvSource('sensor_id,v\n796795b5721fe827917f,1\n0101abcdef,2\n')
  assert.equal(src.columns.some(c => c.isGeo), false)
  assert.equal(csvReader.accepts('A.CSV'), true)
})

test('a column empty in its first rows and filled later keeps its values', async () => {
  const lines = ['id,late']
  for (let i = 0; i < 3000; i++) lines.push(`${i},`)
  lines.push('3000,12.5', '3001,n/a', '3002,oops')
  for (let i = 3003; i < 3103; i++) lines.push(`${i},${i / 10}`)
  const src = csvSource(lines.join('\n'))
  assert.equal(src.columns[1].type, 'DOUBLE')
  const rows = await src.readRows(3000, 3003)
  assert.equal(rows[0].late, 12.5)
  assert.equal(rows[1].late, null) // a missing-value marker
  assert.equal(rows[2].late, 'oops') // real junk stays visible
})
