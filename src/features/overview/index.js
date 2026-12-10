// OVERVIEW · what is in the file.
// Shows:    file facts (rows, row groups, CRS, extent…), a stats card per column, the schema.
// Shapes:   every table.
// Listens:  dataset, rows, view.
// Sends:    nothing.
import './overview.css'
import { escapeHtml, formatBytes, formatCount, formatDate, formatNumber } from '../../core/format.js'
import { columnStats } from '../../core/stats.js'

/** @returns {import('../../ports/index.js').Panel} */
export function createOverviewPanel() {
  let facts, stats, schema
  return {
    id: 'overview',
    title: 'Overview',
    slot: 'tab',
    supports: state => state.status === 'ready',
    mount(el) {
      el.innerHTML = '<dl id="fileFacts" class="facts"></dl><h3>Columns</h3><div id="statsGrid"></div><h3>Schema</h3><div id="schemaTable" class="table-scroll"></div>'
      facts = el.querySelector('#fileFacts')
      stats = el.querySelector('#statsGrid')
      schema = el.querySelector('#schemaTable')
    },
    update(state, changes) {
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
  }
  if (geo) items.push(['CRS', geo.crs.label])
  if (long) items.push(['Long format', `pivoted on ${long.keys.join(', ')} → ${long.variables.length} variables (${formatCount(rows.length)} wide rows)`])
  if (geo?.extent) items.push(['Extent (lon/lat)', `[${geo.extent.map(v => +v.toFixed(5)).join(', ')}]`])
  return items
}

function statCards({ columns, rows, view }) {
  let html = ''
  for (const c of columns) {
    if (c.isGeo) continue
    const s = columnStats(rows, view, c)
    let body
    if (s.numeric) {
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
