// The frame: sidebar, header, tabs, screens. It knows the panels only through the Panel contract:
// it mounts them, shows the tabs they support, and passes store changes to the visible ones.
import './shell.css'
import { escapeHtml, formatBytes, formatCount } from '../core/format.js'
import { exportTable } from '../core/export.js'
import { burnedName, BURN_RULES } from '../core/burn.js'
import { geoParquetCrs } from '../core/projjson.js'
import { debounce } from '../ui/el.js'
import { toast } from '../ui/toast.js'
import { icon } from '../ui/icons.js'
import { renderFileTree, markActive } from './sidebar.js'
import { setupThemes } from './theme.js'
import { setupPwa } from './pwa.js'

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../core/app.js').createApp>} deps.app
 * @param {import('../ports/index.js').Panel[]} deps.panels
 * @param {import('../ports/index.js').FileSource[]} deps.sources
 * @param {() => Promise<import('../ports/index.js').FileEntry[]>} deps.listSamples
 * @param {(name: string) => boolean} deps.isSupported
 * @param {import('../ports/index.js').Prefs} deps.prefs
 * @param {import('../ports/index.js').Clipboard} deps.clipboard
 * @param {import('../ports/index.js').Exporter[]} [deps.exporters]
 * @param {import('../ports/index.js').BurnWriter} [deps.burner]  writes <stem>_burned.parquet
 */
export function createShell({ app, panels, sources, listSamples, isSupported, prefs, clipboard, exporters = [], burner = null }) {
  const $ = /** @type {(id: string) => any} */ (id => document.getElementById(id))
  const store = app.store
  const ctx = {
    store, app, clipboard, prefs,
    showTab: id => { const p = tabs.find(t => t.id === id); if (p?.supports(store.get())) setTab(id) },
  }
  const tabs = panels.filter(p => p.slot === 'tab')
  const drawers = panels.filter(p => p.slot === 'drawer')
  const pending = new Map(panels.map(p => [p.id, new Set()]))
  let activeTab = null
  let burning = false // a burn is running (core/usecases/burn.js)
  let burnResult = null // { path, name, rows, steps } of the last burn

  // ---- mount panels -------------------------------------------------------------
  const nav = $('tabs')
  const host = $('panels')
  for (const p of tabs) {
    const btn = document.createElement('button')
    btn.dataset.tab = p.id
    btn.id = `tab-${p.id}`
    btn.textContent = p.title
    btn.onclick = () => setTab(p.id)
    nav.append(btn)
    const section = document.createElement('section')
    section.className = 'panel'
    section.id = `panel-${p.id}`
    section.hidden = true
    host.append(section)
    p.mount(section, ctx)
  }
  for (const p of drawers) p.mount($(`${p.id}Panel`), ctx)

  function flush(panel) {
    const changes = pending.get(panel.id)
    if (!changes.size) return
    const state = store.get()
    if (!panel.supports(state)) return
    pending.set(panel.id, new Set())
    Promise.resolve(panel.update(state, changes)).catch(e => console.error(`[${panel.id}]`, e))
  }

  function setTab(id) {
    activeTab = id
    for (const b of nav.querySelectorAll('button')) b.classList.toggle('active', b.dataset.tab === id)
    for (const p of tabs) $(`panel-${p.id}`).hidden = p.id !== id
    const panel = tabs.find(p => p.id === id)
    if (!panel) return
    Promise.resolve(panel.show?.()).then(() => flush(panel))
  }

  // ---- react to the store ----------------------------------------------------------
  store.subscribe((state, changes) => {
    for (const p of panels) for (const c of changes) pending.get(p.id).add(c)
    if (changes.has('status') || changes.has('dataset')) renderScreen(state)
    if (['status', 'dataset', 'rows', 'view', 'bbox', 'filter', 'geo'].some(c => changes.has(c))) renderHeader(state)
    for (const p of drawers) flush(p)
    if (state.status === 'ready' && changes.has('dataset')) {
      for (const p of tabs) $(`tab-${p.id}`).hidden = !p.supports(state)
      setTab(tabs.find(p => p.supports(state))?.id ?? null)
    } else if (activeTab && state.status === 'ready') {
      flush(tabs.find(p => p.id === activeTab))
    }
  })

  function renderScreen(state) {
    const viewer = $('viewer')
    $('welcome').hidden = state.status !== 'welcome'
    $('message').hidden = !['loading', 'error'].includes(state.status)
    viewer.hidden = !['ready', 'document'].includes(state.status)
    viewer.classList.toggle('record-only', state.status === 'document')
    if (state.status === 'loading') $('message').innerHTML = `<div class="spinner"></div><p>${escapeHtml(state.message)}</p>`
    if (state.status === 'error') $('message').innerHTML = `<h3>Could not open ${escapeHtml(state.entry?.path ?? 'the file')}</h3><p class="muted">${escapeHtml(state.message)}</p>`
  }

  function renderHeader(state) {
    if (!['ready', 'document'].includes(state.status)) return
    $('fileTitle').textContent = state.entry.path
    /** @type {Array<string | { icon: string, text: string }>} */
    const badges = [formatBytes(state.file.size)]
    const loadMore = $('loadMore')
    loadMore.hidden = true
    if (state.status === 'document') {
      badges.push(state.document.kind === 'text' ? 'text' : 'JSON')
    } else {
      const src = state.source
      const loaded = (state.rawRows ?? state.rows).length
      badges.push(loaded < src.numRows ? `${formatCount(loaded)} of ${formatCount(src.numRows)} rows loaded` : `${formatCount(src.numRows)} rows`)
      if (state.long) badges.push(`${formatCount(state.rows.length)} rows after pivot`)
      badges.push(`${state.columns.length} columns`)
      if (state.geo) badges.push({ icon: 'globe', text: state.geo.override ? `${state.geo.crs.label} (set by you)` : state.geo.crs.label })
      if (state.long) badges.push(`pivoted from long format (${state.long.variables.length} variables)`)
      if (loaded < src.numRows) {
        loadMore.hidden = false
        loadMore.disabled = false
        loadMore.textContent = `Load next ${formatCount(Math.min(app.pageRows, src.numRows - loaded))} rows`
      }
    }
    $('fileBadges').innerHTML = badges.map(b => (typeof b === 'string' ? `<span class="badge">${escapeHtml(b)}</span>` : `<span class="badge">${icon(b.icon, 12)} ${escapeHtml(b.text)}</span>`)).join('')
    // One chip per active filter, each with its own ✕; the first says how many rows are left.
    const chips = []
    if (state.status === 'ready') {
      if (state.bboxFilter) chips.push(['bbox', 'Inside the bbox'])
      if (state.filter) chips.push(['text', state.filter.text])
      if (state.itemFilter && state.shape?.itemCol === state.itemFilter.col) chips.push(['items', `${formatCount(state.itemFilter.keys.size)} item${state.itemFilter.keys.size === 1 ? '' : 's'} of ${state.itemFilter.col}`])
      if (state.flagFilter) chips.push(['flags', 'Flagged readings'])
      if ($('filterInput') !== document.activeElement) $('filterInput').value = state.filter?.text ?? ''
      $('filterInput').placeholder = filterExample(state)
    }
    $('filterForm').hidden = state.status !== 'ready'
    $('exportMenu').hidden = state.status !== 'ready' || !exporters.length
    $('burnMenu').hidden = state.status !== 'ready' || !burner
    if (state.status === 'ready' && !burning) $('burnMenu').querySelector('summary').innerHTML = `${icon('flame', 13)} Burn parquet`
    if (state.status === 'ready') $('exportMenu').querySelector('summary').innerHTML = `${icon('download', 13)} Export ${chips.length ? `${formatCount(state.view.length)} rows` : 'rows'}`
    const count = chips.length ? `<span class="badge">${formatCount(state.view.length)} of ${formatCount(state.rows.length)} rows</span>` : ''
    $('filterChips').innerHTML = count + chips.map(([kind, text]) => `<span class="chip-filter"><span>${escapeHtml(text)}</span><button data-clear="${kind}" title="Remove this filter">${icon('close', 11)}</button></span>`).join('')
  }

  // ---- sidebar, header buttons --------------------------------------------------------
  /** @type {(query: string) => void} */
  let filterTree = () => {}
  let listed = [] // the files in the sidebar, for siblings (a shapefile's .dbf and .prj)
  const tree = $('fileTree')

  /** The file next to `entry` with the same name and another extension, from the same list. */
  const siblingOf = entry => ext => {
    const want = `${entry.path.replace(/\.[^./]+$/, '')}.${ext}`.toLowerCase()
    const hit = listed.find(f => f.path.toLowerCase() === want)
    return hit ? hit.getFile() : Promise.resolve(null)
  }

  function onFiles(files, folderName, openFirst = false) {
    const list = files.filter(f => !f.path.startsWith('.'))
    listed = list
    $('folderName').innerHTML = folderName ? `${icon('folder', 13)} ${escapeHtml(folderName)}` : `${list.length} file${list.length === 1 ? '' : 's'}`
    $('fileSearch').hidden = list.length < 2
    $('fileSearch').value = ''
    filterTree = renderFileTree(tree, list, { onOpen: open, isSupported, activePath: store.get().entry?.path })
    $('sidebarFiles').hidden = false
    const first = list.find(f => isSupported(f.path))
    if (openFirst && first) open(first)
  }

  function open(entry) {
    markActive(tree, entry.path)
    app.openEntry({ ...entry, sibling: entry.sibling ?? siblingOf(entry) })
  }

  $('fileSearch').oninput = debounce(e => filterTree(e.target.value), 100)
  $('loadMore').onclick = async (/** @type {{ target: HTMLButtonElement }} */ e) => {
    e.target.disabled = true
    e.target.textContent = 'Loading…'
    try { await app.loadMore() } catch (err) { toast(`Could not read more rows: ${err.message}`) }
  }
  $('filterChips').onclick = e => {
    const kind = e.target.closest('button[data-clear]')?.dataset.clear
    if (kind === 'bbox') app.setBbox(null)
    if (kind === 'text') { app.setFilter(''); $('filterInput').value = '' }
    if (kind === 'items') app.setItemFilter(null)
    if (kind === 'flags') app.setFlagFilter(false)
  }
  $('filterForm').onsubmit = e => {
    e.preventDefault()
    const err = app.setFilter($('filterInput').value)
    $('filterInput').classList.toggle('bad', !!err)
    $('filterError').hidden = !err
    $('filterError').textContent = err ? err.message : ''
    $('filterError').title = err ? err.message : ''
    if (err) $('filterInput').setSelectionRange(err.at, err.at)
  }
  // Export: the menu lists the formats that fit the open file each time it opens.
  $('exportMenu').ontoggle = () => {
    if (!$('exportMenu').open) return
    const table = exportTable(store.get())
    $('exportList').innerHTML = exporters.filter(x => x.supports(table)).map(x =>
      `<button role="menuitem" data-export="${escapeHtml(x.id)}"><b>${escapeHtml(x.label)}</b>${x.hint ? `<span>${escapeHtml(x.hint)}</span>` : ''}</button>`).join('')
  }
  $('exportList').onclick = async e => {
    const x = exporters.find(w => w.id === e.target.closest('button[data-export]')?.dataset.export)
    if (!x) return
    $('exportMenu').open = false
    const table = exportTable(store.get())
    try {
      const blob = await x.write(table)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${table.name}${table.filtered ? '-filtered' : ''}.${x.ext}`
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      toast(`Saved ${formatCount(table.rows.length)} rows as ${x.label}`)
    } catch (err) {
      console.error(err)
      toast(`Could not export: ${err.message}`)
    }
  }
  // composedPath is fixed when the click starts: a handler that re-renders a menu (Burn's progress)
  // removes the clicked button from it before this listener runs.
  document.addEventListener('click', e => {
    const path = e.composedPath()
    if (!path.includes($('exportMenu'))) $('exportMenu').open = false
    if (!path.includes($('burnMenu'))) $('burnMenu').open = false
  })

  // Burn: the whole file normalised with GeoStriker's rules (core/burn.js) -> <stem>_burned.parquet.
  function burnIntro(state) {
    const name = `${burnedName(state.entry?.path ?? state.file?.name)}.parquet`
    let crs = ''
    if (state.geo) {
      const how = geoParquetCrs(state.geo.local ? null : state.geo.crs)
      crs = how.mode === 'lonlat' ? `Geometry reprojected to lon/lat (BurnParquet cannot write ${state.geo.crs.label}).`
        : how.crs === null ? 'Geometry kept as delivered, CRS unknown (crs: null).'
        : `Geometry kept as delivered in ${state.geo.crs.label}.`
    }
    return `<h4>Burn parquet</h4>
      <p>Normalises <b>all ${formatCount(state.source.numRows)} rows</b> of the file (filters ignored) with your GeoStriker ${escapeHtml(BURN_RULES.geostriker_version)} rules and saves <code>${escapeHtml(name)}</code>:</p>
      <ul>
        <li>column names in ASCII snake_case, originals kept in the metadata</li>
        <li>blanks (n/a, -, sin dato…) and zero-as-missing (height, dbh…) become null; numbers stored as text become numbers</li>
        <li>rows that say nothing is here (Vacío, dead…) are kept and flagged <code>feature_absent</code></li>
        <li><code>_key</code> columns for matching names (with your aliases); columns empty everywhere are dropped</li>
      </ul>
      ${crs ? `<p class="muted">${escapeHtml(crs)} Geometry is not repaired: /geostriker:strike does that.</p>` : ''}
      <button id="burnGo" class="primary">${icon('flame', 13)} Burn</button>`
  }
  function burnDone(r) {
    return `<h4>${icon('flame', 13)} Burned</h4><p>Saved <code>${escapeHtml(r.name)}.parquet</code> (${formatCount(r.rows)} rows).</p>
      <ul>${r.steps.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>`
  }
  $('burnMenu').ontoggle = () => {
    if (!$('burnMenu').open || burning) return
    const state = store.get()
    $('burnCard').innerHTML = burnResult?.path === state.entry?.path ? burnDone(burnResult) + burnIntro(state).replace(/<h4>.*?<\/h4>/, '') : burnIntro(state)
  }
  $('burnCard').onclick = async e => {
    if (!e.target.closest('#burnGo') || burning || !burner) return
    burning = true
    const summary = $('burnMenu').querySelector('summary')
    const card = $('burnCard')
    try {
      const burned = await app.burnFile({
        onProgress: (done, total) => {
          const text = `Reading ${formatCount(done)} of ${formatCount(total)} rows…`
          summary.innerHTML = `${icon('flame', 13)} ${escapeHtml(text)}`
          card.innerHTML = `<h4>Burning</h4><p>${escapeHtml(text)}</p>`
        },
      })
      summary.innerHTML = `${icon('flame', 13)} Writing…`
      const blob = await burner.write(burned)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${burned.name}.parquet`
      card.append(a) // inside the menu, so its click does not close the card that shows the result
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      burnResult = { path: store.get().entry?.path, name: burned.name, rows: burned.numRows, steps: burned.meta.steps }
      card.innerHTML = burnDone(burnResult)
      toast(`Burned ${formatCount(burned.numRows)} rows into ${burned.name}.parquet`)
    } catch (err) {
      console.error(err)
      card.innerHTML = `<h4>Could not burn</h4><p>${escapeHtml(err.message ?? String(err))}</p>`
      toast(`Could not burn: ${err.message}`)
    } finally {
      burning = false
      summary.innerHTML = `${icon('flame', 13)} Burn parquet`
    }
  }
  $('filterInput').oninput = () => { $('filterInput').classList.remove('bad'); $('filterError').hidden = true }
  window.addEventListener('resize', debounce(() => {
    const p = tabs.find(t => t.id === activeTab)
    p?.show?.()
  }, 150))

  for (const s of sources) if (s.available()) s.start(onFiles)
  listSamples().then(samples => {
    if (!samples.length) return
    for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.try-samples'))) {
      b.hidden = false
      b.onclick = () => onFiles(samples, 'samples', true)
    }
  })
  setupThemes($('themeSelect'), { prefs, onChange: () => store.notify(['theme']) })
  setupPwa()
  if (!('showDirectoryPicker' in window)) $('folderHint').hidden = false
}

/** A filter that fits the open file, as the filter box's placeholder: its first measure and a text column. */
function filterExample(state) {
  const q = s => (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(s) ? s : `\`${s}\``)
  const parts = []
  const m = state.numericColumns[0]
  if (m) {
    let v = null
    for (const r of state.rows) { const x = r[m]; if (typeof x === 'number' && Number.isFinite(x)) { v = x; break } }
    if (v !== null) parts.push(`${q(m)} > ${+v.toPrecision(3)}`)
  }
  const label = state.shape?.labelCol ?? state.shape?.itemCol ?? state.columns.find(c => !c.isGeo && typeof state.rows[0]?.[c.name] === 'string')?.name
  const sample = label ? state.rows.find(r => typeof r[label] === 'string')?.[label] : null
  if (label && sample) parts.push(`${q(label)} = "${String(sample).slice(0, 20)}"`)
  return `Filter rows, e.g. ${parts.join(' and ') || 'column > 10'}  (and, or, not, ~ contains, in, is null)`
}
