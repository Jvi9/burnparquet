// CHARTS · line charts of numeric columns.
// Shows:    one chart per numeric column over the time column (or row order); column chips choose which.
// Shapes:   tables with at least one numeric column.
// Listens:  dataset, rows, view, selection, theme.
// Sends:    app.select(rid, 'chart').
import './charts.css'
import { createChartsView } from './charts-view.js'

/** @returns {import('../../ports/index.js').Panel} */
export function createChartsPanel() {
  let view
  return {
    id: 'charts',
    title: 'Charts',
    slot: 'tab',
    supports: state => state.status === 'ready' && state.numericColumns.length > 0,
    mount(el, ctx) {
      el.innerHTML = '<div id="chartPicker" class="chips"></div><p id="chartNote" class="muted small"></p><div id="graphs"></div>'
      view = createChartsView(el, { onSelect: rid => ctx.app.select(rid, 'chart') })
    },
    update(state, changes) {
      if (changes.has('dataset')) view.reset(state.numericColumns)
      if (['dataset', 'rows', 'view', 'theme'].some(c => changes.has(c))) {
        view.render({ numericColumns: state.numericColumns, timeCol: state.timeCol, rows: state.rows, view: state.view })
      }
      if (state.selection && (changes.has('selection') || changes.has('view') || changes.has('dataset'))) view.select(state.selection.rid)
    },
  }
}
