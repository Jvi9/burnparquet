// The table's DOM. All text is escaped before it reaches innerHTML.
import { escapeHtml, formatDate, isDate } from '../../core/format.js'
import { geometrySummary } from '../../core/geo.js'

const PAGE = 100

export function formatCell(v, isGeo) {
  if (v === null || v === undefined) return '<span class="null">null</span>'
  if (isGeo) return `<span class="geom">${escapeHtml(geometrySummary(v))}</span>`
  if (isDate(v)) return escapeHtml(formatDate(v))
  if (typeof v === 'number') return escapeHtml(Number.isInteger(v) ? String(v) : String(+v.toPrecision(10)))
  if (typeof v === 'boolean') return `<span class="bool">${v}</span>`
  if (typeof v === 'object') {
    const s = JSON.stringify(v)
    return escapeHtml(s.length > 140 ? `${s.slice(0, 140)}…` : s)
  }
  const s = String(v)
  return escapeHtml(s.length > 300 ? `${s.slice(0, 300)}…` : s)
}

export function createTableView(root, { onSelect, onSort }) {
  const wrap = root.querySelector('#tableContainer')
  const pager = root.querySelector('#tablePager')
  let columns = [], rows = [], view = [], sort = null, selected = null, page = 0
  let flagged = null // core/quality.js anomalies: { byMeasure: Map<col, Set<rid>> }

  wrap.addEventListener('click', e => {
    const th = e.target.closest('th[data-col]')
    if (th) { onSort(th.dataset.col); return }
    const tr = e.target.closest('tr[data-rid]')
    if (tr) onSelect(Number(tr.dataset.rid))
  })

  pager.addEventListener('click', e => {
    const btn = e.target.closest('button[data-page]')
    if (!btn) return
    const pages = Math.max(1, Math.ceil(view.length / PAGE))
    const p = btn.dataset.page
    page = p === 'first' ? 0 : p === 'prev' ? page - 1 : p === 'next' ? page + 1 : pages - 1
    page = Math.min(Math.max(page, 0), pages - 1)
    draw()
  })

  function draw() {
    const start = page * PAGE
    let html = '<table><thead><tr><th class="rownum">#</th>'
    for (const c of columns) {
      const arrow = sort?.col === c.name ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''
      html += `<th data-col="${escapeHtml(c.name)}" title="Sort by ${escapeHtml(c.name)}"><span>${escapeHtml(c.name)}${arrow}</span><small>${escapeHtml(c.type)}</small></th>`
    }
    html += '</tr></thead><tbody>'
    for (const rid of view.slice(start, start + PAGE)) {
      const r = rows[rid]
      html += `<tr data-rid="${rid}"${rid === selected ? ' class="active"' : ''}><td class="rownum">${rid + 1}</td>`
      for (const c of columns) {
        const flag = flagged?.byMeasure.get(c.name)?.has(rid)
        html += flag ? `<td class="flag" title="Far from the readings around it">${formatCell(r[c.name], c.isGeo)}</td>` : `<td>${formatCell(r[c.name], c.isGeo)}</td>`
      }
      html += '</tr>'
    }
    wrap.innerHTML = `${html}</tbody></table>`

    const pages = Math.max(1, Math.ceil(view.length / PAGE))
    const n = v => v.toLocaleString('en-US')
    pager.innerHTML = view.length
      ? `<span>Rows ${n(start + 1)}–${n(Math.min(start + PAGE, view.length))} of ${n(view.length)}</span>
         <span class="pager-buttons"><button data-page="first" ${page === 0 ? 'disabled' : ''}>«</button><button data-page="prev" ${page === 0 ? 'disabled' : ''}>‹</button>
         <span>Page ${page + 1} / ${pages}</span>
         <button data-page="next" ${page >= pages - 1 ? 'disabled' : ''}>›</button><button data-page="last" ${page >= pages - 1 ? 'disabled' : ''}>»</button></span>`
      : '<span>No rows match the current filter.</span>'
  }

  return {
    render(next) {
      ;({ columns, rows, view, sort, selected } = next)
      flagged = next.flagged ?? null
      if (next.resetPage) page = 0
      page = Math.min(page, Math.max(0, Math.ceil(view.length / PAGE) - 1))
      draw()
    },
    select(rid) {
      selected = rid
      const pos = rid === null ? -1 : view.indexOf(rid)
      if (pos >= 0) page = Math.floor(pos / PAGE)
      draw()
      wrap.querySelector('tr.active')?.scrollIntoView({ block: 'nearest' })
    },
  }
}
