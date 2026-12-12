// Browser checks of the single-file build, opened from file:// like the desktop icon does.
// Run with `npm run e2e` (builds first). Local only: needs `npx playwright install chromium` once.
// On a bare Linux/WSL without the browser's system libraries, point LD_LIBRARY_PATH at them.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { writeShp, writeDbf, square } from '../helpers/shapefile-writer.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const URL = pathToFileURL(resolve(ROOT, 'dist/burnparquet.html')).href
const sample = name => resolve(ROOT, 'samples', name)

let browser, page
const errors = []
const state = expr => page.evaluate(expr)

before(async () => {
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] })
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })).newPage()
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))
  await page.goto(URL)
})
after(() => browser?.close())

async function open(name) {
  await page.setInputFiles('#fileInput', sample(name))
  await page.waitForFunction(n => window.burnparquet.state.file?.name === n && window.burnparquet.state.status !== 'loading', name)
}

test('the embedded samples are offered and open from file://', async () => {
  await page.click('#welcome .try-samples')
  await page.waitForSelector('#viewer:not([hidden])', { timeout: 15000 })
  const files = await page.$$eval('#fileTree button.file', bs => bs.map(b => b.dataset.path))
  assert.ok(files.length >= 5, `samples listed: ${files}`)
  assert.ok(files.some(f => f.endsWith('wells_points_wgs84.parquet')))
})

test('a projected GeoParquet lands on the map with cursor coordinates', async () => {
  await open('concessions_polygons_utm19s.parquet')
  await page.waitForSelector('#panel-map:not([hidden])', { timeout: 20000 })
  await page.waitForFunction(() => window.burnparquet.state.geo?.features?.length === 105)
  await page.waitForTimeout(1500)
  const box = await page.locator('#map').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(300)
  const coords = await page.textContent('#cursorCoords')
  assert.match(coords, /-68\.\d+, -23\.\d+/)
  assert.match(coords, /EPSG:32719/)
})

test('a typed bbox filters rows and the chip shows the count', async () => {
  await state(() => window.burnparquet.app.setBbox([-68.76, -23.03, -68.63, -22.94], true))
  const view = await state(() => window.burnparquet.state.view.length)
  assert.ok(view > 0 && view < 105, `view ${view}`)
  await state(() => window.burnparquet.app.setBbox(null))
  assert.equal(await state(() => window.burnparquet.state.view.length), 105)
})

test('the table peek under the map shows the first rows, selects, hides and opens the table', async () => {
  assert.equal(await page.isVisible('#peekPanel'), true)
  assert.equal(await page.locator('#peekBody tbody tr').count(), 5)
  assert.match(await page.textContent('#peekCount'), /First 5 of 105 rows/)
  if (process.env.PEEK_SHOT) await page.screenshot({ path: process.env.PEEK_SHOT })
  await page.click('#peekBody tbody tr:nth-child(2)')
  assert.equal(await state(() => window.burnparquet.state.selection?.rid), 1)
  assert.match(await page.getAttribute('#peekBody tbody tr:nth-child(2)', 'class'), /selected/)
  const short = (await page.locator('#map').boundingBox()).height
  await page.click('#peekToggle')
  assert.equal(await page.isVisible('#peekPanel'), false)
  assert.ok((await page.locator('#map').boundingBox()).height > short)
  await page.click('#peekToggle')
  await page.click('#peekOpenTable')
  assert.equal(await page.isVisible('#panel-table'), true)
  await page.click('.tabs button[data-tab="map"]')
  await state(() => window.burnparquet.app.select(null))
})

test('selecting a table row selects it on the map and in the record panel', async () => {
  await page.click('.tabs button[data-tab="table"]')
  await page.click('#tableContainer tbody tr:nth-child(40)')
  assert.equal(await state(() => window.burnparquet.state.selection?.rid), 39)
  assert.match(await page.textContent('#recordTitle'), /Row 40/)
  await page.click('.tabs button[data-tab="map"]')
  await state(() => window.burnparquet.app.select(null))
  await page.waitForTimeout(1500)
  const box = await page.locator('#map').boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(500)
  assert.equal(await state(() => window.burnparquet.state.selection?.rid), 39)
})

test('the selected feature copies as WKT and WKB, in WGS84 or the file CRS', async () => {
  await page.waitForSelector('#featurePanel:not([hidden])')
  assert.match(await page.textContent('#featureTitle'), /Row 40/)
  await page.click('#featureCopyWkt')
  await page.waitForTimeout(200)
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^(MULTI)?POLYGON \(\(\(?-68\.\d+ -2\d\.\d+/)
  await page.selectOption('#featureCrs', 'native')
  await page.click('#featureCopyWkt')
  await page.waitForTimeout(200)
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^(MULTI)?POLYGON \(\(\(?\d{6}(\.\d+)? \d{7}/)
  await page.click('#featureCopyWkb')
  await page.waitForTimeout(200)
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^01(03|06)000000[0-9A-F]+$/)
  await page.click('#featureClose')
  assert.equal(await state(() => window.burnparquet.state.selection), null)
})

test('colour by a value uses a multi-hue ramp', async () => {
  await open('wells_points_wgs84.parquet')
  await page.click('.tabs button[data-tab="map"]')
  await page.waitForTimeout(1500)
  const col = await page.$eval('#colorBySelect', s => [...s.options].map(o => o.value).find(v => v))
  await page.selectOption('#colorBySelect', col)
  await page.waitForSelector('#mapLegend:not([hidden])')
  const bg = await page.$eval('.legend-ramp', d => d.style.background)
  assert.ok((bg.match(/rgb\(/g) ?? []).length >= 3, bg)
})

test('long-format telemetry is pivoted and charted', async () => {
  await open('telemetry_long.parquet')
  assert.equal(await state(() => window.burnparquet.state.rows.length), 720)
  await page.click('.tabs button[data-tab="charts"]')
  await page.waitForSelector('#panel-charts canvas')
})

test('WKT and EWKT pasted on the map are drawn, listed and removed', async () => {
  await open('concessions_polygons_utm19s.parquet')
  await page.click('.tabs button[data-tab="map"]')
  await page.fill('#pasteInput', 'POLYGON((-68.7 -23.0, -68.6 -23.0, -68.6 -22.9, -68.7 -23.0))')
  await page.click('#pasteBar button[type=submit]')
  await page.waitForSelector('#pasteList:not([hidden])')
  assert.equal(await page.locator('#pasteList .paste-chip').count(), 1)
  // an EWKT in the file's CRS (UTM 19S) is reprojected; a line that is not WKT is reported, not drawn
  await page.fill('#pasteInput', 'SRID=32719;POINT(530000 7460000)')
  await page.click('#pasteBar button[type=submit]')
  assert.equal(await page.locator('#pasteList .paste-chip').count(), 2)
  assert.equal(await page.inputValue('#pasteInput'), '')
  await page.click('#pasteList button[data-clear]')
  assert.equal(await page.isVisible('#pasteList'), false)
})

test('multi-item GeoParquet: one line per item, one point per item, items listed', async () => {
  await open('soil_sensors_multi.parquet')
  await page.click('.tabs button[data-tab="map"]')
  await page.waitForSelector('#mapItemNote:not([hidden])')
  assert.match(await page.textContent('#mapItemNote'), /^6 items by sensor_id · each shown at its latest position/)
  assert.equal(await page.$eval('#colorBySelect', s => s.value), '\u0001item')
  await page.click('.tabs button[data-tab="charts"]')
  await page.waitForSelector('#itemBar:not([hidden])')
  assert.equal(await page.locator('#itemBar .item-chip').count(), 6)
  await page.click('#itemBar .item-chip >> nth=0')
  assert.match(await page.textContent('#itemBar .item-bar-title'), /^5 of 6 items/)
  await page.click('.tabs button[data-tab="overview"]')
  assert.equal(await page.locator('#itemsBox tbody tr').count(), 6)
  assert.match(await page.textContent('#ovHeadline'), /6 items/)
  assert.equal(await page.isVisible('#columnsTable'), false, 'every-column table starts folded')
  await page.click('#columnsBox > summary')
  assert.ok(await page.locator('#columnsTable tbody tr').count() > 5)
})

test('"Items by" can be changed and is remembered for the file', async () => {
  await page.selectOption('#itemsBy', '')
  assert.equal(await state(() => window.burnparquet.state.shape.kind), 'single-series')
  await open('station.json')
  await open('soil_sensors_multi.parquet')
  assert.equal(await state(() => window.burnparquet.state.shape.itemCol), null)
  await page.click('.tabs button[data-tab="overview"]')
  await page.selectOption('#itemsBy', '*auto*')
  assert.equal(await state(() => window.burnparquet.state.shape.itemCol), 'sensor_id')
})

test('CSV with lon/lat opens on the map with its items', async () => {
  await open('river_gauges_daily.csv')
  assert.equal(await state(() => window.burnparquet.state.geo.features.length), 5)
  assert.equal(await state(() => window.burnparquet.state.shape.itemCol), 'gauge_id')
})

test('dropping files on the window opens the first one', async () => {
  const { readFileSync } = await import('node:fs')
  const csv = readFileSync(sample('river_gauges_daily.csv')).toString('base64')
  const json = readFileSync(sample('station.json')).toString('base64')
  const dt = await page.evaluateHandle(([a, b]) => {
    const dt = new DataTransfer()
    const file = (b64, name) => new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name)
    dt.items.add(file(a, 'dropped_gauges.csv'))
    dt.items.add(file(b, 'dropped_station.json'))
    return dt
  }, [csv, json])
  for (const type of ['dragenter', 'dragover']) await page.dispatchEvent('main', type, { dataTransfer: dt })
  assert.equal(await page.isVisible('#dropOverlay'), true)
  await page.dispatchEvent('main', 'drop', { dataTransfer: dt })
  await page.waitForFunction(() => window.burnparquet.state.file?.name === 'dropped_gauges.csv' && window.burnparquet.state.status === 'ready')
  assert.equal(await page.isVisible('#dropOverlay'), false)
  assert.equal(await page.locator('#fileTree button.file').count(), 2)
})

test('a shapefile with its .dbf and .prj opens on the map, reprojected', async () => {
  const shp = writeShp(5, [[square(530000, 7460000, 2000, true)], [square(540000, 7460000, 1000, true)]])
  const dbf = writeDbf([{ name: 'name', type: 'C', length: 10 }], [{ name: 'North' }, { name: 'South' }])
  const prj = 'PROJCS["WGS_1984_UTM_Zone_19S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-69.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]'
  await page.setInputFiles('#fileInput', [
    { name: 'fields.shp', mimeType: 'application/octet-stream', buffer: Buffer.from(shp) },
    { name: 'fields.dbf', mimeType: 'application/octet-stream', buffer: Buffer.from(dbf) },
    { name: 'fields.prj', mimeType: 'text/plain', buffer: Buffer.from(prj) },
  ])
  await page.waitForFunction(() => window.burnparquet.state.file?.name === 'fields.shp' && window.burnparquet.state.status === 'ready')
  assert.equal(await state(() => window.burnparquet.state.geo.crs.code), 'EPSG:32719')
  assert.equal(await state(() => window.burnparquet.state.geo.features.length), 2)
  assert.equal(await state(() => window.burnparquet.state.rows[0].name), 'North')
  const lon = await state(() => window.burnparquet.state.geo.extent[0])
  assert.ok(lon > -69 && lon < -68, `lon ${lon}`)
})

test('a shapefile without .prj is drawn in its own coordinates on a blank map', async () => {
  const shp = writeShp(5, [[square(350000, 7400000, 800, true)], [square(352000, 7401000, 1200, true)]])
  await page.setInputFiles('#fileInput', [{ name: 'parcels.shp', mimeType: 'application/octet-stream', buffer: Buffer.from(shp) }])
  await page.waitForFunction(() => window.burnparquet.state.file?.name === 'parcels.shp' && window.burnparquet.state.status === 'ready')
  assert.equal(await state(() => window.burnparquet.state.geo.local), true)
  await page.click('#tab-map')
  await page.waitForTimeout(1200)
  assert.equal(await page.inputValue('#basemapSelect'), 'blank')
  assert.equal(await page.isDisabled('#basemapSelect'), true)
  const box = await page.locator('#map').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(200)
  assert.match(await page.textContent('#cursorCoords'), /^35\d{4}\.\d+, 740\d{4}\.\d+ {2}\(file coordinates\)/)
  assert.match(await page.textContent('#mapNote .note-action'), /Set coordinate system/)
  await page.click('#mapNote .note-close')
  assert.equal(await page.isHidden('#mapNote'), true)
})

test('repair the CRS: UTM 19S from the CRS card places the file on Earth, and resets', async () => {
  await page.click('#crsToggle')
  assert.equal(await page.isVisible('#crsForm'), true)
  assert.match(await page.textContent('#crsNow'), /file coordinates/)
  await page.fill('#crsInput', 'nonsense')
  await page.press('#crsInput', 'Enter')
  assert.match(await page.textContent('#crsError'), /Not a CRS/)
  await page.fill('#crsUtmZone', '19')
  await page.selectOption('#crsUtmHemi', 'S')
  await page.click('#crsUtmUse')
  await page.waitForFunction(() => window.burnparquet.state.geo.local === false)
  assert.equal(await page.isHidden('#crsForm'), true)
  assert.equal(await state(() => window.burnparquet.state.geo.crs.code), 'EPSG:32719')
  assert.equal(await page.isDisabled('#basemapSelect'), false)
  assert.notEqual(await page.inputValue('#basemapSelect'), 'blank')
  assert.match(await page.textContent('#fileBadges'), /EPSG:32719 \(set by you\)/)
  const lon = await state(() => window.burnparquet.state.geo.extent[0])
  assert.ok(lon > -71 && lon < -70, `lon ${lon}`)
  await page.click('#crsToggle')
  await page.click('#crsReset')
  await page.waitForFunction(() => window.burnparquet.state.geo.local === true)
  assert.equal(await page.inputValue('#basemapSelect'), 'blank')
})

test('a GeoPackage opens its first layer on the map, with its CRS from gpkg_spatial_ref_sys', async () => {
  await open('parcels_utm19s.gpkg')
  assert.equal(await state(() => window.burnparquet.state.status), 'ready')
  assert.equal(await state(() => window.burnparquet.state.source.meta.layer), 'parcels')
  assert.equal(await state(() => window.burnparquet.state.geo.crs.code), 'EPSG:32719')
  assert.equal(await state(() => window.burnparquet.state.geo.features.length), 140)
  assert.equal(await state(() => window.burnparquet.state.geo.local), false)
  await page.click('#tab-overview')
  assert.match(await page.textContent('#panel-overview'), /Other layers \(not shown\)/)
})

test('a typed filter narrows the rows; a typo says which column is unknown', async () => {
  await open('soil_sensors_multi.parquet')
  await page.fill('#filterInput', 'battery > 3.6 and temperatur > 20')
  await page.press('#filterInput', 'Enter')
  assert.match(await page.textContent('#filterError'), /temperatur/)
  await page.fill('#filterInput', 'battery > 3.6')
  await page.press('#filterInput', 'Enter')
  const view = await state(() => window.burnparquet.state.view.length)
  assert.ok(view > 0 && view < 961, `view ${view}`)
  assert.match(await page.textContent('#filterChips'), /battery > 3\.6/)
})

test('export saves the filtered rows as Parquet that opens again', async () => {
  const view = await state(() => window.burnparquet.state.view.length)
  await page.click('#exportMenu summary')
  await page.waitForSelector('#exportList button', { timeout: 5000 })
  const labels = await page.$$eval('#exportList button b', bs => bs.map(b => b.textContent))
  assert.deepEqual(labels, ['CSV', 'GeoJSON', 'Parquet'])
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportList button[data-export="parquet"]')])
  assert.equal(download.suggestedFilename(), 'soil_sensors_multi-filtered.parquet')
  const path = await download.path()
  const { openParquet } = await import('../../src/adapters/readers/parquet.js')
  const src = await openParquet(new Blob([readFileSync(path)]))
  assert.equal(src.numRows, view)
  await page.click('#filterChips button[data-clear="text"]')
})

test('Burn parquet normalises the whole file into <stem>_burned.parquet with its CRS', async () => {
  await open('concessions_polygons_utm19s.parquet')
  await page.click('#burnMenu summary')
  await page.waitForSelector('#burnGo')
  assert.match(await page.textContent('#burnCard'), /all 105 rows/)
  if (process.env.BURN_SHOT) await page.screenshot({ path: `${process.env.BURN_SHOT}-intro.png` })
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#burnGo')])
  assert.equal(download.suggestedFilename(), 'concessions_polygons_utm19s_burned.parquet')
  const { openParquet } = await import('../../src/adapters/readers/parquet.js')
  const src = await openParquet(new Blob([readFileSync(await download.path())]))
  assert.equal(src.numRows, 105)
  assert.equal(src.meta.geoMeta.columns.geometry.crs.id.code, 32719)
  assert.ok(JSON.parse(src.meta.kv.geostriker).steps.length > 2)
  await page.waitForSelector('#burnCard h4:has-text("Burned")')
  if (process.env.BURN_SHOT) await page.screenshot({ path: `${process.env.BURN_SHOT}-done.png` })
  await page.click('#fileTitle')
  await open('soil_sensors_multi.parquet') // the next test expects this file
})

test('data checks and the By period tab', async () => {
  await page.click('#tab-overview')
  assert.match(await page.textContent('#checksBox'), /Pulse-0005 stopped reporting/)
  await page.click('#tab-summary')
  await page.waitForSelector('.sum-table tbody tr')
  assert.match(await page.textContent('.sum-controls'), /Automatic \(day\)/)
  const rows = await page.$$eval('.sum-table tbody tr', trs => trs.length)
  assert.ok(rows >= 6 * 7, `rows ${rows}`)
})

test('a Parquet file opens from a web address with range requests', async () => {
  const bytes = readFileSync(sample('wells_points_wgs84.parquet'))
  const seen = []
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'access-control-expose-headers': 'content-range, content-length, accept-ranges' }
  await page.route('https://data.example/**', route => {
    const req = route.request()
    const range = req.headers().range
    seen.push(`${req.method()} ${range ?? ''}`.trim())
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { ...cors, 'content-length': String(bytes.length), 'accept-ranges': 'bytes' } })
    if (range) {
      const [a, b] = range.slice(6).split('-').map(Number)
      return route.fulfill({ status: 206, headers: { ...cors, 'content-range': `bytes ${a}-${b}/${bytes.length}` }, body: bytes.subarray(a, b + 1) })
    }
    return route.fulfill({ status: 200, headers: cors, body: bytes })
  })
  await page.fill('#urlForm input', 'https://data.example/files/wells_points_wgs84.parquet')
  await page.press('#urlForm input', 'Enter')
  await page.waitForFunction(() => window.burnparquet.state.file?.name === 'wells_points_wgs84.parquet' && window.burnparquet.state.status === 'ready', null, { timeout: 15000 })
  assert.equal(await state(() => window.burnparquet.state.rows.length), 1500)
  assert.ok(seen.some(s => s.startsWith('GET bytes=')), seen.join(' | '))
  assert.ok(!seen.includes('GET'), 'never the whole file')
  await page.unroute('https://data.example/**')
})

test('the time slider replays moving items with their tracks', async () => {
  await open('buoys_drifting.parquet')
  await page.click('#tab-map')
  await page.waitForSelector('#replayBar:not([hidden])')
  assert.equal(await page.textContent('#replayTime'), 'latest reading of each item')
  await page.locator('#replaySlider').fill('10')
  await page.waitForTimeout(300)
  assert.equal(await page.textContent('#replayTime'), '2026-03-10 20:00:00Z')
  const counts = await page.evaluate(() => {
    const m = document.querySelector('#map')
    return { replaying: m.closest('.panel').classList.contains('replaying') }
  })
  assert.equal(counts.replaying, true)
  await page.click('#replayLatest')
  assert.equal(await page.textContent('#replayTime'), 'latest reading of each item')
})

test('rows are stored by column', async () => {
  const kinds = await state(() => {
    const r = window.burnparquet.state.rows[0]
    const sym = Object.getOwnPropertySymbols(Object.getPrototypeOf(r)).find(s => String(s) === 'Symbol(table)')
    return Object.getPrototypeOf(r)[sym].stats().map(c => `${c.name}:${c.kind}`)
  })
  assert.deepEqual(kinds, ['buoy_id:dict', 'timestamp:date', 'sea_temp_c:num', 'wave_height_m:num', 'geometry:any'])
})

test('JSON documents open in the record view', async () => {
  await open('station.json')
  assert.equal(await state(() => window.burnparquet.state.status), 'document')
})

test('the theme survives a reload', async () => {
  await page.selectOption('#themeSelect', 'ember')
  await page.reload()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'ember')
  await page.selectOption('#themeSelect', 'cosmic')
})

test('no console errors', () => {
  assert.deepEqual(errors, [])
})
