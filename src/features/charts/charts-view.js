// The charts' DOM and Chart.js. Colours come from the dmsk-knife palettes (ui/palettes.js), not the theme.
// x is numeric: time in ms when there is a time column (a real time axis, gaps stay gaps), else row order.
// Files with several items draw one line per item, chosen in the item bar.
import { Chart, LineController, LineElement, PointElement, LinearScale, Tooltip, Filler } from 'chart.js'
import { formatCount, formatDate, formatNumber, isDate } from '../../core/format.js'
import { itemKey, itemName } from '../../core/shape.js'
import { el, debounce } from '../../ui/el.js'
import { thinSeries } from '../../core/downsample.js'
import { DASHES, FLAG, getPalette, ROLES } from '../../ui/palettes.js'
import { cssVar, withAlpha } from '../../ui/tokens.js'

Chart.register(LineController, LineElement, PointElement, LinearScale, Tooltip, Filler)

const MAX_POINTS = 4000 // per chart, over all its lines
const DEFAULT_CHARTS = 6
const DEFAULT_ITEMS = 8
const SEARCH_FROM = 12 // item bar gets a search box from this many items
// dmsk-knife chart look: matte colours, light grid, grey ticks, no frame. Grid and ticks are chrome, so
// they follow the theme (--border, --muted); the data colours stay on the palettes.
const chrome = () => ({ grid: cssVar('--border') || '#e9ecef', ticks: cssVar('--muted') || '#8a8f98', surface: cssVar('--surface') || '#ffffff' })

export function createChartsView(root, { onSelect }) {
  const grid = root.querySelector('#graphs')
  const picker = root.querySelector('#chartPicker')
  const itemBar = root.querySelector('#itemBar')
  const note = root.querySelector('#chartNote')
  let charts = []
  let chosen = new Set()
  let itemsOn = new Set()
  let itemsFor = null // itemCol the item choice belongs to
  let search = ''
  let current = null

  const grouping = () => {
    const sh = current?.shape
    return sh && sh.itemCol && sh.items.length > 1 ? sh : null
  }

  function resetItems(shape) {
    itemsFor = shape?.itemCol ?? null
    itemsOn = new Set((shape?.items ?? []).slice(0, DEFAULT_ITEMS).map(it => it.key))
    search = ''
  }

  function renderItemBar(shape, colors) {
    itemBar.hidden = !shape
    if (!shape) return itemBar.replaceChildren()
    const q = search.trim().toLowerCase()
    const shown = shape.items.map((it, i) => [it, i]).filter(([it]) => !q || itemName(it).toLowerCase().includes(q) || String(it.key).toLowerCase().includes(q))
    const set = on => { shown.forEach(([it]) => (on ? itemsOn.add(it.key) : itemsOn.delete(it.key))); draw() }
    const head = [
      el('span', { class: 'item-bar-title', text: `${formatCount(itemsOn.size)} of ${formatCount(shape.items.length)} items by ${shape.itemCol}` }),
      el('button', { class: 'link', text: q ? 'All matching' : 'All', onclick: () => set(true) }),
      el('button', { class: 'link', text: 'None', onclick: () => set(false) }),
    ]
    if (shape.items.length >= SEARCH_FROM) {
      const input = el('input', { type: 'search', placeholder: 'Find an item…', value: search })
      input.oninput = debounce(() => { search = input.value; draw(); const i = itemBar.querySelector('input[type=search]'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length) }, 200)
      head.push(input)
    }
    const chips = shown.slice(0, 300).map(([it, i]) => el('label', { class: `chip item-chip${itemsOn.has(it.key) ? ' on' : ''}`, title: itemName(it) === String(it.key) ? '' : String(it.key) }, [
      el('input', { type: 'checkbox', checked: itemsOn.has(it.key), onchange: e => { e.target.checked ? itemsOn.add(it.key) : itemsOn.delete(it.key); draw() } }),
      el('span', { class: 'swatch', style: `background:${colors[i]}` }),
      itemName(it),
    ]))
    if (shown.length > 300) chips.push(el('span', { class: 'muted small', text: `+${formatCount(shown.length - 300)} more, use the search` }))
    itemBar.replaceChildren(el('div', { class: 'item-bar-head' }, head), el('div', { class: 'chips' }, chips))
  }

  function draw() {
    charts.forEach(c => c.destroy())
    charts = []
    grid.replaceChildren()
    if (!current) return
    const { timeCol, rows, view } = current
    const shape = grouping()
    if (shape && shape.itemCol !== itemsFor) resetItems(shape)
    const skip = new Set([shape?.itemCol, shape?.labelCol])
    const numericColumns = current.numericColumns.filter(c => !skip.has(c))
    if (!numericColumns.length) {
      note.textContent = 'No numeric columns to chart.'
      picker.replaceChildren()
      itemBar.hidden = true
      return
    }

    picker.replaceChildren(...numericColumns.map(c => el('label', { class: `chip${chosen.has(c) ? ' on' : ''}` }, [
      el('input', { type: 'checkbox', checked: chosen.has(c), onchange: e => { e.target.checked ? chosen.add(c) : chosen.delete(c); draw() } }),
      c,
    ])))

    const itemColors = shape ? getPalette(ROLES.series, shape.items.length) : []
    renderItemBar(shape, itemColors)

    // x per row: time, else position in the view.
    const timeIsDate = !!timeCol && view.some(rid => isDate(rows[rid][timeCol]))
    const xOf = (rid, i) => {
      if (!timeCol) return i
      const t = rows[rid][timeCol]
      if (isDate(t)) return t.getTime()
      if (typeof t === 'number') return t
      const p = typeof t === 'string' ? Date.parse(t) : NaN
      return Number.isNaN(p) ? null : p
    }

    // Lines: one per enabled item, or one for the whole view.
    const lines = []
    if (shape) {
      const index = new Map(shape.items.map((it, i) => [it.key, i]))
      const byKey = new Map()
      view.forEach((rid, i) => {
        const k = itemKey(rows[rid][shape.itemCol])
        if (!itemsOn.has(k)) return
        let l = byKey.get(k)
        if (!l) {
          const at = index.get(k)
          byKey.set(k, (l = { key: k, label: itemName(shape.items[at]), color: itemColors[at], dash: DASHES[Math.floor(at / 5) % DASHES.length], rids: [], xs: [] }))
          lines.push(l)
        }
        l.rids.push(rid)
        l.xs.push(xOf(rid, i))
      })
    } else {
      lines.push({ key: null, label: null, color: null, dash: [], rids: view.slice(), xs: view.map(xOf) })
    }

    // Points are ordered by x so sorting the table never zigzags a line. Long lines are thinned per chart
    // with LTTB (core/downsample.js), which keeps peaks; each line gets its share of MAX_POINTS.
    for (const l of lines) {
      const pts = []
      l.rids.forEach((rid, i) => { if (l.xs[i] !== null) pts.push({ rid, x: l.xs[i] }) })
      if (timeCol) pts.sort((a, b) => a.x - b.x)
      l.points = pts
    }
    const total = lines.reduce((n, l) => n + l.points.length, 0)
    const thinned = total > MAX_POINTS
    const budget = l => Math.max(3, Math.floor((MAX_POINTS * l.points.length) / total))
    const shownPoints = thinned ? lines.reduce((n, l) => n + Math.min(l.points.length, budget(l)), 0) : total
    const parts = [`${thinned ? '≈' : ''}${formatCount(shownPoints)} points per chart${thinned ? ` (of ${formatCount(total)} rows, thinned so peaks and dips stay)` : ''}`]
    if (shape) parts.push(`${formatCount(lines.length)} line${lines.length === 1 ? '' : 's'}, one per item`)
    parts.push(`x axis: ${timeCol ?? 'row order'}`, 'click a point to select its row')
    note.textContent = parts.join(' · ')
    if (shape && !lines.length) { note.textContent = 'Turn on at least one item above to draw its lines.'; return }

    let xmin = Infinity, xmax = -Infinity
    for (const l of lines) for (const p of l.points) { if (p.x < xmin) xmin = p.x; if (p.x > xmax) xmax = p.x }
    const fmtX = v => (timeIsDate ? formatDate(new Date(v)) : formatNumber(v))
    const ticks = timeIsDate && Number.isFinite(xmin) ? timeTicks(xmin, xmax) : null
    const range = Number.isFinite(xmin) ? `${fmtX(xmin)} → ${fmtX(xmax)}` : ''
    const seriesColors = getPalette(ROLES.series, numericColumns.length)
    const { grid: GRID, ticks: TICKS, surface } = chrome()

    // Gaps in time (core/quality.js): shaded behind the lines, in each line's colour.
    const tq = timeCol ? current.quality?.time : null
    const bands = []
    if (tq) for (const l of lines) for (const g of tq.items.get(l.key)?.gaps ?? []) bands.push({ from: g.from, to: g.to, color: withAlpha(l.color ?? TICKS, 0.13) })
    const gapPlugin = { id: 'gaps', beforeDatasetsDraw(chart) {
      const { ctx: c, chartArea: a, scales: { x } } = chart
      c.save()
      for (const b of bands) {
        const x0 = Math.max(a.left, x.getPixelForValue(b.from)), x1 = Math.min(a.right, x.getPixelForValue(b.to))
        if (x1 > x0) { c.fillStyle = b.color; c.fillRect(x0, a.top, x1 - x0, a.bottom - a.top) }
      }
      c.restore()
    } }
    // Flagged readings (anomalies) of the lines shown, drawn on top whatever the thinning kept.
    const xByRid = new Map()
    for (const l of lines) for (const p of l.points) xByRid.set(p.rid, p.x)
    const flags = current.quality?.anomalies?.byMeasure

    numericColumns.forEach((col, ci) => {
      if (!chosen.has(col)) return
      let min = Infinity, max = -Infinity
      /** @type {any[]} Chart.js line datasets */
      const datasets = lines.map(l => {
        const color = l.color ?? seriesColors[ci]
        let data = l.points.map(p => {
          const v = rows[p.rid][col]
          const y = typeof v === 'number' && Number.isFinite(v) ? v : null
          if (y !== null) { if (y < min) min = y; if (y > max) max = y }
          return { x: p.x, y, rid: p.rid }
        })
        if (thinned) data = thinSeries(data.map(p => p.x), data.map(p => p.y), budget(l)).map(i => data[i])
        return {
          label: l.label ?? col, data, borderColor: color, backgroundColor: withAlpha(color, 0.08),
          fill: !shape, tension: 0.25, borderDash: l.dash,
          pointRadius: shownPoints > 400 ? 0 : 2, pointHoverRadius: 5, pointBorderColor: surface, pointBorderWidth: 1,
          borderWidth: 1.6, borderCapStyle: 'round', spanGaps: false,
        }
      })
      const flagged = [...(flags?.get(col) ?? [])].filter(rid => xByRid.has(rid))
      if (flagged.length) {
        datasets.push({
          label: 'Flagged reading', data: flagged.map(rid => ({ x: xByRid.get(rid), y: rows[rid][col], rid })).sort((a, b) => a.x - b.x),
          showLine: false, pointRadius: 4.5, pointHoverRadius: 6, pointBackgroundColor: 'transparent', pointBorderColor: FLAG, pointBorderWidth: 2, borderColor: FLAG,
        })
      }
      const canvas = el('canvas')
      const subtitle = Number.isFinite(min) ? `${formatNumber(min)} to ${formatNumber(max)}${range ? ` · ${range}` : ''}` : 'no values'
      grid.append(el('div', { class: 'card graph-card' }, [
        el('h4', { text: col }),
        el('p', { class: 'graph-sub', text: subtitle }),
        el('div', { class: 'graph-wrapper' }, [canvas]),
      ]))
      const chart = new Chart(canvas, {
        type: 'line',
        data: { datasets },
        plugins: [gapPlugin],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          parsing: false,
          normalized: true,
          interaction: shape ? { mode: 'nearest', intersect: false } : { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title: items => (items.length ? fmtX(items[0].parsed.x) : ''),
                label: c => `${shape || c.dataset.label === 'Flagged reading' ? c.dataset.label : col}: ${c.parsed.y}`,
              },
            },
          },
          scales: {
            x: {
              type: 'linear', min: Number.isFinite(xmin) ? xmin : undefined, max: Number.isFinite(xmax) ? xmax : undefined,
              grid: { display: false }, border: { color: GRID },
              ticks: { color: TICKS, maxTicksLimit: 7, maxRotation: 0, callback: ticks ? ticks.label : fmtX },
              afterBuildTicks: ticks ? scale => { scale.ticks = ticks.values.map(value => ({ value })) } : undefined,
            },
            y: { grid: { color: GRID }, border: { display: false }, ticks: { color: TICKS, maxTicksLimit: 6 } },
          },
          onClick: (_, active) => { if (active.length) onSelect(datasets[active[0].datasetIndex].data[active[0].index].rid) },
        },
      })
      charts.push(chart)
    })
  }

  return {
    reset(numericColumns, shape) {
      chosen = new Set(numericColumns.filter(c => c !== shape?.itemCol && c !== shape?.labelCol).slice(0, DEFAULT_CHARTS))
      resetItems(shape?.items.length > 1 ? shape : null)
    },
    render(next) { current = next; draw() },
    select(rid) {
      for (const chart of charts) {
        const active = []
        chart.data.datasets.forEach((ds, d) => { const i = ds.data.findIndex(p => p.rid === rid); if (i >= 0) active.push({ datasetIndex: d, index: i }) })
        chart.setActiveElements(active)
        chart.tooltip.setActiveElements(active, { x: 0, y: 0 })
        chart.update('none')
      }
    },
  }
}


// Time ticks on round UTC steps (whole hours, days, weeks, months), labelled as briefly as the step allows.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const STEPS = [MIN, 5 * MIN, 15 * MIN, 30 * MIN, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 91 * DAY, 182 * DAY, 365 * DAY]

export function timeTicks(min, max, count = 6) {
  const span = Math.max(1, max - min)
  const step = STEPS.find(s => span / s <= count) ?? Math.ceil(span / count / (365 * DAY)) * 365 * DAY
  const values = []
  if (step >= 30 * DAY) {
    // calendar months: 1, 3, 6 or 12 per tick
    const months = Math.max(1, Math.round(step / (30 * DAY)))
    const d = new Date(min)
    let y = d.getUTCFullYear(), m = Math.ceil((d.getUTCMonth() + (d.getUTCDate() > 1 || d.getUTCHours() ? 1 : 0)) / months) * months
    for (let t = Date.UTC(y, m, 1); t <= max; m += months, t = Date.UTC(y, m, 1)) values.push(t)
  } else {
    for (let t = Math.ceil(min / step) * step; t <= max; t += step) values.push(t)
  }
  const iso = v => new Date(v).toISOString()
  const label = step >= 30 * DAY ? v => iso(v).slice(0, 7)
    : step >= DAY ? v => iso(v).slice(0, 10)
      : span > DAY ? v => `${iso(v).slice(5, 10)} ${iso(v).slice(11, 16)}`
        : v => iso(v).slice(11, 16)
  return { values: values.length ? values : [min, max], label }
}
