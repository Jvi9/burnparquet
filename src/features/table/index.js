// TABLE · paged, sortable rows.
// Shows:    the rows in view, 100 per page; the selected row highlighted, flagged readings marked. Above
//           the table: item chips (files with items) that keep only the chosen items, and "Only flagged
//           readings" when core/quality.js found anomalies.
// Shapes:   every table.
// Listens:  dataset, rows, view, selection, shape, filter.
// Sends:    app.select(rid, 'table'), app.sortBy(column), app.setItemFilter(keys), app.setFlagFilter(on).
import './table.css'
import { createTableView } from './table-view.js'
import { escapeHtml, formatCount } from '../../core/format.js'
import { itemName } from '../../core/shape.js'
import { getPalette, ROLES } from '../../ui/palettes.js'

const MAX_CHIPS = 40

/** @returns {import('../../ports/index.js').Panel} */
export function createTablePanel() {
  let view, ctx, tools
  let current = null

  function renderTools(state) {
    const sh = state.shape
    const parts = []
    if (sh?.itemCol && sh.items.length > 1) {
      const on = state.itemFilter?.col === sh.itemCol ? state.itemFilter.keys : null
      const colors = getPalette(ROLES.series, sh.items.length)
      const chips = sh.items.slice(0, MAX_CHIPS).map((it, i) => `<button class="chip item-chip${on?.has(it.key) ? ' on' : ''}" data-item="${i}" title="${on?.has(it.key) ? 'Remove from' : 'Add to'} the item filter"><span class="swatch" style="background:${colors[i]}"></span>${escapeHtml(itemName(it))}</button>`).join('')
      const more = sh.items.length > MAX_CHIPS ? `<span class="muted small">+${formatCount(sh.items.length - MAX_CHIPS)} more: filter with ${escapeHtml(sh.itemCol)} in (…)</span>` : ''
      parts.push(`<span class="tools-label">Items</span>${chips}${more}${on ? '<button class="link" data-item-all>All items</button>' : ''}`)
    }
    const n = state.quality?.anomalies?.count ?? 0
    if (n) parts.push(`<label class="chip flag-chip${state.flagFilter ? ' on' : ''}" title="Readings far from their neighbours (core/quality.js)"><input type="checkbox" data-flags${state.flagFilter ? ' checked' : ''}>Only flagged readings (${formatCount(n)})</label>`)
    tools.hidden = !parts.length
    tools.innerHTML = parts.map(p => `<div class="tools-row">${p}</div>`).join('')
  }

  return {
    id: 'table',
    title: 'Table',
    slot: 'tab',
    supports: state => state.status === 'ready',
    mount(el, context) {
      ctx = context
      el.innerHTML = '<div id="tableTools" class="table-tools" hidden></div><div id="tableContainer" class="table-scroll"></div><div id="tablePager" class="pager"></div>'
      tools = el.querySelector('#tableTools')
      view = createTableView(el, {
        onSelect: rid => ctx.app.select(rid, 'table'),
        onSort: col => ctx.app.sortBy(col),
      })
      tools.addEventListener('click', e => {
        const b = e.target.closest('button')
        if (!b || !current) return
        if ('itemAll' in b.dataset) { ctx.app.setItemFilter(null); return }
        const it = current.shape?.items[Number(b.dataset.item)]
        if (!it) return
        const keys = new Set(current.itemFilter?.col === current.shape.itemCol ? current.itemFilter.keys : [])
        keys.has(it.key) ? keys.delete(it.key) : keys.add(it.key)
        ctx.app.setItemFilter(keys.size ? [...keys] : null)
      })
      tools.addEventListener('change', e => { if ('flags' in e.target.dataset) ctx.app.setFlagFilter(e.target.checked) })
    },
    update(state, changes) {
      current = state
      if (['dataset', 'rows', 'shape', 'filter'].some(c => changes.has(c))) renderTools(state)
      if (changes.has('dataset') || changes.has('rows') || changes.has('view')) {
        view.render({
          columns: state.columns, rows: state.rows, view: state.view, sort: state.sort,
          selected: state.selection?.rid ?? null, resetPage: changes.has('dataset') || changes.has('bbox') || changes.has('filter'),
          flagged: state.quality?.anomalies ?? null,
        })
      }
      if (changes.has('selection')) view.select(state.selection?.rid ?? null)
    },
  }
}
