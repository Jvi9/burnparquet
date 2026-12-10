// BY PERIOD · the visible rows grouped by hour, day, week, month or year (core/aggregate.js).
// Shows:    one row per period (and per item, when asked), with the number of rows and one statistic
//           (mean, min, max, sum, count or last value) per measure, with a bar scaled to the column. Copy as CSV.
// Shapes:   tables whose time column holds dates and that have at least one measure.
// Listens:  dataset, rows, view, shape.
// Sends:    app.select(firstRid, 'summary') when a period is clicked.
import './summary.css'
import { escapeHtml, formatCount, formatNumber } from '../../core/format.js'
import { groupByPeriod, hasDates, PERIODS, STATS } from '../../core/aggregate.js'
import { itemName } from '../../core/shape.js'
import { getPalette, ROLES } from '../../ui/palettes.js'

const MAX_GROUPS = 2000

/** @returns {import('../../ports/index.js').Panel} */
export function createSummaryPanel() {
  let ctx, controls, body
  let current = null
  let result = null
  const opts = { period: 'auto', perItem: true, stat: 'mean' }

  function render() {
    const state = current
    if (!state) return
    const sh = state.shape
    const canSplit = !!(sh?.itemCol && sh.items.length > 1)
    const perItem = canSplit && opts.perItem
    result = groupByPeriod(state.rows, state.view, { timeCol: state.timeCol, measures: state.numericColumns, period: /** @type {any} */ (opts.period), itemCol: perItem ? sh.itemCol : null, itemOrder: perItem ? new Map(sh.items.map((it, i) => [it.key, i])) : null })
    const auto = opts.period === 'auto' ? ` (${PERIODS[result.period].label.toLowerCase()})` : ''
    controls.innerHTML = `
      <label>Period <select data-opt="period">
        <option value="auto"${opts.period === 'auto' ? ' selected' : ''}>Automatic${auto}</option>
        ${Object.entries(PERIODS).map(([k, p]) => `<option value="${k}"${opts.period === k ? ' selected' : ''}>${p.label}</option>`).join('')}
      </select></label>
      <label>Show <select data-opt="stat">${STATS.map(s => `<option${opts.stat === s ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      ${canSplit ? `<label class="check"><input type="checkbox" data-opt="perItem"${perItem ? ' checked' : ''}> One row per item, by <code>${escapeHtml(sh.itemCol)}</code></label>` : ''}
      <span class="muted small">${formatCount(result.groups.length)} group${result.groups.length === 1 ? '' : 's'} from ${formatCount(state.view.length)} rows${result.skipped ? ` · ${formatCount(result.skipped)} without a date` : ''}</span>
      <button data-copy>Copy as CSV</button>`
    body.innerHTML = tableHtml(state, result, opts.stat, perItem)
  }

  return {
    id: 'summary',
    title: 'By period',
    slot: 'tab',
    supports: state => state.status === 'ready' && state.numericColumns.length > 0 && hasDates(state.rows, state.timeCol),
    mount(el, context) {
      ctx = context
      el.innerHTML = '<div class="sum-controls"></div><div class="sum-body table-scroll"></div>'
      controls = el.querySelector('.sum-controls')
      body = el.querySelector('.sum-body')
      controls.addEventListener('change', e => {
        const k = e.target.dataset.opt
        if (!k) return
        opts[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value
        render()
      })
      controls.addEventListener('click', e => {
        if (!e.target.closest('[data-copy]') || !result) return
        ctx.clipboard.copy(csvOf(current, result, opts.stat), 'Summary copied')
      })
      body.addEventListener('click', e => {
        const i = e.target.closest('tr[data-g]')?.dataset.g
        const g = i === undefined ? null : result?.groups[+i]
        if (g) ctx.app.select(g.rids[0], 'summary')
      })
    },
    update(state) {
      current = state
      render()
    },
  }
}

function value(g, m, stat) {
  const s = g.stats[m]
  return stat === 'count' ? s.count : s[stat]
}

function tableHtml(state, result, stat, perItem) {
  const measures = state.numericColumns
  const groups = result.groups.slice(0, MAX_GROUPS)
  if (!groups.length) return '<p class="muted pad">No rows with a date in the current view.</p>'
  // Bars are scaled per column, from 0 (or the column's minimum when values go below 0).
  const scale = measures.map(m => {
    let lo = 0, hi = 0
    for (const g of groups) { const v = value(g, m, stat); if (v === null) continue; if (v < lo) lo = v; if (v > hi) hi = v }
    return { lo, span: hi - lo || 1 }
  })
  const sh = state.shape
  const colors = perItem ? new Map(sh.items.map((it, i, all) => [it.key, getPalette(ROLES.series, all.length)[i]])) : null
  const names = perItem ? new Map(sh.items.map(it => [it.key, itemName(it)])) : null
  const head = `<tr><th>Period</th>${perItem ? `<th>${escapeHtml(sh.itemCol)}</th>` : ''}<th class="num">Rows</th>${measures.map(m => `<th class="num">${escapeHtml(stat)} ${escapeHtml(m)}</th>`).join('')}</tr>`
  const rows = groups.map((g, i) => {
    const item = perItem ? `<td><span class="swatch" style="background:${colors.get(g.item) ?? 'transparent'}"></span>${escapeHtml(names.get(g.item) ?? String(g.item))}</td>` : ''
    const cells = measures.map((m, j) => {
      const v = value(g, m, stat)
      const w = v === null ? 0 : Math.round(((v - scale[j].lo) / scale[j].span) * 100)
      return `<td class="num bar" style="--w:${w}%">${escapeHtml(formatNumber(v, 3))}</td>`
    }).join('')
    return `<tr data-g="${i}" title="Open the first row of this period"><td class="period">${escapeHtml(g.label)}</td>${item}<td class="num">${formatCount(g.n)}</td>${cells}</tr>`
  }).join('')
  const more = result.groups.length > MAX_GROUPS ? `<p class="muted small pad">Showing the first ${formatCount(MAX_GROUPS)} of ${formatCount(result.groups.length)} groups; pick a longer period. Copy as CSV has them all.</p>` : ''
  return `<table class="sum-table"><thead>${head}</thead><tbody>${rows}</tbody></table>${more}`
}

function csvOf(state, result, stat) {
  const perItem = result.groups.some(g => g.item !== null)
  const q = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const head = ['period_start', ...(perItem ? [state.shape.itemCol] : []), 'rows', ...state.numericColumns.map(m => `${stat}_${m}`)]
  const lines = [head.map(q).join(',')]
  for (const g of result.groups) {
    lines.push([new Date(g.start).toISOString(), ...(perItem ? [g.item] : []), g.n, ...state.numericColumns.map(m => value(g, m, stat))].map(q).join(','))
  }
  return lines.join('\n')
}
