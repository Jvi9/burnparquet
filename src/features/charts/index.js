// CHARTS · line charts of numeric columns.
// Shows:    one chart per numeric column over the time column (or row order); column chips choose which.
//           Files with several items (core/shape.js) get one line per item and an item bar to choose them.
// Shapes:   tables with at least one numeric column.
// Listens:  dataset, rows, view, shape, selection, theme. Gaps in time are shaded and flagged readings
//           (core/quality.js) ringed.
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
      el.innerHTML = '<div id="chartPicker" class="chips"></div><div id="itemBar" class="card item-bar" hidden></div><p id="chartNote" class="muted small"></p><div id="graphs"></div>'
      view = createChartsView(el, { onSelect: rid => ctx.app.select(rid, 'chart') })
    },
    update(state, changes) {
      if (changes.has('dataset')) view.reset(state.numericColumns, state.shape)
      if (['dataset', 'rows', 'view', 'shape', 'theme'].some(c => changes.has(c))) {
        view.render({ numericColumns: state.numericColumns, timeCol: state.timeCol, rows: state.rows, view: state.view, shape: state.shape, quality: state.quality })
      }
      if (state.selection && (changes.has('selection') || changes.has('view') || changes.has('dataset'))) view.select(state.selection.rid)
    },
  }
}
