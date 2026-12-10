// The charts' DOM and Chart.js. Colours come from the dmsk-knife palettes (ui/palettes.js), not the theme.
import { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler } from 'chart.js'
import { formatCount, formatDate, formatNumber, isDate } from '../../core/format.js'
import { el } from '../../ui/el.js'
import { getPalette, ROLES } from '../../ui/palettes.js'
import { withAlpha } from '../../ui/tokens.js'

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler)

const MAX_POINTS = 4000
const DEFAULT_CHARTS = 6
// dmsk-knife chart look: matte colours, light grid, grey ticks, no frame.
const GRID = '#e9ecef'
const TICKS = '#8a8f98'

export function createChartsView(root, { onSelect }) {
  const grid = root.querySelector('#graphs')
  const picker = root.querySelector('#chartPicker')
  const note = root.querySelector('#chartNote')
  let charts = []
  let chosen = new Set()
  let current = null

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
    const colors = getPalette(ROLES.series, numericColumns.length)

    picker.replaceChildren(...numericColumns.map(c => el('label', { class: `chip${chosen.has(c) ? ' on' : ''}` }, [
      el('input', { type: 'checkbox', checked: chosen.has(c), onchange: e => { e.target.checked ? chosen.add(c) : chosen.delete(c); draw() } }),
      c,
    ])))

    // Long views are thinned to keep charts fast; the note says so.
    const stride = Math.max(1, Math.ceil(view.length / MAX_POINTS))
    const sample = stride === 1 ? view : view.filter((_, i) => i % stride === 0)
    note.textContent = `${formatCount(sample.length)} points per chart${stride > 1 ? ` (every ${stride}th row of ${formatCount(view.length)})` : ''} · x axis: ${timeCol ?? 'row order'} · click a point to select its row`
    const labels = sample.map(rid => {
      const t = timeCol ? rows[rid][timeCol] : rid + 1
      return isDate(t) ? formatDate(t) : String(t ?? '')
    })
    const range = labels.length ? `${labels[0]} → ${labels[labels.length - 1]}` : ''

    numericColumns.forEach((col, i) => {
      if (!chosen.has(col)) return
      const color = colors[i]
      let min = Infinity, max = -Infinity
      const data = sample.map(rid => {
        const v = rows[rid][col]
        if (typeof v !== 'number' || !Number.isFinite(v)) return null
        if (v < min) min = v
        if (v > max) max = v
        return v
      })
      const canvas = el('canvas')
      const subtitle = Number.isFinite(min) ? `${formatNumber(min)} to ${formatNumber(max)}${range ? ` · ${range}` : ''}` : 'no values'
      grid.append(el('div', { class: 'card graph-card' }, [
        el('h4', { text: col }),
        el('p', { class: 'graph-sub', text: subtitle }),
        el('div', { class: 'graph-wrapper' }, [canvas]),
      ]))
      const chart = new Chart(canvas, {
        type: 'line',
        data: {
          labels,
          datasets: [{
            label: col, data, borderColor: color, backgroundColor: withAlpha(color, 0.08), fill: true, tension: 0.25,
            pointRadius: sample.length > 400 ? 0 : 2, pointHoverRadius: 5, pointBorderColor: '#ffffff', pointBorderWidth: 1,
            borderWidth: 1.6, borderCapStyle: 'round', spanGaps: false,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          interaction: { mode: 'index', intersect: false },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => `${col}: ${ctx.parsed.y}` } } },
          scales: {
            x: { grid: { display: false }, border: { color: GRID }, ticks: { color: TICKS, autoSkip: true, maxTicksLimit: 6, maxRotation: 0 } },
            y: { grid: { color: GRID }, border: { display: false }, ticks: { color: TICKS, maxTicksLimit: 6 } },
          },
          onClick: (_, active) => { if (active.length) onSelect(sample[active[0].index]) },
        },
      })
      chart.$sample = sample
      charts.push(chart)
    })
  }

  return {
    reset(numericColumns) { chosen = new Set(numericColumns.slice(0, DEFAULT_CHARTS)) },
    render(next) { current = next; draw() },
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
