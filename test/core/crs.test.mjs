import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCrsText } from '../../src/core/crs.js'

test('parseCrsText: codes, UTM zones, proj4, WKT and PROJJSON typed by hand', () => {
  assert.equal(parseCrsText('EPSG:32719').code, 'EPSG:32719')
  assert.equal(parseCrsText(' 32719 ').code, 'EPSG:32719')
  assert.equal(parseCrsText('epsg 3857').code, 'EPSG:3857')
  assert.equal(parseCrsText('EPSG::2154').code, 'EPSG:2154')
  assert.equal(parseCrsText('4326').geographic, true)
  assert.equal(parseCrsText('OGC:CRS84').geographic, true)
  assert.equal(parseCrsText('UTM 19S').code, 'EPSG:32719')
  assert.equal(parseCrsText('utm zone 18n').code, 'EPSG:32618')
  assert.equal(parseCrsText('WGS 84 / UTM 33N').code, 'EPSG:32633')
  assert.throws(() => parseCrsText('UTM 61N'), /1 to 60/)

  const p = parseCrsText('+proj=utm +zone=19 +south +datum=WGS84 +units=m +no_defs')
  assert.equal(p.geographic, false)
  assert.match(String(p.def), /^\+proj=utm/)
  assert.equal(parseCrsText('+proj=longlat +datum=WGS84').geographic, true)
  assert.throws(() => parseCrsText('+zone=19'), /\+proj/)

  const wkt = parseCrsText('PROJCS["WGS_1984_UTM_Zone_19S",GEOGCS["GCS_WGS_1984"],PROJECTION["Transverse_Mercator"]]')
  assert.equal(wkt.code, 'EPSG:32719')
  const pj = parseCrsText(JSON.stringify({ type: 'GeographicCRS', name: 'WGS 84', id: { authority: 'EPSG', code: 4326 } }))
  assert.equal(pj.geographic, true)
  assert.throws(() => parseCrsText('{nope'), /PROJJSON/)

  assert.throws(() => parseCrsText(''), /EPSG code/)
  assert.throws(() => parseCrsText('somewhere'), /Not a CRS/)
})
