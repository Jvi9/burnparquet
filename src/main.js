// BurnParquet: wires file sources, reading, and the views (map, table, charts, overview, record).
import './styles.css'
import { openParquet, PAGE_ROWS, detectLongFormat, pivotLongToWide, parseJsonData, inferColumns } from './reader.js'
import { resolveCrs, makeProjection, buildFeatures, bboxIntersects, isLonLatBbox } from './geo.js'
import { setupFileSources, renderFileTree, markActive, SUPPORTED } from './files.js'
import { createTable } from './table.js'
import { createCharts } from './charts.js'
import { renderOverview } from './overview.js'
import { highlightJson, toPlain } from './record.js'
import { setupPwa } from './pwa.js'
import { setupThemes } from './theme.js'
import { copyText, debounce, escapeHtml, formatBytes, isDate, looksLikeTimeColumn, toast } from './util.js'

const $ = id => document.getElementById(id)

// The map module (MapLibre) is the biggest part of the app; load it only when a file has geometry.
let mapView = null
async function getMapView() {
  if (!mapView) {
    const { createMapView } = await import('./map.js')
    mapView = createMapView({ onSelect: select, onBboxChange })
  }
  return mapView
}

const state = {
  entry: null, file: null, source: null,
  rawRows: null, long: null, // long format: original rows and key columns
  rows: [], columns: [], numericColumns: [], timeCol: null,
  geo: null, // { column, crs, projection, features, bboxes, extent }
  view: [], sort: null, selected: null, bbox: null, bboxFilter: false,
  tab: 'table', dirty: new Set(),
}

const table = createTable({ onSelect: select, onSort: sortBy })
const charts = createCharts({ onSelect: select })

// ---- opening files -----------------------------------------------------------

let filterTree = () => {}
let token = 0

function onFiles(files, folderName, openFirst = false) {
  const list = files.filter(f => !f.path.startsWith('.'))
  $('folderName').textContent = folderName ? `📁 ${folderName}` : `${list.length} file${list.length === 1 ? '' : 's'}`
  $('fileSearch').hidden = list.length < 2
  $('fileSearch').value = ''
  filterTree = renderFileTree(list, { onOpen: openEntry, activePath: state.entry?.path })
  $('sidebarFiles').hidden = false
  const first = list.find(f => SUPPORTED.test(f.path))
  if (openFirst && first) openEntry(first)
}

async function openEntry(entry) {
  const my = ++token
  markActive(entry.path)
  showLoading(`Opening ${entry.path}…`)
  try {
    const file = await entry.getFile()
    const ext = file.name.split('.').pop().toLowerCase()
    let source, rows, columns, recordOnly = null
    if (['parquet', 'geoparquet', 'pq'].includes(ext)) {
      source = await openParquet(file)
      rows = await source.readRows(0, Math.min(PAGE_ROWS, source.numRows))
      columns = source.columns
    } else {
      const text = await file.text()
      let parsed
      try { parsed = parseJsonData(text) } catch { parsed = { kind: 'text', data: text, rows: null } }
      source = { kind: parsed.kind }
      if (parsed.rows) { rows = parsed.rows; columns = inferColumns(rows) } else recordOnly = parsed
    }
    if (my !== token) return // a newer file was opened meanwhile

    Object.assign(state, {
      entry, file, source, rawRows: null, long: null, geo: null, view: [], sort: null, selected: null,
      bbox: null, bboxFilter: false,
    })
    mapView?.clearBbox()
    if (recordOnly) { showRecordOnly(recordOnly); return }

    state.columns = columns
    await setRows(rows, { fresh: true })
    if (my !== token) return
    showViewer()
  } catch (e) {
    console.error(e)
    if (my === token) showError(entry.path, e)
  }
}

/** Sets the rows (after a new file or "load more"), handling long format and geometry. */
async function setRows(rows, { fresh }) {
  const names = state.columns.map(c => c.name)
  const geoCols = state.columns.filter(c => c.isGeo)
  const longKeys = geoCols.length ? null : detectLongFormat(names)
  if (longKeys) {
    state.rawRows = rows
    const pivot = pivotLongToWide(rows, longKeys)
    state.long = { keys: longKeys, variables: pivot.variables }
    state.rows = pivot.rows
    state.displayColumns = inferColumns(pivot.rows).map(c => ({ ...c, physical: '(pivoted)' }))
  } else {
    state.rows = rows
    state.displayColumns = state.columns
  }

  const cols = state.displayColumns
  state.numericColumns = cols.filter(c => !c.isGeo && state.rows.some(r => typeof r[c.name] === 'number' && Number.isFinite(r[c.name]))).map(c => c.name)
  state.timeCol = cols.find(c => state.rows.some(r => isDate(r[c.name])))?.name
    ?? cols.find(c => looksLikeTimeColumn(c.name) && state.rows.some(r => typeof r[c.name] === 'string' && !Number.isNaN(Date.parse(r[c.name]))))?.name
    ?? null

  if (fresh) charts.reset(state.numericColumns)
  await setupGeo(geoCols, fresh)
  recomputeView({ resetPage: fresh })
}

async function setupGeo(geoCols, fresh) {
  if (!geoCols.length) { state.geo = null; mapView?.setLayer(null); return }
  const primary = state.source.geoMeta?.primary_column
  const column = geoCols.find(c => c.name === primary) ?? geoCols[0]
  const crs = resolveCrs(column, { geoMeta: state.source.geoMeta, kv: state.source.kv })
  const projection = fresh || !state.geo ? await makeProjection(crs) : state.geo.projection
  state.geo = { column: column.name, crs, projection, features: [], bboxes: [], extent: null, note: null }
  if (!projection) {
    state.geo.note = crs.unknown
      ? `The file does not say which coordinate system it uses (${crs.label}), so it cannot be placed on the map.`
      : `Could not resolve ${crs.label} (offline, or not a known EPSG code), so the data cannot be placed on the map.`
    return
  }
  const built = buildFeatures(state.rows, column.name, projection)
  Object.assign(state.geo, built)
  if (built.extent && !isLonLatBbox(built.extent)) {
    state.geo.note = `Coordinates are outside lon/lat range after using ${crs.label}. The file's CRS is probably wrong.`
  }
}

async function loadMore() {
  const src = state.source
  const loaded = state.rawRows?.length ?? state.rows.length
  if (src?.kind !== 'parquet' || loaded >= src.numRows) return
  const btn = $('loadMore')
  btn.disabled = true
  btn.textContent = 'Loading…'
  try {
    const next = await src.readRows(loaded, Math.min(loaded + PAGE_ROWS, src.numRows))
    const all = (state.rawRows ?? state.rows).concat(next)
    await setRows(all, { fresh: false })
    await refreshMapLayer(false)
    renderHeader()
  } catch (e) {
    toast(`Could not read more rows: ${e.message}`)
  } finally {
    btn.disabled = false
  }
}

// ---- view: filter + sort --------------------------------------------------------

function recomputeView({ resetPage = false } = {}) {
  let view = state.rows.map((_, i) => i)
  if (state.bboxFilter && state.bbox && state.geo?.bboxes.length) {
    view = view.filter(i => state.geo.bboxes[i] && bboxIntersects(state.geo.bboxes[i], state.bbox))
  }
  if (state.sort) {
    const { col, dir } = state.sort
    const rows = state.rows
    view.sort((a, b) => compare(rows[a][col], rows[b][col]) * dir)
  }
  state.view = view
  state.resetPage = resetPage
  state.dirty = new Set(['table', 'charts', 'overview', 'map'])
  renderActive()
  renderHeader()
}

function compare(a, b) {
  const an = a === null || a === undefined, bn = b === null || b === undefined
  if (an || bn) return an && bn ? 0 : an ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (isDate(a) && isDate(b)) return a - b
  if (typeof a === 'object' || typeof b === 'object') return 0
  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

function sortBy(col) {
  const column = state.displayColumns.find(c => c.name === col)
  if (column?.isGeo) return
  const s = state.sort
  state.sort = s?.col === col ? (s.dir === 1 ? { col, dir: -1 } : null) : { col, dir: 1 }
  recomputeView()
}

function onBboxChange(bbox, filterOn) {
  state.bbox = bbox
  const was = state.bboxFilter
  state.bboxFilter = !!bbox && filterOn
  if (was || state.bboxFilter) recomputeView({ resetPage: true })
}

// ---- rendering ------------------------------------------------------------------

function renderActive() {
  const t = state.tab
  if (!state.dirty.has(t) && t !== 'map') return
  state.dirty.delete(t)
  if (t === 'table') {
    table.render({ columns: state.displayColumns, rows: state.rows, view: state.view, sort: state.sort, selected: state.selected, resetPage: state.resetPage })
    state.resetPage = false
  } else if (t === 'charts') {
    charts.render({ numericColumns: state.numericColumns, timeCol: state.timeCol, rows: state.rows, view: state.view })
    if (state.selected !== null) charts.select(state.selected)
  } else if (t === 'overview') {
    const extra = []
    if (state.long) extra.push(['Long format', `pivoted on ${state.long.keys.join(', ')} → ${state.long.variables.length} variables (${state.rows.length.toLocaleString('en-US')} wide rows)`])
    if (state.geo?.extent) extra.push(['Extent (lon/lat)', `[${state.geo.extent.map(v => +v.toFixed(5)).join(', ')}]`])
    renderOverview({ file: state.file, source: state.source, columns: state.displayColumns, rows: state.rows, view: state.view, crs: state.geo?.crs, extra })
  } else if (t === 'map') {
    if (mapView) mapView.setVisible(state.bboxFilter ? new Set(state.view) : null)
  }
}

async function refreshMapLayer(fit) {
  if (!state.geo) return
  const mv = await getMapView()
  const g = state.geo
  mv.setLayer(g.projection ? {
    features: g.features, bboxes: g.bboxes, extent: g.extent, projection: g.projection, crs: g.crs,
    numericColumns: state.numericColumns, getValue: (rid, col) => state.rows[rid]?.[col],
  } : null, { fit })
  mv.note(g.note)
  mv.setVisible(state.bboxFilter ? new Set(state.view) : null)
  if (state.selected !== null) mv.select(state.selected)
}

function renderHeader() {
  const src = state.source
  $('fileTitle').textContent = state.entry.path
  const badges = [formatBytes(state.file.size)]
  if (src.kind === 'parquet') {
    const loaded = (state.rawRows ?? state.rows).length
    badges.push(loaded < src.numRows ? `${loaded.toLocaleString('en-US')} of ${src.numRows.toLocaleString('en-US')} rows loaded` : `${src.numRows.toLocaleString('en-US')} rows`)
    if (state.long) badges.push(`${state.rows.length.toLocaleString('en-US')} rows after pivot`)
    $('loadMore').hidden = loaded >= src.numRows
    $('loadMore').textContent = `Load next ${Math.min(PAGE_ROWS, src.numRows - loaded).toLocaleString('en-US')} rows`
  } else {
    badges.push(`${state.rows.length.toLocaleString('en-US')} rows`)
    $('loadMore').hidden = true
  }
  badges.push(`${state.displayColumns.length} columns`)
  if (state.geo) badges.push(`🌍 ${state.geo.crs.label}`)
  if (state.long) badges.push(`pivoted from long format (${state.long.variables.length} variables)`)
  $('fileBadges').innerHTML = badges.map(b => `<span class="badge">${escapeHtml(b)}</span>`).join('')

  const chip = $('filterChip')
  chip.hidden = !state.bboxFilter
  if (state.bboxFilter) $('filterChipText').textContent = `BBox filter: ${state.view.length.toLocaleString('en-US')} of ${state.rows.length.toLocaleString('en-US')} rows`
}

function setTab(tab) {
  state.tab = tab
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('active', b.dataset.tab === tab)
  for (const p of document.querySelectorAll('.panel')) p.hidden = p.id !== `panel-${tab}`
  if (tab === 'map') getMapView().then(mv => { mv.show(); renderActive() })
  else renderActive()
}

function select(rid, from) {
  state.selected = rid
  table.select(rid)
  if (state.tab === 'charts') charts.select(rid)
  else state.dirty.add('charts')
  mapView?.select(rid, { fly: from !== 'map' })
  showRecord(state.rows[rid], `Row ${rid + 1}`)
}

function showRecord(value, title) {
  $('recordPanel').hidden = false
  $('recordTitle').textContent = title
  $('jsonViewer').innerHTML = highlightJson(value)
  $('copyJson').onclick = () => copyText(JSON.stringify(toPlain(value), null, 2), 'JSON copied')
}

// ---- screens --------------------------------------------------------------------

function showLoading(text) {
  $('welcome').hidden = true
  $('viewer').hidden = true
  $('message').hidden = false
  $('message').innerHTML = `<div class="spinner"></div><p>${escapeHtml(text)}</p>`
}

function showError(path, e) {
  $('viewer').hidden = true
  $('message').hidden = false
  $('message').innerHTML = `<h3>Could not open ${escapeHtml(path)}</h3><p class="muted">${escapeHtml(e?.message ?? String(e))}</p>`
}

async function showViewer() {
  $('message').hidden = true
  $('welcome').hidden = true
  $('viewer').hidden = false
  $('viewer').classList.remove('record-only')
  $('recordPanel').hidden = true
  const hasGeo = !!state.geo
  $('tab-map').hidden = !hasGeo
  $('tab-charts').hidden = !state.numericColumns.length
  renderHeader()
  if (hasGeo) await refreshMapLayer(true)
  setTab(hasGeo ? 'map' : 'table')
}

function showRecordOnly(parsed) {
  $('message').hidden = true
  $('welcome').hidden = true
  $('viewer').hidden = false
  $('viewer').classList.add('record-only')
  $('fileTitle').textContent = state.entry.path
  $('fileBadges').innerHTML = `<span class="badge">${escapeHtml(formatBytes(state.file.size))}</span><span class="badge">${parsed.kind === 'text' ? 'text' : 'JSON'}</span>`
  $('loadMore').hidden = true
  $('filterChip').hidden = true
  for (const p of document.querySelectorAll('.panel')) p.hidden = true
  if (parsed.kind === 'text') {
    $('recordPanel').hidden = false
    $('recordTitle').textContent = 'File contents'
    $('jsonViewer').textContent = parsed.data
    $('copyJson').onclick = () => copyText(parsed.data, 'Text copied')
  } else showRecord(parsed.data, 'File contents')
}

// ---- samples (website only) --------------------------------------------------

async function setupSamples() {
  const btns = document.querySelectorAll('.try-samples')
  if (!location.protocol.startsWith('http')) return
  try {
    const res = await fetch('./samples/index.json')
    if (!res.ok) return
    const names = await res.json()
    const files = names.map(name => ({
      path: `samples/${name}`,
      getFile: async () => new File([await (await fetch(`./samples/${name}`)).blob()], name),
    }))
    btns.forEach(b => { b.hidden = false; b.onclick = () => onFiles(files, 'samples', true) })
  } catch { /* no samples */ }
}

// ---- start ---------------------------------------------------------------------

for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => setTab(b.dataset.tab)
$('loadMore').onclick = loadMore
$('fileSearch').oninput = debounce(e => filterTree(e.target.value), 100)
$('clearFilter').onclick = () => { mapView?.clearBbox(); onBboxChange(null, false) }
$('closeRecord').onclick = () => { $('recordPanel').hidden = true }
window.addEventListener('resize', debounce(() => { if (state.tab === 'map') mapView?.show() }, 150))

setupFileSources({ onFiles })
setupThemes(() => {
  mapView?.refreshTheme()
  if (state.tab === 'charts') charts.redraw()
  else state.dirty.add('charts')
})
setupPwa()
setupSamples()
if (!('showDirectoryPicker' in window)) $('folderHint').hidden = false

// Kept for debugging from the console.
window.burnparquet = { state }
