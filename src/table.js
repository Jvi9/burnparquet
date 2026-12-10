// Paged, sortable data table. All text is escaped before it reaches innerHTML.
import { escapeHtml, formatDate, isDate } from './util.js'
import { geometrySummary } from './geo.js'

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

export function createTable({ onSelect, onSort }) {
  const wrap = document.getElementById('tableContainer')
  const pager = document.getElementById('tablePager')
  let columns = []
  let rows = []
  let view = []
  let sort = null
  let selected = null
  let page = 0

  wrap.addEventListener('click', e => {
    const th = e.target.closest('th[data-col]')
    if (th) { onSort(th.dataset.col); return }
    const tr = e.target.closest('tr[data-rid]')
    if (tr) onSelect(Number(tr.dataset.rid), 'table')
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
    const slice = view.slice(start, start + PAGE)
    let html = '<table><thead><tr><th class="rownum">#</th>'
    for (const c of columns) {
      const arrow = sort?.col === c.name ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''
      html += `<th data-col="${escapeHtml(c.name)}" title="Sort by ${escapeHtml(c.name)}"><span>${escapeHtml(c.name)}${arrow}</span><small>${escapeHtml(c.type)}</small></th>`
    }
    html += '</tr></thead><tbody>'
    for (const rid of slice) {
      const r = rows[rid]
      html += `<tr data-rid="${rid}"${rid === selected ? ' class="active"' : ''}><td class="rownum">${rid + 1}</td>`
      for (const c of columns) html += `<td>${formatCell(r[c.name], c.isGeo)}</td>`
      html += '</tr>'
    }
    html += '</tbody></table>'
    wrap.innerHTML = html

    const pages = Math.max(1, Math.ceil(view.length / PAGE))
    pager.innerHTML = view.length
      ? `<span>Rows ${(start + 1).toLocaleString('en-US')}–${Math.min(start + PAGE, view.length).toLocaleString('en-US')} of ${view.length.toLocaleString('en-US')}</span>
         <span class="pager-buttons"><button data-page="first" ${page === 0 ? 'disabled' : ''}>«</button><button data-page="prev" ${page === 0 ? 'disabled' : ''}>‹</button>
         <span>Page ${page + 1} / ${pages}</span>
         <button data-page="next" ${page >= pages - 1 ? 'disabled' : ''}>›</button><button data-page="last" ${page >= pages - 1 ? 'disabled' : ''}>»</button></span>`
      : '<span>No rows match the current filter.</span>'
  }

  return {
    render(next) {
      ;({ columns, rows, view, sort, selected } = next)
      if (next.resetPage) page = 0
      draw()
    },
    select(rid) {
      selected = rid
      const pos = view.indexOf(rid)
      if (pos >= 0) page = Math.floor(pos / PAGE)
      draw()
      wrap.querySelector('tr.active')?.scrollIntoView({ block: 'nearest' })
    },
  }
}
