// OVERVIEW · what is in the file.
// Shows:    file facts (rows, row groups, CRS, extent…), what the table holds (one item over time, many
//           items, plain records) with the "Items by" picker and a row per item, a stats card per column,
//           the schema.
// Shapes:   every table.
// Listens:  dataset, rows, view, shape.
// Sends:    app.setItemCol(col).
import './overview.css'
import { escapeHtml, formatBytes, formatCount, formatDate, formatNumber } from '../../core/format.js'
import { columnStats } from '../../core/stats.js'
import { itemKey, itemName } from '../../core/shape.js'
import { getPalette, ROLES } from '../../ui/palettes.js'

const SHAPES = {
  'single-series': 'One item measured over time',
  'multi-series': 'Several items, each measured over time',
  items: 'Several rows per item (no time column)',
  records: 'Plain records (no item to group by)',
}
const MAX_ITEM_ROWS = 500
const ITEM_MEASURES = 3

/** @returns {import('../../ports/index.js').Panel} */
export function createOverviewPanel() {
  let facts, stats, schema, itemsBox, ctx
  return {
    id: 'overview',
    title: 'Overview',
    slot: 'tab',
    supports: state => state.status === 'ready',
    mount(el, context) {
      ctx = context
      el.innerHTML = '<dl id="fileFacts" class="facts"></dl><h3>Items</h3><div id="itemsBox"></div><h3>Columns</h3><div id="statsGrid"></div><h3>Schema</h3><div id="schemaTable" class="table-scroll"></div>'
      facts = el.querySelector('#fileFacts')
      stats = el.querySelector('#statsGrid')
      schema = el.querySelector('#schemaTable')
      itemsBox = el.querySelector('#itemsBox')
      itemsBox.addEventListener('change', e => {
        if (e.target.id !== 'itemsBy') return
        const v = e.target.value
        ctx.app.setItemCol(v === '*auto*' ? null : v)
      })
    },
    update(state, changes) {
      if (['dataset', 'rows', 'shape'].some(c => changes.has(c))) itemsBox.innerHTML = itemsSection(state)
      if (!['dataset', 'rows', 'view'].some(c => changes.has(c))) return
      facts.innerHTML = factList(state).map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')
      stats.innerHTML = statCards(state) || '<p class="muted">No columns to summarise.</p>'
      schema.innerHTML = schemaTable(state.columns)
    },
  }
}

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
  }
  if (geo) items.push(['CRS', geo.crs.label])
  if (long) items.push(['Long format', `pivoted on ${long.keys.join(', ')} → ${long.variables.length} variables (${formatCount(rows.length)} wide rows)`])
  if (geo?.extent) items.push(['Extent (lon/lat)', `[${geo.extent.map(v => +v.toFixed(5)).join(', ')}]`])
  return items
}

function statCards({ columns, rows, view, roles }) {
  let html = ''
  const coords = new Set(roles?.coordinates ?? [])
  const ids = new Set(roles?.rowIds ?? [])
  for (const c of columns) {
    if (c.isGeo) continue
    const s = columnStats(rows, view, c)
    let body
    // Coordinates and row ids: a range or a count, never a mean.
    if (s.numeric && coords.has(c.name)) {
      body = `<div class="stat-value small">coordinate</div><div class="stat-range">${formatNumber(s.min, 6)} → ${formatNumber(s.max, 6)}</div>`
    } else if (s.numeric && ids.has(c.name)) {
      body = `<div class="stat-value small">row id · unique</div><div class="stat-range">${formatNumber(s.min, 0)} → ${formatNumber(s.max, 0)}</div>`
    } else if (s.numeric) {
      body = `<div class="stat-value">μ ${formatNumber(s.mean)}</div><div class="stat-range">min ${formatNumber(s.min)} · max ${formatNumber(s.max)}</div>`
    } else if (s.dateRange) {
      body = `<div class="stat-value small">${escapeHtml(formatDate(s.dateRange[0]))}</div><div class="stat-range">to ${escapeHtml(formatDate(s.dateRange[1]))}</div>`
    } else if (s.top) {
      body = `<div class="stat-value small">${s.distinctCapped ? '>10,000' : formatCount(s.distinct)} distinct</div><div class="stat-range">most common: ${escapeHtml(String(s.top[0]).slice(0, 40))} (${formatCount(s.top[1])})</div>`
    } else {
      body = '<div class="stat-value small">—</div>'
    }
    html += `<div class="stat-box"><div class="stat-label" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</div>${body}<div class="stat-nulls">${s.nulls ? `${formatCount(s.nulls)} null` : 'no nulls'}</div></div>`
  }
  return html
}

function schemaTable(columns) {
  const rows = columns.map(c => `<tr><td>${escapeHtml(c.name)}${c.isGeo ? ' <span class="badge geo">geo</span>' : ''}</td><td>${escapeHtml(c.type)}</td><td>${escapeHtml(c.physical)}</td><td>${c.nullable ? 'yes' : 'no'}</td><td>${escapeHtml(c.codecs.join(', ') || '—')}</td></tr>`)
  return `<table><thead><tr><th>Column</th><th>Type</th><th>Physical</th><th>Nullable</th><th>Compression</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
}

function itemsSection({ shape, columns, rows, numericColumns, source, roles }) {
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
  let summary = `<strong>${escapeHtml(SHAPES[shape.kind])}</strong>`
  if (shape.itemCol) {
    summary += ` · ${formatCount(list.length)} item${list.length === 1 ? '' : 's'} by <code>${escapeHtml(shape.itemCol)}</code>`
    if (shape.labelCol) summary += `, named by <code>${escapeHtml(shape.labelCol)}</code>`
    summary += shape.scope === 'file'
      ? ` · counted over all ${formatCount(shape.rowsChecked ?? source.numRows)} rows of the file`
      : ` · counted in the ${formatCount(rows.length)} loaded rows`
  }
  if (!shape.itemCol || list.length < 2) return `<p class="items-summary">${summary}</p>${select}`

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
  const head = `<tr><th>Item</th>${shape.labelCol ? `<th>${escapeHtml(shape.itemCol)}</th>` : ''}<th>Rows</th>${shape.timeCol ? '<th>First</th><th>Last</th>' : ''}${measures.map(m => `<th>mean ${escapeHtml(m)}</th>`).join('')}</tr>`
  const body = list.slice(0, MAX_ITEM_ROWS).map(it => {
    const acc = sums.get(it.key)
    const color = colorOf.get(it.key)
    const swatch = color ? `<span class="swatch" style="background:${color}"></span>` : '<span class="swatch empty" title="Not in the loaded rows"></span>'
    return `<tr><td>${swatch}${escapeHtml(itemName(it))}</td>${shape.labelCol ? `<td><code>${escapeHtml(String(it.key))}</code></td>` : ''}<td>${formatCount(it.count)}</td>${shape.timeCol ? `<td>${escapeHtml(it.first === null ? '—' : formatDate(it.first))}</td><td>${escapeHtml(it.last === null ? '—' : formatDate(it.last))}</td>` : ''}${measures.map((_, i) => `<td>${acc && acc[i][1] ? formatNumber(acc[i][0] / acc[i][1]) : '—'}</td>`).join('')}</tr>`
  }).join('')
  const more = list.length > MAX_ITEM_ROWS ? `<p class="muted small">First ${MAX_ITEM_ROWS} of ${formatCount(list.length)} items.</p>` : ''
  const partial = shape.fileItems && shape.items.length < shape.fileItems.length ? `<p class="muted small">${formatCount(shape.items.length)} of these items are in the loaded rows; means use loaded rows only. Load more rows to see the rest on the map and charts.</p>` : ''
  return `<p class="items-summary">${summary}</p>${select}<div class="table-scroll items-table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>${more}${partial}`
}
