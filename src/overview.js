// File facts, schema and per-column statistics.
import { escapeHtml, formatBytes, formatDate, formatNumber, isDate } from './util.js'

/** Statistics over the rows in view. Loops instead of Math.min(...arr) so big columns do not overflow the stack. */
export function columnStats(rows, view, column) {
  let count = 0, nulls = 0, sum = 0, numCount = 0, min = Infinity, max = -Infinity
  let tmin = Infinity, tmax = -Infinity, dates = 0
  const distinct = new Map()
  for (const rid of view) {
    const v = rows[rid][column.name]
    if (v === null || v === undefined) { nulls++; continue }
    count++
    if (typeof v === 'number' && Number.isFinite(v)) {
      sum += v
      numCount++
      if (v < min) min = v
      if (v > max) max = v
    } else if (isDate(v)) {
      dates++
      const t = v.getTime()
      if (t < tmin) tmin = t
      if (t > tmax) tmax = t
    } else if (!column.isGeo && (typeof v === 'string' || typeof v === 'boolean') && distinct.size <= 10_000) {
      distinct.set(v, (distinct.get(v) ?? 0) + 1)
    }
  }
  const numeric = Number.isFinite(min)
  let top = null
  for (const [v, n] of distinct) if (!top || n > top[1]) top = [v, n]
  return {
    count, nulls,
    numeric, mean: numeric ? sum / numCount : null, min: numeric ? min : null, max: numeric ? max : null,
    dateRange: dates ? [new Date(tmin), new Date(tmax)] : null,
    distinct: distinct.size, distinctCapped: distinct.size > 10_000, top,
  }
}

export function renderOverview({ file, source, columns, rows, view, crs, extra }) {
  const facts = document.getElementById('fileFacts')
  const stats = document.getElementById('statsGrid')
  const schema = document.getElementById('schemaTable')

  const items = [['File', file.name], ['Size', formatBytes(file.size)]]
  if (source.kind === 'parquet') {
    const md = source.metadata
    items.push(
      ['Rows in file', source.numRows.toLocaleString('en-US')],
      ['Rows loaded', rows.length.toLocaleString('en-US')],
      ['Row groups', md.row_groups.length.toLocaleString('en-US')],
      ['Columns', columns.length],
      ['Parquet version', md.version],
      ['Created by', md.created_by ?? '—'],
    )
    if (source.geoMeta) items.push(['GeoParquet', `version ${source.geoMeta.version ?? '?'} · primary column "${source.geoMeta.primary_column ?? '?'}"`])
  } else {
    items.push(['Rows', rows.length.toLocaleString('en-US')], ['Columns', columns.length])
  }
  if (crs) items.push(['CRS', crs.label])
  if (extra) items.push(...extra)
  facts.innerHTML = items.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')

  let statHtml = ''
  for (const c of columns) {
    if (c.isGeo) continue
    const s = columnStats(rows, view, c)
    let body
    if (s.numeric) {
      body = `<div class="stat-value">μ ${formatNumber(s.mean)}</div><div class="stat-range">min ${formatNumber(s.min)} · max ${formatNumber(s.max)}</div>`
    } else if (s.dateRange) {
      body = `<div class="stat-value small">${escapeHtml(formatDate(s.dateRange[0]))}</div><div class="stat-range">to ${escapeHtml(formatDate(s.dateRange[1]))}</div>`
    } else if (s.top) {
      body = `<div class="stat-value small">${s.distinctCapped ? '>10,000' : s.distinct.toLocaleString('en-US')} distinct</div><div class="stat-range">most common: ${escapeHtml(String(s.top[0]).slice(0, 40))} (${s.top[1].toLocaleString('en-US')})</div>`
    } else {
      body = '<div class="stat-value small">—</div>'
    }
    statHtml += `<div class="stat-box"><div class="stat-label" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</div>${body}<div class="stat-nulls">${s.nulls ? `${s.nulls.toLocaleString('en-US')} null` : 'no nulls'}</div></div>`
  }
  stats.innerHTML = statHtml || '<p class="muted">No columns to summarise.</p>'

  schema.innerHTML = `<table><thead><tr><th>Column</th><th>Type</th><th>Physical</th><th>Nullable</th><th>Compression</th></tr></thead><tbody>${columns
    .map(c => `<tr><td>${escapeHtml(c.name)}${c.isGeo ? ' <span class="badge geo">geo</span>' : ''}</td><td>${escapeHtml(c.type)}</td><td>${escapeHtml(c.physical)}</td><td>${c.nullable ? 'yes' : 'no'}</td><td>${escapeHtml(c.codecs.join(', ') || '—')}</td></tr>`)
    .join('')}</tbody></table>`
}
