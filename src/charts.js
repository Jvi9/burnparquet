// Line charts of numeric columns over the time column (or row order).
import { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler } from 'chart.js'
import { el, formatDate, isDate } from './util.js'
import { cssVar, withAlpha } from './theme.js'

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler)

const MAX_POINTS = 4000
const DEFAULT_CHARTS = 6

export function createCharts({ onSelect }) {
  const grid = document.getElementById('graphs')
  const picker = document.getElementById('chartPicker')
  const note = document.getElementById('chartNote')
  let charts = []
  let chosen = null // Set of column names, kept per file
  let current = null // { numericColumns, timeCol, rows, view }

  function draw() {
    charts.forEach(c => c.destroy())
    charts = []
    grid.replaceChildren()
    if (!current) return
    const { numericColumns, timeCol, rows, view } = current
    if (!numericColumns.length) {
      note.textContent = 'No numeric columns to chart.'
      picker.replaceChildren()
      return
    }

    picker.replaceChildren(...numericColumns.map(c => el('label', { class: `chip${chosen.has(c) ? ' on' : ''}` }, [
      el('input', { type: 'checkbox', checked: chosen.has(c), onchange: e => { e.target.checked ? chosen.add(c) : chosen.delete(c); draw() } }),
      c,
    ])))

    // Long views are thinned to keep charts fast; the note says so.
    const stride = Math.max(1, Math.ceil(view.length / MAX_POINTS))
    const sample = stride === 1 ? view : view.filter((_, i) => i % stride === 0)
    note.textContent = `${sample.length.toLocaleString('en-US')} points per chart${stride > 1 ? ` (every ${stride}th row of ${view.length.toLocaleString('en-US')})` : ''} · x axis: ${timeCol ?? 'row order'} · click a point to select its row`
    const labels = sample.map(rid => {
      const t = timeCol ? rows[rid][timeCol] : rid + 1
      return isDate(t) ? formatDate(t) : String(t ?? '')
    })

    const lineColor = cssVar('--chart') || '#0288d1'
    for (const col of numericColumns) {
      if (!chosen.has(col)) continue
      const data = sample.map(rid => {
        const v = rows[rid][col]
        return typeof v === 'number' && Number.isFinite(v) ? v : null
      })
      const canvas = el('canvas')
      grid.append(el('div', { class: 'card graph-card' }, [el('h4', { text: col }), el('div', { class: 'graph-wrapper' }, [canvas])]))
      const chart = new Chart(canvas, {
        type: 'line',
        data: { labels, datasets: [{ label: col, data, borderColor: lineColor, backgroundColor: withAlpha(lineColor, 0.08), fill: true, tension: 0.25, pointRadius: sample.length > 400 ? 0 : 2, pointHoverRadius: 5, borderWidth: 1.5, spanGaps: false }] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          interaction: { mode: 'index', intersect: false },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => `${col}: ${ctx.parsed.y}` } } },
          scales: { x: { ticks: { autoSkip: true, maxTicksLimit: 6, maxRotation: 0 } } },
          onClick: (_, active) => { if (active.length) onSelect(sample[active[0].index], 'chart') },
        },
      })
      chart.$sample = sample
      charts.push(chart)
    }
  }

  return {
    /** Called when a new file is opened. */
    reset(numericColumns) {
      chosen = new Set(numericColumns.slice(0, DEFAULT_CHARTS))
    },
    render(next) {
      current = next
      draw()
    },
    redraw() { draw() },
    select(rid) {
      for (const chart of charts) {
        const i = chart.$sample.indexOf(rid)
        const active = i >= 0 ? [{ datasetIndex: 0, index: i }] : []
        chart.setActiveElements(active)
        chart.tooltip.setActiveElements(active, { x: 0, y: 0 })
        chart.update('none')
      }
    },
  }
}
