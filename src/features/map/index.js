// MAP · the data on a map.
// Shows:    features reprojected to lon/lat; cursor coordinates (lon/lat + file CRS); bbox drawing,
//           typing and filtering, with a summary of what is inside (items or rows, each measure's mean
//           and range; core/aggregate.js bboxSummary); basemap switcher; colour by a numeric column (for
//           items: their latest value, or their trend per day over the last week); the selected feature,
//           with its geometry copied as WKT or WKB (hex) in WGS84 or the file's CRS. Files with several
//           items show one feature per item at its latest row, coloured like the item's chart line.
//           Items over time get a time slider (core/replay.js): each item at its last reading at or
//           before the chosen time, with the track behind moving items; play, or back to "Latest".
//           A paste bar draws WKT / EWKT / hex WKB shapes on top (lon/lat or the file's CRS); they stay
//           while the app is open, across files and basemaps, and are never saved.
//           The CRS card repairs a file whose coordinate system is missing or wrong: an EPSG code, UTM
//           zone, proj4 string or WKT, remembered per file (core/usecases/crs.js).
//           A table peek docked on the right (toggled, remembered) shows the first rows in view
//           (core/view.js peekRows); a row click selects it, "Open in Table" switches tabs.
// Shapes:   tables with a geometry column (GeoParquet, native GEOMETRY, GeoJSON, shapefile, GeoPackage).
// Listens:  dataset, rows, view, bbox, shape, selection, theme, geo.
// Sends:    app.select(rid, 'map'), app.setBbox(bbox, filterOn), app.setCrs(text), ctx.showTab('table').
// MapLibre is heavy, so map-view.js is imported only the first time the map is shown.
import './map.css'
import { mapCoordinates, geometrySummary } from '../../core/geo.js'
import { toWkt, toWkbHex } from '../../core/wkt.js'
import { itemKey, itemName } from '../../core/shape.js'
import { bboxSummary, itemTrends, TREND_DAYS } from '../../core/aggregate.js'
import { buildReplay } from '../../core/replay.js'
import { peekRows } from '../../core/view.js'
import { escapeHtml, formatCount, formatDate, formatNumber } from '../../core/format.js'
import { getPalette, ROLES } from '../../ui/palettes.js'
import { icon } from '../../ui/icons.js'
import { toast } from '../../ui/toast.js'

const TEMPLATE = `
  <div class="map-wrap">
    <div id="map"></div>
    <div class="map-toolbar">
      <button id="fitData" title="Zoom to the data">${icon('fit')}<span class="label">Fit to data</span></button>
      <button id="drawBbox" title="Drag a rectangle on the map">${icon('bbox')}<span class="label">Draw bbox</span></button>
      <span class="goto-wrap">
        <button id="gotoBboxToggle" title="Type a bbox to zoom to">${icon('target')}<span class="label">Go to bbox</span></button>
        <form id="gotoBboxForm" class="map-card goto" hidden>
          <label>minx, miny, maxx, maxy
            <input id="gotoBboxInput" placeholder="-70.5, -24.2, -68.1, -22.0" autocomplete="off">
          </label>
          <div class="row">
            <select id="gotoBboxCrs"></select>
            <button type="submit" class="primary">Go</button>
          </div>
        </form>
      </span>
      <span class="goto-wrap">
        <button id="crsToggle" title="Coordinate system: set one when the file has none, or it is wrong">${icon('globe')}<span class="label">CRS</span></button>
        <form id="crsForm" class="map-card goto crs" hidden>
          <h4>Coordinate system</h4>
          <div id="crsNow" class="crs-now"></div>
          <label>EPSG code, UTM zone, proj4 string or WKT
            <textarea id="crsInput" rows="2" spellcheck="false" placeholder="EPSG:32719 · UTM 19S · +proj=utm +zone=19 +south … · PROJCS[…]"></textarea>
          </label>
          <div class="crs-picks">
            <button type="button" data-crs="EPSG:4326" title="Longitude / latitude in degrees">WGS 84 lon/lat</button>
            <button type="button" data-crs="EPSG:3857" title="Web Mercator metres (web maps)">Web Mercator</button>
            <span class="crs-utm">UTM <input id="crsUtmZone" type="number" min="1" max="60" placeholder="zone" aria-label="UTM zone">
              <select id="crsUtmHemi" aria-label="Hemisphere"><option value="N">N</option><option value="S">S</option></select>
              <button type="button" id="crsUtmUse">Use</button></span>
          </div>
          <div id="crsError" class="crs-error" hidden></div>
          <div class="row">
            <button type="submit" class="primary">Apply</button>
            <button type="button" id="crsReset" hidden>Use the file's</button>
          </div>
          <p class="muted small">Remembered for this file. Only the EPSG code is ever sent (to epsg.io) when it is not built in.</p>
        </form>
      </span>
      <button id="peekToggle" title="Show or hide the first rows of the table">${icon('rows')}<span class="label">Table peek</span></button>
      <label>Colour by <select id="colorBySelect"></select></label>
      <label>Basemap <select id="basemapSelect"></select></label>
      <form id="pasteBar" class="paste-bar" autocomplete="off">
        <span class="paste-icon" title="Draw a shape from text">${icon('shape')}</span>
        <textarea id="pasteInput" rows="1" spellcheck="false" title="Enter adds to the map · Shift+Enter starts a new line" placeholder="Paste WKT, EWKT or WKB hex, one or several: POLYGON((-70 -24, -68 -24, -68 -22, -70 -24)) POINT(-69 -23)"></textarea>
        <select id="pasteCrs" title="Coordinates of the pasted shape (EWKT / EWKB SRID wins)"></select>
        <button type="submit" class="primary">${icon('plus')}<span class="label">Add to map</span></button>
        <div id="pasteList" class="paste-list" hidden></div>
      </form>
    </div>
    <div id="bboxPanel" class="map-card bbox" hidden>
      <h4>Bounding box</h4>
      <div class="bbox-row"><span class="label">WGS84</span><code id="bboxWgs84"></code><button id="bboxCopyWgs" title="Copy">${icon('copy', 12)}</button></div>
      <div class="bbox-row" id="bboxNativeRow" hidden><span class="label"></span><code id="bboxNative"></code><button id="bboxCopyNative" title="Copy">${icon('copy', 12)}</button></div>
      <div id="bboxSummary" class="bbox-summary" hidden></div>
      <label class="check"><input type="checkbox" id="bboxFilter"> Only show rows inside</label>
      <div class="row">
        <button id="bboxCopyWkt">Copy WKT</button>
        <button id="bboxCopyWkb" title="ISO WKB, little-endian, as hex">Copy WKB</button>
        <button id="bboxZoom">Zoom</button>
        <button id="bboxClear">Clear</button>
      </div>
    </div>
    <div id="featurePanel" class="map-card feature" hidden>
      <div class="feature-head"><h4 id="featureTitle"></h4><button id="featureClose" title="Clear the selection">${icon('close', 12)}</button></div>
      <div id="featureSummary" class="feature-summary"></div>
      <div class="row">
        <select id="featureCrs" title="Coordinates to copy"></select>
        <button id="featureCopyWkt">Copy WKT</button>
        <button id="featureCopyWkb" title="ISO WKB, little-endian, as hex">Copy WKB</button>
      </div>
    </div>
    <div id="mapLegend" class="map-card legend" hidden></div>
    <div id="mapNote" class="map-note" hidden></div>
    <div id="mapItemNote" class="map-item-note" hidden></div>
    <div id="replayBar" class="map-card replay" hidden>
      <span class="replay-label">${icon('clock', 12)} Time</span>
      <button id="replayPlay" title="Play">${icon('play', 12)}</button>
      <input type="range" id="replaySlider" min="0" value="0" aria-label="Time">
      <span id="replayTime" class="replay-time"></span>
      <button id="replayLatest" title="Back to each item's latest reading">Latest</button>
    </div>
    <aside id="peekPanel" class="map-peek" hidden aria-label="Table peek">
      <div class="peek-head"><h4>Table peek</h4><button id="peekClose" title="Hide">${icon('close', 12)}</button></div>
      <div id="peekBody" class="peek-body"></div>
      <div class="peek-foot"><span id="peekCount" class="muted"></span><button id="peekOpenTable" class="primary">Open in Table ${icon('arrowRight', 12)}</button></div>
    </aside>
    <div id="cursorCoords" class="coords" title="Click to copy lon, lat">Move the cursor over the map</div>
  </div>`

function layerFrom(state) {
  const g = state.geo
  if (!g?.projection) return null
  const layer = {
    features: g.features, bboxes: g.bboxes, extent: g.extent, projection: g.projection, crs: g.crs,
    numericColumns: state.numericColumns, getValue: (rid, col) => state.rows[rid]?.[col], itemNote: g.itemNote ?? null,
  }
  const sh = state.shape
  if (g.itemNote && sh?.items.length > 1) {
    // Same palette and order as the chart lines, so an item has one colour everywhere.
    const colors = getPalette(ROLES.series, sh.items.length)
    const byKey = new Map(sh.items.map((it, i) => [it.key, colors[i]]))
    layer.items = sh.items.map((it, i) => ({ name: itemName(it), color: colors[i] }))
    layer.itemTitle = sh.itemCol
    layer.itemColor = rid => byKey.get(itemKey(state.rows[rid]?.[sh.itemCol])) ?? null
    // Items over time can also be coloured by how a measure changed over their last days.
    if (sh.timeCol) {
      layer.derived = state.numericColumns.map(m => {
        let trends = null // computed the first time this option is picked
        return {
          value: `\u0002trend:${m}`,
          label: `${m} trend (per day, last ${TREND_DAYS} days)`,
          diverging: true,
          get: rid => (trends ??= itemTrends(state.rows, sh, m)).get(itemKey(state.rows[rid]?.[sh.itemCol])) ?? null,
        }
      })
    }
  }
  return layer
}

/** What the drawn bbox holds: items (or rows) inside and a line per measure. */
function bboxSummaryHtml(state) {
  const s = bboxSummary(state, state.bbox)
  if (!s) return ''
  const what = `${formatCount(s.count)} ${s.unit === 'items' ? (s.count === 1 ? 'item' : 'items') : s.count === 1 ? 'row' : 'rows'} inside`
  if (!s.count) return `<div class="bbox-count">${what}</div>`
  const lines = s.measures.filter(m => m.n).slice(0, 6).map(m =>
    `<tr><td>${escapeHtml(m.name)}</td><td>${escapeHtml(formatNumber(m.mean, 3))}</td><td class="muted">${escapeHtml(formatNumber(m.min, 3))} to ${escapeHtml(formatNumber(m.max, 3))}</td></tr>`).join('')
  const head = s.unit === 'items' ? 'latest, mean' : 'mean'
  return `<div class="bbox-count">${what}</div>${lines ? `<table><thead><tr><th></th><th>${head}</th><th>range</th></tr></thead><tbody>${lines}</tbody></table>` : ''}`
}

/** Geometry of the selected row in WGS84 ('wgs84') or as stored in the file ('native'). */
function selectedGeometry(state, crs) {
  const rid = state.selection?.rid
  const g = rid === undefined ? null : state.rows[rid]?.[state.geo?.column]
  if (!g?.type) return null
  const p = state.geo.projection
  return crs === 'native' || !p || p.identity ? g : mapCoordinates(g, p.forward)
}

/** @returns {import('../../ports/index.js').Panel} */
export function createMapPanel() {
  let root, ctx
  let viewPromise = null
  let current = null // latest state, for the copy buttons
  const $ = id => root.querySelector(`#${id}`)

  // ---- time slider (core/replay.js) ----
  let replay = null // built from the rows in view
  let stop = null // index into replay.times, or null for each item's latest reading
  let timer = null
  const PLAY_MS = 15_000 // a whole replay takes about this long
  const TICK_MS = 80

  function rebuildReplay(state) {
    replay = buildReplay(state.rows, state.view, state.shape, state.geo)
    const bar = $('replayBar')
    bar.hidden = !replay || replay.times.length < 2
    if (bar.hidden) { pause(); stop = null; return }
    const slider = $('replaySlider')
    slider.max = String(replay.times.length - 1)
    if (stop !== null) stop = Math.min(stop, replay.times.length - 1)
  }

  async function applyStop() {
    const mv = await getView()
    const slider = $('replaySlider')
    root.classList.toggle('replaying', stop !== null)
    if (!replay || stop === null) {
      mv.setReplay(null)
      if (replay) slider.value = slider.max
      $('replayTime').textContent = 'latest reading of each item'
      return
    }
    const t = replay.times[stop]
    slider.value = String(stop)
    $('replayTime').textContent = formatDate(new Date(t))
    mv.setReplay({ features: replay.at(t), trails: replay.trail(t), rids: replay.rids })
  }

  function pause() {
    if (timer) clearInterval(timer)
    timer = null
    if (root) $('replayPlay').innerHTML = icon('play', 12)
  }

  function play() {
    if (!replay) return
    const last = replay.times.length - 1
    if (stop === null || stop >= last) stop = 0
    const step = Math.max(1, Math.ceil(replay.times.length / (PLAY_MS / TICK_MS)))
    $('replayPlay').innerHTML = icon('pause', 12)
    timer = setInterval(() => {
      stop = Math.min(last, stop + step)
      applyStop()
      if (stop >= last) pause()
    }, TICK_MS)
    applyStop()
  }

  function copyGeometry(format) {
    const crs = $('featureCrs').value || 'wgs84'
    const g = selectedGeometry(current, crs)
    if (!g) return
    // lon/lat: 7 decimals (~1 cm); projected metres: 3 decimals (1 mm)
    const text = format === 'wkb' ? toWkbHex(g) : toWkt(g, crs === 'native' ? 3 : 7)
    ctx.clipboard.copy(text, `${format.toUpperCase()} copied`)
  }

  function renderFeature(state) {
    const panel = $('featurePanel')
    const g = state.selection ? state.rows[state.selection.rid]?.[state.geo?.column] : null
    panel.hidden = !g?.type
    if (panel.hidden) return
    const row = `Row ${(state.selection.rid + 1).toLocaleString('en-US')}`
    const sh = state.shape
    const it = sh?.items.length > 1 ? sh.items.find(i => i.key === itemKey(state.rows[state.selection.rid]?.[sh.itemCol])) : null
    $('featureTitle').textContent = it ? `${itemName(it)} · ${row}` : row
    $('featureSummary').textContent = geometrySummary(g)
    const sel = $('featureCrs')
    const p = state.geo.projection
    const options = state.geo.local ? [['native', 'File coordinates']]
      : !p || p.identity ? [['wgs84', 'WGS84 (lon/lat)']] : [['wgs84', 'WGS84 (lon/lat)'], ['native', state.geo.crs?.label ?? 'File CRS']]
    const keep = sel.value
    sel.replaceChildren(...options.map(([v, t]) => new Option(t, v)))
    sel.value = options.some(([v]) => v === keep) ? keep : options[0][0]
    sel.hidden = options.length === 1
  }

  // ---- table peek (core/view.js peekRows) ----
  const PEEK_ROWS = 5
  let peekOpen = false

  function renderPeek(state) {
    if (!peekOpen || !state) return
    const p = peekRows(state, PEEK_ROWS)
    const sel = state.selection?.rid
    $('peekCount').textContent = p.total > p.rows.length
      ? `First ${formatCount(p.rows.length)} of ${formatCount(p.total)} rows`
      : `${formatCount(p.total)} ${p.total === 1 ? 'row' : 'rows'}`
    if (!p.rows.length) { $('peekBody').innerHTML = '<p class="muted peek-empty">No rows in view. Clear a filter to see some.</p>'; return }
    const head = p.columns.map(c => `<th title="${escapeHtml(c)}">${escapeHtml(c)}</th>`).join('')
    const body = p.rows.map(r => `<tr data-rid="${r.rid}"${r.rid === sel ? ' class="selected"' : ''}>${
      r.cells.map(v => (v === null ? '<td class="null">null</td>' : `<td title="${escapeHtml(v)}">${escapeHtml(v)}</td>`)).join('')}</tr>`).join('')
    $('peekBody').innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
  }

  async function setPeek(open) {
    peekOpen = open
    ctx.prefs.set('mapPeek', open ? '1' : '0')
    $('peekPanel').hidden = !open
    $('peekToggle').classList.toggle('active', open)
    root.querySelector('.map-wrap').classList.toggle('peek-open', open)
    renderPeek(current)
    if (viewPromise) (await viewPromise).show() // the map got narrower or wider
  }

  // ---- coordinate system card (core/usecases/crs.js) ----
  function renderCrs(state) {
    const g = state.geo
    if (!g) return
    const from = g.override ? 'set by you' : g.crs.unknown ? 'the file does not say' : 'from the file'
    const now = g.override && !g.fileCrs.unknown ? ` · the file says ${g.fileCrs.label}` : ''
    $('crsNow').innerHTML = `Now: <b>${escapeHtml(g.local ? 'none (file coordinates)' : g.crs.label)}</b> <span class="muted">(${escapeHtml(from)}${escapeHtml(now)})</span>`
    $('crsReset').hidden = !g.override
    if (document.activeElement !== $('crsInput')) $('crsInput').value = g.override?.text ?? ''
    $('crsToggle').classList.toggle('attention', !!(g.local || g.note) && !g.override)
  }

  function openCrs() {
    $('mapNote').hidden = true // it sits over the card; the card says the same
    $('crsForm').hidden = false
    $('crsError').hidden = true
    $('crsInput').focus()
  }

  async function applyCrs(text) {
    const err = $('crsError')
    err.hidden = true
    const buttons = [...$('crsForm').querySelectorAll('button')]
    buttons.forEach(b => { b.disabled = true })
    try {
      const res = await ctx.app.setCrs(text)
      if (res?.message) { err.textContent = res.message; err.hidden = false; return }
      $('crsForm').hidden = true
      toast(text ? 'Coordinate system set' : "Back to the file's coordinate system")
    } finally {
      buttons.forEach(b => { b.disabled = false })
    }
  }

  function getView() {
    viewPromise ??= import('./map-view.js').then(({ createMapView }) => createMapView(root, {
      onSelect: rid => ctx.app.select(rid, 'map'),
      onBboxChange: (bbox, filterOn) => ctx.app.setBbox(bbox, filterOn),
      clipboard: ctx.clipboard,
      prefs: ctx.prefs,
    }))
    return viewPromise
  }

  return {
    id: 'map',
    title: 'Map',
    slot: 'tab',
    supports: state => state.status === 'ready' && !!state.geo,
    mount(el, context) {
      root = el
      ctx = context
      el.innerHTML = TEMPLATE
      $('featureCopyWkt').onclick = () => copyGeometry('wkt')
      $('featureCopyWkb').onclick = () => copyGeometry('wkb')
      $('featureClose').onclick = () => ctx.app.select(null)
      $('replaySlider').oninput = e => { pause(); stop = Number(e.target.value); applyStop() }
      $('replayPlay').onclick = () => (timer ? pause() : play())
      $('replayLatest').onclick = () => { pause(); stop = null; applyStop() }
      $('crsToggle').onclick = () => ($('crsForm').hidden ? openCrs() : ($('crsForm').hidden = true))
      $('crsForm').onsubmit = e => { e.preventDefault(); applyCrs($('crsInput').value) }
      $('crsInput').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); applyCrs($('crsInput').value) } }
      $('crsForm').querySelector('.crs-picks').onclick = e => {
        const b = e.target.closest('button[data-crs]')
        if (b) { $('crsInput').value = b.dataset.crs; applyCrs(b.dataset.crs) }
      }
      $('crsUtmUse').onclick = () => {
        const zone = Number($('crsUtmZone').value)
        if (!Number.isInteger(zone) || zone < 1 || zone > 60) { $('crsError').textContent = 'UTM zones go from 1 to 60.'; $('crsError').hidden = false; return }
        const text = `UTM ${zone}${$('crsUtmHemi').value}`
        $('crsInput').value = text
        applyCrs(text)
      }
      $('crsReset').onclick = () => applyCrs(null)
      $('peekToggle').onclick = () => setPeek(!peekOpen)
      $('peekClose').onclick = () => setPeek(false)
      $('peekOpenTable').onclick = () => ctx.showTab('table')
      $('peekBody').onclick = e => {
        const tr = e.target.closest('tr[data-rid]')
        if (tr) ctx.app.select(Number(tr.dataset.rid), 'map')
      }
      peekOpen = ctx.prefs.get('mapPeek') !== '0' // open until the user hides it
      $('peekPanel').hidden = !peekOpen
      $('peekToggle').classList.toggle('active', peekOpen)
      el.querySelector('.map-wrap').classList.toggle('peek-open', peekOpen)
    },
    async show() {
      const mv = await getView()
      mv.show()
    },
    async update(state, changes) {
      current = state
      if (['selection', 'dataset', 'rows', 'shape', 'geo'].some(c => changes.has(c))) renderFeature(state)
      if (changes.has('dataset') || changes.has('geo')) renderCrs(state)
      if (changes.has('dataset')) $('crsForm').hidden = true
      if (['dataset', 'rows', 'view', 'selection'].some(c => changes.has(c))) renderPeek(state)
      const mv = await getView()
      if (changes.has('dataset')) { pause(); stop = null }
      if (['dataset', 'rows', 'shape', 'geo'].some(c => changes.has(c))) {
        mv.setLayer(layerFrom(state), { fit: changes.has('dataset') || changes.has('geo') })
        const g = state.geo
        mv.note(g?.note, g && (g.local || g.note) ? { label: g.override ? 'Change coordinate system' : 'Set coordinate system', run: openCrs } : null)
      }
      if (['dataset', 'rows', 'view', 'shape', 'geo'].some(c => changes.has(c))) {
        rebuildReplay(state)
        await applyStop()
      }
      if (changes.has('bbox') && !state.bbox && mv.bbox) mv.clearBbox()
      if (['bbox', 'dataset', 'rows', 'shape', 'geo'].some(c => changes.has(c))) {
        const box = $('bboxSummary')
        box.innerHTML = state.bbox ? bboxSummaryHtml(state) : ''
        box.hidden = !box.innerHTML
      }
      if (['dataset', 'rows', 'view', 'bbox', 'shape', 'geo'].some(c => changes.has(c))) mv.setVisible(state.bboxFilter ? new Set(state.view) : null)
      if (state.selection && ['selection', 'dataset', 'rows', 'shape', 'geo'].some(c => changes.has(c))) {
        mv.select(state.selection.rid, { fly: changes.has('selection') && state.selection.from !== 'map' })
      }
      if (changes.has('theme')) mv.refreshTheme()
    },
  }
}
