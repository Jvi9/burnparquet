// TABLE · paged, sortable rows.
// Shows:    the rows in view, 100 per page; the selected row highlighted.
// Shapes:   every table.
// Listens:  dataset, rows, view, selection.
// Sends:    app.select(rid, 'table'), app.sortBy(column).
import './table.css'
import { createTableView } from './table-view.js'

/** @returns {import('../../ports/index.js').Panel} */
export function createTablePanel() {
  let view, ctx
  return {
    id: 'table',
    title: 'Table',
    slot: 'tab',
    supports: state => state.status === 'ready',
    mount(el, context) {
      ctx = context
      el.innerHTML = '<div id="tableContainer" class="table-scroll"></div><div id="tablePager" class="pager"></div>'
      view = createTableView(el, {
        onSelect: rid => ctx.app.select(rid, 'table'),
        onSort: col => ctx.app.sortBy(col),
      })
    },
    update(state, changes) {
      if (changes.has('dataset') || changes.has('rows') || changes.has('view')) {
        view.render({
          columns: state.columns, rows: state.rows, view: state.view, sort: state.sort,
          selected: state.selection?.rid ?? null, resetPage: changes.has('dataset') || changes.has('bbox'),
        })
      }
      if (changes.has('selection')) view.select(state.selection?.rid ?? null)
    },
  }
}
