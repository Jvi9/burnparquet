// OVERVIEW · what is in the file, most important first.
// Shows:    a headline (rows, columns by role, what the table holds, time span, where), the data checks
//           (core/quality.js: swapped coordinates, empty / constant / duplicate columns, gaps, items that
//           stopped early, flagged readings), the items with the "Items by" picker and a row per item
//           (time step, gaps, flags), a card per measure with its histogram; then, folded away, every column
//           (role, type, nulls, summary, storage) and the file details (Parquet version, row groups…).
// Shapes:   every table.
// Listens:  dataset, rows, view, shape.
// Sends:    app.setItemCol(col).
import './overview.css'
import { escapeHtml, formatBytes, formatCount, formatDate, formatNumber } from '../../core/format.js'
import { columnStats, histogram } from '../../core/stats.js'
import { itemKey, itemName } from '../../core/shape.js'
import { describeDuration, describeStep } from '../../core/quality.js'
import { getPalette, ROLES } from '../../ui/palettes.js'

const SHAPES = {
  'single-series': 'One item measured over time',
  'multi-series': 'Several items, each measured over time',
  items: 'Several rows per item (no time column)',
  records: 'Plain records (no item to group by)',
}
const MAX_ITEM_ROWS = 500
const ITEM_MEASURES = 3
const MAX_MEASURE_CARDS = 12

/** @returns {import('../../ports/index.js').Panel} */
export function createOverviewPanel() {
  let headline, checks, measures, itemsBox, columnsBox, columnsTable, factsBox, ctx
  let current = null
  const renderColumns = () => { if (columnsBox.open && current) columnsTable.innerHTML = columnsTableHtml(current) }
  return {
    id: 'overview',
    title: 'Overview',
    slot: 'tab',
    supports: state => state.status === 'ready',
    mount(el, context) {
      ctx = context
      el.innerHTML = `
        <div id="ovHeadline" class="ov-headline"></div>
        <section id="checksBox" class="ov-checks" hidden></section>
        <section id="itemsBox" class="ov-section"></section>
        <section class="ov-section"><h3 id="measuresTitle">Measures</h3><div id="statsGrid"></div></section>
        <details id="columnsBox" class="ov-details"><summary>All columns</summary><div id="columnsTable" class="table-scroll"></div></details>
        <details id="factsBox" class="ov-details"><summary>File details</summary><dl id="fileFacts" class="facts"></dl></details>`
      headline = el.querySelector('#ovHeadline')
      checks = el.querySelector('#checksBox')
      measures = el.querySelector('#statsGrid')
      itemsBox = el.querySelector('#itemsBox')
      columnsBox = el.querySelector('#columnsBox')
      columnsTable = el.querySelector('#columnsTable')
      factsBox = el.querySelector('#fileFacts')
      // Every column's stats cost a pass over the rows each: only while the section is open.
      columnsBox.addEventListener('toggle', renderColumns)
      itemsBox.addEventListener('change', e => {
        if (e.target.id !== 'itemsBy') return
        const v = e.target.value
        ctx.app.setItemCol(v === '*auto*' ? null : v)
      })
    },
    update(state, changes) {
      current = state
      if (['dataset', 'rows', 'shape', 'view', 'geo'].some(c => changes.has(c))) headline.innerHTML = headlineHtml(state)
      if (['dataset', 'rows', 'shape', 'geo'].some(c => changes.has(c))) {
        itemsBox.innerHTML = itemsSection(state)
        checks.innerHTML = checksHtml(state)
        checks.hidden = !checks.innerHTML
      }
      if (!['dataset', 'rows', 'view', 'geo'].some(c => changes.has(c))) return
      const cards = measureCards(state)
      measures.innerHTML = cards || '<p class="muted small">No numeric measures. Text, dates, coordinates and ids are listed under All columns.</p>'
      factsBox.innerHTML = factList(state).map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')
      renderColumns()
    },
  }
}

// ---- headline ---------------------------------------------------------------------------

/** What each column is for: geometry, time, item, coordinate, row id, measure, or other. */
function roleOf(state) {
  const { shape, timeCol, roles, numericColumns } = state
  const coords = new Set(roles?.coordinates ?? [])
  const ids = new Set(roles?.rowIds ?? [])
  const measures = new Set(numericColumns)
  return c => {
    if (c.isGeo) return 'geometry'
    if (c.name === timeCol) return 'time'
    if (shape?.itemCol && c.name === shape.itemCol) return 'item'
    if (shape?.labelCol && c.name === shape.labelCol) return 'item name'
    if (coords.has(c.name)) return 'coordinate'
    if (ids.has(c.name)) return 'row id'
    if (measures.has(c.name)) return 'measure'
    return ''
  }
}

const tile = (label, value, sub = '', cls = '') => `<div class="ov-tile${cls ? ` ${cls}` : ''}"><div class="ov-tile-label">${escapeHtml(label)}</div><div class="ov-tile-value">${value}</div>${sub ? `<div class="ov-tile-sub">${sub}</div>` : ''}</div>`

function headlineHtml(state) {
  const { source, rows, rawRows, columns, numericColumns, shape, timeCol, geo, view } = state
  const tiles = []
  const loaded = (rawRows ?? rows).length
  const rowsSub = loaded < source.numRows ? `${formatCount(loaded)} loaded` : state.long ? `${formatCount(rows.length)} after pivot` : ''
  tiles.push(tile('Rows', formatCount(source.numRows), escapeHtml(rowsSub)))

  const role = roleOf(state)
  const counts = new Map()
  for (const c of columns) { const r = role(c) || 'other'; counts.set(r, (counts.get(r) ?? 0) + 1) }
  const order = ['measure', 'time', 'item', 'geometry', 'coordinate', 'row id', 'other']
  const plural = { measure: 'measures', coordinate: 'coordinates', 'row id': 'row ids' }
  const parts = order.filter(r => counts.has(r)).map(r => `${counts.get(r)} ${counts.get(r) > 1 ? plural[r] ?? r : r}`)
  tiles.push(tile('Columns', formatCount(columns.length), escapeHtml(parts.join(' · '))))

  if (shape) {
    const list = shape.fileItems ?? shape.items
    const value = shape.itemCol && list.length > 1 ? `${formatCount(list.length)} items` : shape.kind === 'single-series' ? 'One series' : 'Records'
    const sub = shape.itemCol && list.length > 1 ? `by <code>${escapeHtml(shape.itemCol)}</code>${timeCol ? ', over time' : ''}` : escapeHtml(SHAPES[shape.kind])
    tiles.push(tile('Holds', value, sub))
  }

  if (timeCol) {
    const s = columnStats(rows, view, { name: timeCol, isGeo: false })
    const range = s.dateRange ?? (s.numeric ? [s.min, s.max] : null)
    if (range) {
      const days = s.dateRange ? (s.dateRange[1].getTime() - s.dateRange[0].getTime()) / 86_400_000 : null
      const span = days === null ? '' : days >= 2 ? `${formatNumber(Math.round(days))} days` : days * 24 >= 2 ? `${formatNumber(Math.round(days * 24))} hours` : ''
      const fmt = v => escapeHtml(s.dateRange ? formatDate(v).slice(0, 10) : formatNumber(v))
      tiles.push(tile('Time span', `${fmt(range[0])} <span class="muted">→</span> ${fmt(range[1])}`, `${span ? `${escapeHtml(span)} · ` : ''}<code>${escapeHtml(timeCol)}</code>`, 'wide'))
    }
  }

  if (geo) {
    const warn = !geo.projection || geo.note
    const ext = geo.extent ? `[${geo.extent.map(v => +v.toFixed(2)).join(', ')}]` : ''
    const label = `${escapeHtml(geo.crs.label)}${geo.override ? ' <span class="muted">(set by you)</span>' : ''}`
    tiles.push(tile('Where', label, warn ? escapeHtml(geo.note ?? 'not placed on the map') : escapeHtml(ext), `wide${warn ? ' warn' : ''}`))
  }

  if (!numericColumns.length && !shape?.itemCol) tiles.push(tile('Charts', 'none', 'no numeric measures'))
  return tiles.join('')
}

// ---- data checks ------------------------------------------------------------------------

function checksHtml({ quality }) {
  const list = quality?.checks ?? []
  if (!list.length) return ''
  const sorted = [...list].sort((a, b) => (a.level === b.level ? 0 : a.level === 'warn' ? -1 : 1))
  const items = sorted.map(c => `<li class="check-${c.level}"><span class="check-dot"></span><div><div>${escapeHtml(c.title)}</div>${c.detail ? `<div class="check-detail">${escapeHtml(c.detail)}</div>` : ''}</div></li>`).join('')
  const warns = list.filter(c => c.level === 'warn').length
  return `<h3>Data checks <span class="muted small">${warns ? `${warns} to look at` : 'nothing serious'} · loaded rows</span></h3><ul class="check-list">${items}</ul>`
}

// ---- measures ---------------------------------------------------------------------------

function measureCards(state) {
  const { columns, rows, view, numericColumns, shape } = state
  const skip = new Set([shape?.itemCol, shape?.labelCol])
  const names = numericColumns.filter(c => !skip.has(c))
  let html = ''
  for (const name of names.slice(0, MAX_MEASURE_CARDS)) {
    const c = columns.find(x => x.name === name)
    if (!c) continue
    const s = columnStats(rows, view, c)
    const body = s.numeric
      ? `<div class="stat-value">μ ${formatNumber(s.mean)}</div>${histogramSvg(histogram(rows, view, name, s.min, s.max), s.mean)}<div class="stat-range">min ${formatNumber(s.min)} · max ${formatNumber(s.max)}</div>`
      : '<div class="stat-value small">no values</div>'
    const nulls = s.nulls ? `${formatCount(s.nulls)} null (${formatNumber((100 * s.nulls) / Math.max(1, s.nulls + s.count), 0)}%)` : 'no nulls'
    html += `<div class="stat-box${s.count ? '' : ' empty'}"><div class="stat-label" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</div>${body}<div class="stat-nulls">${nulls}</div></div>`
  }
  if (names.length > MAX_MEASURE_CARDS) html += `<div class="stat-box more"><div class="stat-value small">+${formatCount(names.length - MAX_MEASURE_CARDS)} more</div><div class="stat-range">under All columns</div></div>`
  return html
}

/** The distribution of a measure as bars, with the mean marked; each bar says its range and count on hover. */
function histogramSvg(h, mean) {
  if (!h) return ''
  const W = 200, H = 52
  const peak = Math.max(1, ...h.counts) // counts has at most 30 entries
  const bw = W / h.counts.length
  const x = v => ((v - h.edges[0]) / (h.edges[h.edges.length - 1] - h.edges[0])) * W
  const bars = h.counts.map((c, i) => {
    const bh = c ? Math.max(1.5, (c / peak) * (H - 2)) : 0
    const range = h.integer ? formatNumber(h.edges[i] + 0.5) : `${formatNumber(h.edges[i], 3)} to ${formatNumber(h.edges[i + 1], 3)}`
    return `<rect x="${(i * bw + 0.5).toFixed(2)}" y="${(H - bh).toFixed(2)}" width="${Math.max(0.5, bw - 1).toFixed(2)}" height="${bh.toFixed(2)}"><title>${escapeHtml(range)}: ${formatCount(c)} row${c === 1 ? '' : 's'}</title></rect>`
  }).join('')
  const m = mean === null ? '' : `<line class="hist-mean" x1="${x(mean).toFixed(2)}" x2="${x(mean).toFixed(2)}" y1="0" y2="${H}"><title>mean ${escapeHtml(formatNumber(mean))}</title></line>`
  return `<svg class="hist" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Distribution">${bars}${m}</svg>`
}

// ---- all columns (folded) -------------------------------------------------------------------

function columnsTableHtml(state) {
  const { columns, rows, view } = state
  const role = roleOf(state)
  const body = columns.map(c => {
    const s = c.isGeo ? null : columnStats(rows, view, c)
    let summary = ''
    if (!s) summary = 'geometry'
    else if (!s.count) summary = '<span class="warn-text">all empty</span>'
    else if (s.numeric && ['coordinate', 'row id'].includes(role(c))) summary = `${formatNumber(s.min, 6)} → ${formatNumber(s.max, 6)}`
    else if (s.numeric) summary = s.min === s.max ? `always ${formatNumber(s.min)}` : `μ ${formatNumber(s.mean)} · ${formatNumber(s.min)} → ${formatNumber(s.max)}`
    else if (s.dateRange) summary = `${escapeHtml(formatDate(s.dateRange[0]))} → ${escapeHtml(formatDate(s.dateRange[1]))}`
    else if (s.top) summary = s.distinct === 1 ? `always “${escapeHtml(String(s.top[0]).slice(0, 40))}”` : `${s.distinctCapped ? '>10,000' : formatCount(s.distinct)} distinct · most common “${escapeHtml(String(s.top[0]).slice(0, 30))}” (${formatCount(s.top[1])})`
    const nulls = !s ? '' : s.nulls ? formatCount(s.nulls) : '—'
    const r = role(c)
    return `<tr><td><strong>${escapeHtml(c.name)}</strong></td><td>${r ? `<span class="role role-${r.replace(' ', '-')}">${escapeHtml(r)}</span>` : ''}</td><td>${escapeHtml(c.type)}</td><td class="num">${nulls}</td><td class="summary">${summary}</td><td class="muted">${escapeHtml(c.physical)}${c.codecs.length ? ` · ${escapeHtml(c.codecs.join(', '))}` : ''}</td></tr>`
  })
  return `<table><thead><tr><th>Column</th><th>Role</th><th>Type</th><th>Nulls</th><th>Values (rows in view)</th><th>Storage</th></tr></thead><tbody>${body.join('')}</tbody></table>`
}

// ---- file details (folded) ------------------------------------------------------------------

function factList({ file, source, columns, rows, rawRows, long, geo }) {
  const items = [['File', file.name], ['Size', formatBytes(file.size)]]
  if (source.kind === 'parquet') {
    const md = source.meta.metadata
    items.push(
      ['Rows in file', formatCount(source.numRows)],
      ['Rows loaded', formatCount((rawRows ?? rows).length)],
      ['Row groups', formatCount(md.row_groups.length)],
      ['Columns', String(columns.length)],
      ['Parquet version', String(md.version)],
      ['Created by', md.created_by ?? '—'],
    )
    const gm = source.meta.geoMeta
    if (gm) items.push(['GeoParquet', `version ${gm.version ?? '?'} · primary column "${gm.primary_column ?? '?'}"`])
  } else {
    items.push(['Rows', formatCount(rows.length)], ['Columns', String(columns.length)])
    if (source.kind === 'csv') {
      items.push(['Delimiter', source.meta.delimiter])
      const g = source.meta.geometryFrom
      if (g) items.push(['Geometry', Array.isArray(g) ? `points from ${g.join(', ')}` : `parsed from "${g}" (WKT/WKB)`])
    }
    if (source.kind === 'gpkg') {
      items.push(['Layer', source.meta.layer])
      if (source.meta.geometryType) items.push(['Geometry type', source.meta.geometryType])
      if (source.meta.otherLayers.length) items.push(['Other layers (not shown)', source.meta.otherLayers.join(', ')])
    }
    if (source.kind === 'shapefile') {
      items.push(['Shape type', source.meta.shapeType])
      if (source.meta.encoding) items.push(['Text encoding', source.meta.encoding])
      if (source.meta.missing.length) items.push(['Missing', source.meta.missing.map(x => `.${x}`).join(', ')])
    }
  }
  if (geo) items.push(['CRS', geo.override ? `${geo.crs.label} (set by you)` : geo.crs.label])
  if (geo?.override) items.push(['CRS in the file', geo.fileCrs.label])
  if (long) items.push(['Long format', `pivoted on ${long.keys.join(', ')} → ${long.variables.length} variables (${formatCount(rows.length)} wide rows)`])
  if (geo?.extent) items.push(['Extent (lon/lat)', `[${geo.extent.map(v => +v.toFixed(5)).join(', ')}]`])
  return items
}

// ---- items ----------------------------------------------------------------------------------

function itemsSection({ shape, columns, rows, numericColumns, source, roles, quality }) {
  if (!shape) return ''
  const candidates = new Set(shape.candidates.map(c => c.col))
  const auto = !shape.forced ? `Automatic (${shape.itemCol ?? 'none found'})` : 'Automatic'
  const options = [['*auto*', auto], ['', 'None (no items)']]
  const notItems = new Set([...(roles?.coordinates ?? []), ...(roles?.rowIds ?? [])])
  for (const c of columns) {
    if (c.isGeo && !candidates.has(c.name)) continue
    if (notItems.has(c.name) && c.name !== shape.itemCol) continue
    if (candidates.has(c.name) || /string|utf8|text|int/i.test(c.type) || c.name === shape.itemCol) options.push([c.name, c.name])
  }
  const current = shape.forced ? (shape.itemCol ?? '') : '*auto*'
  const select = `<label class="items-by">Items by <select id="itemsBy">${options.map(([v, t]) => `<option value="${escapeHtml(v)}"${v === current ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select></label>`

  const list = shape.fileItems ?? shape.items
  if (!shape.itemCol || list.length < 2) {
    // No items: one quiet line, the picker still at hand.
    return `<p class="items-summary muted">${escapeHtml(SHAPES[shape.kind])}. ${select}</p>`
  }
  let summary = `${formatCount(list.length)} items by <code>${escapeHtml(shape.itemCol)}</code>`
  if (shape.labelCol) summary += `, named by <code>${escapeHtml(shape.labelCol)}</code>`
  summary += shape.scope === 'file'
    ? ` · counted over all ${formatCount(shape.rowsChecked ?? source.numRows)} rows of the file`
    : ` · counted in the ${formatCount(rows.length)} loaded rows`

  // Per item: rows, time span, and the mean of a few measures over the loaded rows.
  const measures = numericColumns.filter(c => c !== shape.itemCol && c !== shape.labelCol).slice(0, ITEM_MEASURES)
  const sums = new Map()
  for (const r of rows) {
    const k = itemKey(r[shape.itemCol])
    if (k === null) continue
    let acc = sums.get(k)
    if (!acc) sums.set(k, (acc = measures.map(() => [0, 0])))
    measures.forEach((m, i) => { const v = r[m]; if (typeof v === 'number' && Number.isFinite(v)) { acc[i][0] += v; acc[i][1]++ } })
  }
  const colors = getPalette(ROLES.series, shape.items.length)
  const colorOf = new Map(shape.items.map((it, i) => [it.key, colors[i]]))
  const tq = quality?.time
  const flags = quality?.anomalies?.byItem
  const head = `<tr><th>Item</th>${shape.labelCol ? `<th>${escapeHtml(shape.itemCol)}</th>` : ''}<th>Rows</th>${shape.timeCol ? '<th>First</th><th>Last</th>' : ''}${tq ? '<th>Step</th><th>Gaps</th>' : ''}${flags ? '<th>Flagged</th>' : ''}${measures.map(m => `<th>mean ${escapeHtml(m)}</th>`).join('')}</tr>`
  const body = list.slice(0, MAX_ITEM_ROWS).map(it => {
    const acc = sums.get(it.key)
    const color = colorOf.get(it.key)
    const swatch = color ? `<span class="swatch" style="background:${color}"></span>` : '<span class="swatch empty" title="Not in the loaded rows"></span>'
    const t = tq?.items.get(it.key)
    const last = t?.behind ? `<td class="warn-text" title="Stopped ${escapeHtml(describeDuration(t.behind))} before the others">${escapeHtml(formatDate(it.last))}</td>` : `<td>${escapeHtml(it.last === null ? '—' : formatDate(it.last))}</td>`
    const timeCells = tq ? `<td>${escapeHtml(t ? describeStep(t.step) : '—')}</td><td>${t?.gaps.length ? `<span class="warn-text">${t.gaps.length}</span>` : '—'}</td>` : ''
    const flagCell = flags ? `<td>${flags.get(it.key) ? `<span class="warn-text">${formatCount(flags.get(it.key))}</span>` : '—'}</td>` : ''
    return `<tr><td>${swatch}${escapeHtml(itemName(it))}</td>${shape.labelCol ? `<td><code>${escapeHtml(String(it.key))}</code></td>` : ''}<td>${formatCount(it.count)}</td>${shape.timeCol ? `<td>${escapeHtml(it.first === null ? '—' : formatDate(it.first))}</td>${last}` : ''}${timeCells}${flagCell}${measures.map((_, i) => `<td>${acc && acc[i][1] ? formatNumber(acc[i][0] / acc[i][1]) : '—'}</td>`).join('')}</tr>`
  }).join('')
  const more = list.length > MAX_ITEM_ROWS ? `<p class="muted small">First ${MAX_ITEM_ROWS} of ${formatCount(list.length)} items.</p>` : ''
  const partial = shape.fileItems && shape.items.length < shape.fileItems.length ? `<p class="muted small">${formatCount(shape.items.length)} of these items are in the loaded rows; means use loaded rows only. Load more rows to see the rest on the map and charts.</p>` : ''
  return `<div class="items-head"><h3>Items</h3>${select}</div><p class="items-summary">${summary}</p><div class="table-scroll items-table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>${more}${partial}`
}
