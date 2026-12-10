// The map's MapLibre part (heavy, loaded only when a file has geometry): data layer, linked selection,
// cursor coordinates, bbox drawing, basemaps (the theme's, the user's pick, or the embedded world when
// offline), colour by column, and shapes pasted as WKT / WKB.
import { Map as MlMap, NavigationControl, ScaleControl, AttributionControl, setWorkerUrl } from 'maplibre-gl'
import workerCode from 'virtual:maplibre-worker'
import { BASEMAPS, DEFAULT_BASEMAP, OFFLINE_BASEMAP } from './basemaps.js'
import { toWkbHex, parseGeometryText } from '../../core/wkt.js'
import { bboxToWkt, parseBbox, transformBbox, isLonLatBbox, geometryBbox, mapCoordinates, unionBbox } from '../../core/geo.js'
import { escapeHtml, formatNumber } from '../../core/format.js'
import { icon } from '../../ui/icons.js'
import { toast } from '../../ui/toast.js'
import { cssVar } from '../../ui/tokens.js'
import { getPalette, ROLES, rampColors } from '../../ui/palettes.js'

// The worker is bundled into the app so the page also works as a single offline file.
setWorkerUrl(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })))

// Data colours come from the dmsk-knife palettes; the selection colour is chrome, so it follows the theme.
const dataColor = () => getPalette(ROLES.series, 1)[0]
const selectColor = () => cssVar('--map-select') || '#ffa000'
const POLY = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]]
const LINE = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]]
const POINT = ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]]
const DATA_LAYERS = ['data-fill', 'data-line', 'data-point']
const EMPTY = { type: 'FeatureCollection', features: [] }

export function createMapView(root, { onSelect, onBboxChange, clipboard, prefs }) {
  const $ = id => root.querySelector(`#${id}`)
  const copyText = (text, label) => clipboard.copy(text, label)
  const ui = {
    container: $('map'), basemap: $('basemapSelect'), colorBy: $('colorBySelect'), legend: $('mapLegend'), itemNote: $('mapItemNote'),
    fit: $('fitData'), draw: $('drawBbox'), goto: $('gotoBboxToggle'), gotoForm: $('gotoBboxForm'),
    gotoInput: $('gotoBboxInput'), gotoCrs: $('gotoBboxCrs'), coords: $('cursorCoords'),
    bboxPanel: $('bboxPanel'), bboxWgs: $('bboxWgs84'), bboxNative: $('bboxNative'), bboxNativeRow: $('bboxNativeRow'),
    bboxFilter: $('bboxFilter'), mapNote: $('mapNote'), toolbar: root.querySelector('.map-toolbar'),
    pasteForm: $('pasteBar'), pasteInput: $('pasteInput'), pasteCrs: $('pasteCrs'), pasteList: $('pasteList'),
  }

  let map = null
  let layer = null // { features, extent, projection, crs, numericColumns, getValue }
  let visible = null // Set of row ids or null for all
  let selected = null
  let bbox = null
  let colorCol = ''
  let drawing = null
  let pendingFit = false // fit once the map exists and its style has loaded
  let pendingFly = null // row to fly to once the (hidden) map is shown
  let pasted = [] // [{ id, name, geometry (lon/lat), bbox, color }]: kept across files while the app is open
  let pastedCount = 0
  /** Time slider: the features shown instead of layer.features, their trails, and every row in the replay. */
  let replay = null // { features, trails, rids }
  const known = id => BASEMAPS.some(b => b.id === id)
  /** The user's own pick, or null to follow the theme. */
  const pickedBasemap = () => (known(prefs.get('basemap')) ? prefs.get('basemap') : null)
  const themeBasemap = () => (known(cssVar('--basemap')) ? cssVar('--basemap') : DEFAULT_BASEMAP)
  const usualBasemap = () => pickedBasemap() ?? (navigator.onLine === false ? OFFLINE_BASEMAP : themeBasemap())
  /** Data in its own coordinates (unknown CRS, core/geo.js localFrame): a blank map, file coordinates only. */
  const isLocal = () => !!layer?.projection?.local
  let basemapId = pickedBasemap() ?? (navigator.onLine === false ? OFFLINE_BASEMAP : themeBasemap())

  for (const b of BASEMAPS) ui.basemap.add(new Option(b.label, b.id, false, b.id === basemapId))

  function ensureMap() {
    if (map) return
    map = new MlMap({
      container: ui.container,
      style: styleFor(basemapId),
      center: [0, 20],
      zoom: 1.5,
      attributionControl: false,
    })
    map.addControl(new NavigationControl({ visualizePitch: false }), 'top-right')
    map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-right')
    map.addControl(new AttributionControl({ compact: true }), 'bottom-right')
    map.on('style.load', addDataLayers)
    map.on('error', e => {
      // Tile/style errors when offline should not break the app; fall back to the blank basemap once.
      if (e?.error?.message && /style|fetch|Failed/i.test(e.error.message) && !['blank', OFFLINE_BASEMAP].includes(basemapId) && !navigator.onLine) {
        setBasemap(OFFLINE_BASEMAP, { remember: false })
        toast('Offline: switched to the Simple world basemap')
      }
    })
    map.on('mousemove', onMouseMove)
    map.on('mouseout', () => { ui.coords.textContent = 'Move the cursor over the map' })
    map.on('mousedown', onMouseDown)
    map.on('click', onClick)
    for (const id of DATA_LAYERS) {
      map.on('mouseenter', id, () => { if (!drawing) map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', id, () => { if (!drawing) map.getCanvas().style.cursor = '' })
    }
  }

  /** @returns {any} a MapLibre style (URL or object) */
  function styleFor(id) {
    return (BASEMAPS.find(b => b.id === id) ?? BASEMAPS[0]).style
  }

  function setBasemap(id, { remember = true } = {}) {
    basemapId = id
    ui.basemap.value = id
    if (remember) prefs.set('basemap', id)
    if (map) map.setStyle(styleFor(id), { diff: false })
  }

  // ---- layers -------------------------------------------------------------

  const ITEM = '\u0001item' // "Colour by" value for item colours (the same colours as the chart lines)

  function colorExpr() {
    if (!colorCol || !layer) return dataColor()
    if (colorCol === ITEM) { renderItemLegend(); return ['coalesce', ['get', 'c'], dataColor()] }
    // While replaying, the range covers every reading, so a colour means the same value at any time.
    const vals = (replay ? replay.rids.map(valueOf) : layer.features.map(f => f.properties.v)).filter(v => typeof v === 'number' && Number.isFinite(v))
    if (!vals.length) return dataColor()
    let min = Infinity, max = -Infinity
    for (const v of vals) { if (v < min) min = v; if (v > max) max = v }
    const derived = layer.derived?.find(d => d.value === colorCol)
    if (derived?.diverging) { const a = Math.max(Math.abs(min), Math.abs(max)) || 1; min = -a; max = a } // change around zero
    const distinct = new Set(vals.slice(0, 50_000)).size
    const RAMP = derived?.diverging ? getPalette(ROLES.diverging, 9) : rampColors(colorCol, distinct)
    renderLegend(min, max, RAMP)
    if (min === max) return RAMP[Math.floor(RAMP.length / 2)]
    const stops = RAMP.flatMap((c, i) => [min + ((max - min) * i) / (RAMP.length - 1), c])
    return ['case', ['==', ['typeof', ['get', 'v']], 'number'], ['interpolate', ['linear'], ['get', 'v'], ...stops], '#9ca3af']
  }

  function renderLegend(min, max, ramp) {
    ui.legend.hidden = false
    ui.legend.innerHTML = `<div class="legend-title"></div><div class="legend-ramp" style="background:linear-gradient(90deg,${ramp.join(',')})"></div><div class="legend-scale"><span>${formatNumber(min)}</span><span>${formatNumber(max)}</span></div>`
    const label = ui.colorBy.selectedOptions[0]?.textContent ?? colorCol
    ui.legend.querySelector('.legend-title').textContent = replay ? `${label.replace(/ \(latest\)$/, '')} at the slider's time` : label
  }

  function renderItemLegend() {
    const items = layer.items ?? []
    ui.legend.hidden = !items.length
    const rows = items.slice(0, 8).map(it => `<div class="legend-item"><span class="swatch" style="background:${it.color}"></span><span></span></div>`).join('')
    ui.legend.innerHTML = `<div class="legend-title"></div>${rows}${items.length > 8 ? `<div class="legend-scale">+${(items.length - 8).toLocaleString('en-US')} more</div>` : ''}`
    ui.legend.querySelector('.legend-title').textContent = layer.itemTitle
    ui.legend.querySelectorAll('.legend-item span:last-child').forEach((n, i) => { n.textContent = items[i].name })
  }

  function addDataLayers() {
    if (!map.getSource('data')) map.addSource('data', { type: 'geojson', data: EMPTY })
    if (!map.getSource('bbox')) map.addSource('bbox', { type: 'geojson', data: EMPTY })
    if (!map.getSource('trail')) map.addSource('trail', { type: 'geojson', data: EMPTY })
    const color = colorExpr()
    map.addLayer({ id: 'trail-line', type: 'line', source: 'trail', paint: { 'line-color': ['coalesce', ['get', 'c'], dataColor()], 'line-width': 2, 'line-opacity': 0.55 } })
    const selFilter = ['==', ['get', 'rid'], selected ?? -1]
    map.addLayer({ id: 'data-fill', type: 'fill', source: 'data', filter: POLY, paint: { 'fill-color': color, 'fill-opacity': 0.35 } })
    map.addLayer({ id: 'data-line', type: 'line', source: 'data', filter: ['any', POLY, LINE], paint: { 'line-color': color, 'line-width': ['case', LINE, 2.5, 1.2] } })
    map.addLayer({
      id: 'data-point', type: 'circle', source: 'data', filter: POINT,
      paint: {
        'circle-color': color,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 2.5, 10, 5, 16, 8],
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 0.8, 'circle-opacity': 0.9,
      },
    })
    if (!map.getSource('pasted')) map.addSource('pasted', { type: 'geojson', data: EMPTY })
    map.addLayer({ id: 'paste-fill', type: 'fill', source: 'pasted', filter: POLY, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.18 } })
    map.addLayer({ id: 'paste-line', type: 'line', source: 'pasted', filter: ['any', POLY, LINE], paint: { 'line-color': ['get', 'color'], 'line-width': 2.2 } })
    map.addLayer({
      id: 'paste-point', type: 'circle', source: 'pasted', filter: POINT,
      paint: { 'circle-color': ['get', 'color'], 'circle-radius': 6, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
    })
    map.addLayer({ id: 'sel-fill', type: 'fill', source: 'data', filter: ['all', POLY, selFilter], paint: { 'fill-color': selectColor(), 'fill-opacity': 0.45 } })
    map.addLayer({ id: 'sel-line', type: 'line', source: 'data', filter: ['all', ['any', POLY, LINE], selFilter], paint: { 'line-color': selectColor(), 'line-width': 3.5 } })
    map.addLayer({
      id: 'sel-point', type: 'circle', source: 'data', filter: ['all', POINT, selFilter],
      paint: { 'circle-color': selectColor(), 'circle-radius': 9, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 },
    })
    map.addLayer({ id: 'bbox-fill', type: 'fill', source: 'bbox', paint: { 'fill-color': selectColor(), 'fill-opacity': 0.06 } })
    map.addLayer({ id: 'bbox-line', type: 'line', source: 'bbox', paint: { 'line-color': selectColor(), 'line-width': 2, 'line-dasharray': [3, 2] } })
    pushData()
    pushBbox()
    pushPasted()
    if (pendingFit && layer?.extent) { pendingFit = false; fitTo(layer.extent) }
  }

  /** The features on the map: the replay's when the time slider is used, else the layer's. */
  const shown = () => replay?.features ?? layer?.features ?? []

  function pushData() {
    const src = map?.getSource('data')
    if (!src) return
    const features = !layer ? [] : visible ? shown().filter(f => visible.has(f.id)) : shown()
    src.setData({ type: 'FeatureCollection', features })
    map.getSource('trail')?.setData({ type: 'FeatureCollection', features: replay?.trails ?? [] })
  }

  /** The "Colour by" value of a row. */
  function valueOf(rid) {
    const derived = layer.derived?.find(d => d.value === colorCol)
    return derived ? derived.get(rid) ?? undefined : colorCol && colorCol !== ITEM ? layer.getValue(rid, colorCol) : undefined
  }

  function applyColorProps(features) {
    for (const f of features) {
      f.properties.v = valueOf(f.id)
      f.properties.c = colorCol === ITEM ? layer.itemColor(f.id) : undefined
    }
    for (const t of replay?.trails ?? []) t.properties.c = layer.itemColor?.(t.properties.rid) ?? undefined
  }

  function refreshColors() {
    if (!map?.getLayer('data-fill')) return
    const color = colorExpr()
    if (!colorCol) ui.legend.hidden = true
    map.setPaintProperty('data-fill', 'fill-color', color)
    map.setPaintProperty('data-line', 'line-color', color)
    map.setPaintProperty('data-point', 'circle-color', color)
  }

  function refreshTheme() {
    // Follow the theme's basemap unless the user picked one.
    if (!isLocal() && !pickedBasemap() && navigator.onLine !== false && themeBasemap() !== basemapId) setBasemap(themeBasemap(), { remember: false })
    if (!map?.getLayer('sel-fill')) return
    refreshColors()
    map.setPaintProperty('sel-fill', 'fill-color', selectColor())
    map.setPaintProperty('sel-line', 'line-color', selectColor())
    map.setPaintProperty('sel-point', 'circle-color', selectColor())
    map.setPaintProperty('bbox-fill', 'fill-color', selectColor())
    map.setPaintProperty('bbox-line', 'line-color', selectColor())
  }

  function refreshSelection() {
    if (!map?.getLayer('sel-fill')) return
    const f = ['==', ['get', 'rid'], selected ?? -1]
    map.setFilter('sel-fill', ['all', POLY, f])
    map.setFilter('sel-line', ['all', ['any', POLY, LINE], f])
    map.setFilter('sel-point', ['all', POINT, f])
  }

  // ---- bbox ---------------------------------------------------------------

  function bboxPolygon(b) {
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]] } }
  }

  function pushBbox(b = bbox) {
    map?.getSource('bbox')?.setData(b ? { type: 'FeatureCollection', features: [bboxPolygon(b)] } : EMPTY)
  }

  const fmtBbox = (b, d) => `[${b.map(v => +v.toFixed(d)).join(', ')}]`
  const nativeBbox = () => (layer && !layer.projection.identity && bbox ? transformBbox(bbox, layer.projection.inverse) : null)

  function renderBboxPanel() {
    ui.bboxPanel.hidden = !bbox
    if (!bbox) return
    ui.bboxWgs.textContent = fmtBbox(bbox, 6)
    ui.bboxWgs.parentElement.hidden = isLocal()
    const nb = nativeBbox()
    ui.bboxNativeRow.hidden = !nb
    if (nb) {
      ui.bboxNative.textContent = fmtBbox(nb, 2)
      ui.bboxNativeRow.querySelector('.label').textContent = isLocal() ? 'File' : layer.crs.code ?? 'File CRS'
    }
  }

  function setBbox(b, { zoom = false, notify = true } = {}) {
    bbox = b
    pushBbox()
    renderBboxPanel()
    if (b && zoom) fitTo(b)
    if (notify) onBboxChange(b, ui.bboxFilter.checked)
  }

  function onMouseDown(e) {
    if (!drawing) return
    e.preventDefault()
    drawing.start = e.lngLat
    map.dragPan.disable()
  }

  function onMouseMove(e) {
    const { lng, lat } = e.lngLat
    let text = `${lng.toFixed(6)}, ${lat.toFixed(6)}  (lon, lat)`
    if (isLocal()) {
      const [x, y] = layer.projection.inverse([lng, lat])
      text = `${x.toFixed(2)}, ${y.toFixed(2)}  (file coordinates)`
      ui.coords.textContent = text
      ui.coords.dataset.lonlat = `${x.toFixed(2)}, ${y.toFixed(2)}`
    } else if (layer && !layer.projection.identity) {
      try {
        const [x, y] = layer.projection.inverse([lng, lat])
        text += `   ·   ${x.toFixed(2)}, ${y.toFixed(2)}  (${layer.crs.code ?? 'file CRS'})`
      } catch { /* outside projection domain */ }
    }
    if (!isLocal()) {
      ui.coords.textContent = text
      ui.coords.dataset.lonlat = `${lng.toFixed(6)}, ${lat.toFixed(6)}`
    }
    if (drawing?.start) {
      const s = drawing.start
      pushBbox([Math.min(s.lng, lng), Math.min(s.lat, lat), Math.max(s.lng, lng), Math.max(s.lat, lat)])
    }
  }

  function finishDrawing(e) {
    if (!drawing) return
    const s = drawing.start
    stopDrawing()
    if (!s || !e) return
    const { lng, lat } = e.lngLat
    if (Math.abs(lng - s.lng) < 1e-9 || Math.abs(lat - s.lat) < 1e-9) { pushBbox(); return }
    setBbox([Math.min(s.lng, lng), Math.min(s.lat, lat), Math.max(s.lng, lng), Math.max(s.lat, lat)])
  }

  function startDrawing() {
    ensureMap()
    drawing = { start: null }
    ui.draw.classList.add('active')
    map.getCanvas().style.cursor = 'crosshair'
    map.once('mouseup', finishDrawing)
    toast('Drag on the map to draw a bounding box (Esc to cancel)')
  }

  function stopDrawing() {
    drawing = null
    ui.draw.classList.remove('active')
    if (map) { map.dragPan.enable(); map.getCanvas().style.cursor = '' }
  }

  function onClick(e) {
    if (drawing || !layer) return
    const hits = map.queryRenderedFeatures(e.point, { layers: DATA_LAYERS.filter(id => map.getLayer(id)) })
    if (hits.length) onSelect(hits[0].properties.rid, 'map')
  }

  /** Room for the toolbar (top), the coordinates and item note (bottom) and the zoom buttons (right). */
  function fitPadding() {
    const { offsetWidth: w, offsetHeight: h } = ui.container
    const scale = Math.min(1, w / 600, h / 400)
    const legend = ui.legend.hidden ? 0 : ui.legend.offsetWidth + 20 // keeps data out from under the legend
    const top = Math.min(h / 3, ui.toolbar.offsetHeight + 30)
    return { top, bottom: 96 * scale, left: 40 * scale, right: Math.max(60, legend) * scale }
  }

  // ---- pasted shapes (WKT / WKB) -----------------------------------------------

  const LONLAT_SRIDS = new Set([4326, 4258, 4269, 4979])
  const projected = () => !!layer && !layer.projection.identity

  /** Which coordinates a pasted shape is in: the SRID decides when there is one, else the select. */
  function pastedCrs(srid) {
    if (isLocal()) return srid === null || srid === undefined ? 'native' : null // only the file's own coordinates mean something
    if (srid === null || srid === undefined) return ui.pasteCrs.value === 'native' && projected() ? 'native' : 'wgs84'
    if (LONLAT_SRIDS.has(srid)) return 'wgs84'
    if (projected() && layer.crs.code === `EPSG:${srid}`) return 'native'
    return null
  }

  function pushPasted() {
    map?.getSource('pasted')?.setData({
      type: 'FeatureCollection',
      features: pasted.map(p => ({ type: 'Feature', id: p.id, properties: { color: p.color, name: p.name }, geometry: p.geometry })),
    })
  }

  function renderPasteList() {
    ui.pasteList.hidden = !pasted.length
    ui.pasteList.innerHTML = pasted.map(p => `<span class="paste-chip"><span class="swatch" style="background:${p.color}"></span><button type="button" class="zoom" data-zoom="${p.id}" title="Zoom to it">${escapeHtml(p.name)}</button><button type="button" data-remove="${p.id}" title="Remove">${icon('close', 11)}</button></span>`).join('')
      + (pasted.length > 1 ? '<button type="button" class="link" data-clear>Remove all</button>' : '')
  }

  function addPasted(text) {
    const { shapes, bad } = parseGeometryText(text)
    if (!shapes.length) { toast('That is not WKT or WKB hex. Try POINT(lon lat) or POLYGON((…)).'); return }
    const colors = getPalette(ROLES.categories, 5)
    const problems = []
    let added = null
    for (const s of shapes) {
      const crs = pastedCrs(s.srid)
      if (!crs) { problems.push(`SRID ${s.srid} is neither lon/lat nor the file's CRS${projected() ? ` (${layer.crs.code ?? layer.crs.label})` : ''}`); continue }
      let g = s.geometry
      if (crs === 'native') {
        try { g = mapCoordinates(g, layer.projection.forward) } catch { problems.push('could not reproject from the file CRS'); continue }
      }
      const b = geometryBbox(g)
      if (!b) { problems.push(`${g.type} EMPTY has nothing to draw`); continue }
      if (!isLonLatBbox(b)) { problems.push(projected() ? 'coordinates are not lon/lat: pick the file CRS next to the box' : 'coordinates are not lon/lat'); continue }
      pastedCount++
      pasted.push({ id: pastedCount, name: `${g.type} ${pastedCount}`, geometry: g, bbox: b, color: colors[(pastedCount - 1) % colors.length] })
      added = added ? unionBbox(added, b) : b
    }
    if (bad.length) problems.push(`not WKT or WKB: ${bad.map(b => `“${b}”`).join(', ')}`)
    if (problems.length) toast(`Not drawn: ${problems.join('; ')}`, { timeout: 6000 })
    if (!added) return
    ensureMap()
    pushPasted()
    renderPasteList()
    ui.pasteInput.value = ''
    ui.pasteInput.rows = 1
    if (ui.container.offsetWidth) fitTo(added)
  }

  function removePasted(id) {
    pasted = id === null ? [] : pasted.filter(p => p.id !== id)
    pushPasted()
    renderPasteList()
  }

  function fitTo(b) {
    if (!map || !b) return
    const pad = b[0] === b[2] && b[1] === b[3] ? 0.01 : 0
    map.fitBounds([[b[0] - pad, b[1] - pad], [b[2] + pad, b[3] + pad]], { padding: fitPadding(), maxZoom: 16, duration: 600 })
  }

  // ---- UI wiring ------------------------------------------------------------

  ui.basemap.onchange = () => setBasemap(ui.basemap.value)
  ui.colorBy.onchange = () => {
    colorCol = ui.colorBy.value
    if (layer) applyColorProps(shown())
    pushData()
    refreshColors()
  }
  ui.fit.onclick = () => fitTo(visible && layer ? extentOf(shown().filter(f => visible.has(f.id))) : replay ? extentOf([...shown(), ...replay.trails]) : layer?.extent)
  ui.draw.onclick = () => (drawing ? stopDrawing() : startDrawing())
  ui.goto.onclick = () => { ui.gotoForm.hidden = !ui.gotoForm.hidden; if (!ui.gotoForm.hidden) ui.gotoInput.focus() }
  ui.gotoForm.onsubmit = e => {
    e.preventDefault()
    let b = parseBbox(ui.gotoInput.value)
    if (!b) { toast('Type four numbers: minx, miny, maxx, maxy'); return }
    if (ui.gotoCrs.value === 'native' && layer && !layer.projection.identity) b = transformBbox(b, layer.projection.forward)
    if (!isLonLatBbox(b)) { toast('That bbox is not valid lon/lat. Pick the file CRS if it is in metres.'); return }
    ensureMap()
    setBbox(b, { zoom: true })
    ui.gotoForm.hidden = true
  }
  ui.pasteForm.onsubmit = e => { e.preventDefault(); addPasted(ui.pasteInput.value) }
  ui.pasteInput.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addPasted(ui.pasteInput.value) } }
  // One row, growing to four when several lines are pasted.
  ui.pasteInput.oninput = () => { ui.pasteInput.rows = Math.min(4, Math.max(1, ui.pasteInput.value.split('\n').length)) }
  ui.pasteList.onclick = e => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.zoom) fitTo(pasted.find(p => p.id === Number(b.dataset.zoom))?.bbox)
    else if (b.dataset.remove) removePasted(Number(b.dataset.remove))
    else if ('clear' in b.dataset) removePasted(null)
  }
  // The cards under the toolbar move down when the paste bar wraps or lists shapes.
  new ResizeObserver(() => root.querySelector('.map-wrap')?.style.setProperty('--toolbar-h', `${ui.toolbar.offsetHeight}px`)).observe(ui.toolbar)
  ui.coords.onclick = () => ui.coords.dataset.lonlat && copyText(ui.coords.dataset.lonlat, 'Coordinates copied')
  ui.bboxFilter.onchange = () => onBboxChange(bbox, ui.bboxFilter.checked)
  $('bboxCopyWgs').onclick = () => copyText(fmtBbox(bbox, 6), 'BBox copied')
  $('bboxCopyNative').onclick = () => { const nb = nativeBbox(); if (nb) copyText(fmtBbox(nb, 2), 'BBox copied') }
  $('bboxCopyWkt').onclick = () => copyText(bboxToWkt(bbox.map(v => +v.toFixed(6))), 'WKT copied')
  $('bboxCopyWkb').onclick = () => copyText(toWkbHex(bboxPolygon(bbox).geometry), 'WKB copied')
  $('bboxZoom').onclick = () => fitTo(bbox)
  $('bboxClear').onclick = () => { ui.bboxFilter.checked = false; setBbox(null) }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawing) { stopDrawing(); pushBbox() } })

  function flyToRow(rid) {
    const b = layer?.bboxes[rid]
    if (!b) return
    if (b[0] === b[2] && b[1] === b[3]) map.easeTo({ center: [b[0], b[1]], zoom: Math.max(map.getZoom(), 12), duration: 500 })
    else fitTo(b)
  }

  function extentOf(features) {
    let b = null
    for (const f of features) {
      const fb = layer.bboxes[f.id]
      if (!fb) continue
      b = b ? [Math.min(b[0], fb[0]), Math.min(b[1], fb[1]), Math.max(b[2], fb[2]), Math.max(b[3], fb[3])] : [...fb]
    }
    return b
  }

  return {
    show() {
      ensureMap()
      map.resize()
      if (pendingFly !== null) { const rid = pendingFly; pendingFly = null; pendingFit = false; flyToRow(rid); return }
      if (pendingFit && layer?.extent && map.getSource('data')) { pendingFit = false; fitTo(layer.extent) }
    },
    /** layer: { features, bboxes, extent, projection, crs, numericColumns, getValue,
     *          items?: [{name, color}], itemTitle?, itemColor?(rid), itemNote?,
     *          derived?: [{ value, label, diverging?, get(rid) }] (more "Colour by" choices) } or null */
    setLayer(next, { fit = true } = {}) {
      layer = next
      replay = null
      visible = null
      selected = null
      pendingFly = null
      const grouped = !!layer?.items?.length
      const derived = layer?.derived ?? []
      const keep = layer?.numericColumns.includes(colorCol) || derived.some(d => d.value === colorCol) ? colorCol : grouped ? ITEM : ''
      const itemOption = grouped ? [new Option(`Item (${layer.itemTitle})`, ITEM)] : []
      // Items show their latest row, so a measure colours each item by its latest value.
      const measureOptions = (layer?.numericColumns ?? []).map(c => new Option(grouped && layer.itemNote ? `${c} (latest)` : c, c))
      ui.colorBy.replaceChildren(new Option('Single colour', ''), ...itemOption, ...measureOptions, ...derived.map(d => new Option(d.label, d.value)))
      ui.colorBy.value = keep
      ui.colorBy.dispatchEvent(new Event('change'))
      for (const sel of [ui.gotoCrs, ui.pasteCrs]) {
        const keep = sel.value
        sel.replaceChildren(...(isLocal() ? [] : [new Option('lon/lat (WGS84)', 'wgs84')]))
        if (projected()) sel.add(new Option(isLocal() ? 'File coordinates' : `${layer.crs.code ?? 'File CRS'} (file)`, 'native'))
        sel.value = isLocal() || (keep === 'native' && projected()) ? 'native' : 'wgs84'
      }
      // Unknown CRS: no basemap (it would be wrong), until a file with a known CRS opens.
      ui.basemap.disabled = isLocal()
      ui.basemap.title = isLocal() ? 'No basemap: the file has no coordinate system' : ''
      ui.container.classList.toggle('local-frame', isLocal())
      if (isLocal() && basemapId !== 'blank') setBasemap('blank', { remember: false })
      else if (!isLocal() && basemapId === 'blank' && usualBasemap() !== 'blank') setBasemap(usualBasemap(), { remember: false })
      ui.pasteCrs.hidden = !projected()
      ui.mapNote.hidden = true
      ui.itemNote.hidden = !layer?.itemNote
      ui.itemNote.textContent = layer?.itemNote ?? ''
      renderBboxPanel()
      if (!map || !map.getSource('data')) { pendingFit = fit; return }
      pushData()
      refreshSelection()
      // A hidden map has no size, so fitting now would be wrong: wait until show().
      if (fit && layer?.extent) {
        if (ui.container.offsetWidth) fitTo(layer.extent)
        else pendingFit = true
      }
    },
    /** Rows that are in the current view (filters applied); null means all. */
    setVisible(ids) {
      visible = ids
      pushData()
    },
    select(rid, { fly = false } = {}) {
      selected = rid
      refreshSelection()
      if (!fly || !layer?.bboxes[rid]) return
      if (map && ui.container.offsetWidth) flyToRow(rid)
      else pendingFly = rid
    },
    refreshTheme,
    /**
     * Show where items were at a time (core/replay.js) instead of their latest rows; null goes back.
     * @param {{ features: any[], trails: any[], rids: number[] } | null} next
     */
    setReplay(next) {
      replay = next && layer ? next : null
      if (layer) applyColorProps(shown())
      pushData()
      refreshColors()
    },
    /** A note over the map, closable; `action` adds a button ({ label, run }). */
    note(text, action = null) {
      ui.mapNote.hidden = !text
      ui.mapNote.innerHTML = text
        ? `<span>${escapeHtml(text)}</span>${action ? `<button class="note-action">${escapeHtml(action.label)}</button>` : ''}<button class="note-close" title="Hide this note">${icon('close', 11)}</button>`
        : ''
      const close = ui.mapNote.querySelector('.note-close')
      if (close) /** @type {HTMLElement} */ (close).onclick = () => { ui.mapNote.hidden = true }
      const act = ui.mapNote.querySelector('.note-action')
      if (act && action) /** @type {HTMLElement} */ (act).onclick = () => action.run()
    },
    clearBbox() { ui.bboxFilter.checked = false; setBbox(null, { notify: false }) },
    get bbox() { return bbox },
    get bboxFilterOn() { return ui.bboxFilter.checked && !!bbox },
  }
}
