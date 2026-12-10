// The frame: sidebar, header, tabs, screens. It knows the panels only through the Panel contract:
// it mounts them, shows the tabs they support, and passes store changes to the visible ones.
import './shell.css'
import { escapeHtml, formatBytes, formatCount } from '../core/format.js'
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
 */
export function createShell({ app, panels, sources, listSamples, isSupported, prefs, clipboard }) {
  const $ = /** @type {(id: string) => any} */ (id => document.getElementById(id))
  const store = app.store
  const ctx = { store, app, clipboard, prefs }
  const tabs = panels.filter(p => p.slot === 'tab')
  const drawers = panels.filter(p => p.slot === 'drawer')
  const pending = new Map(panels.map(p => [p.id, new Set()]))
  let activeTab = null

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
    if (['status', 'dataset', 'rows', 'view', 'bbox'].some(c => changes.has(c))) renderHeader(state)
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
      if (state.geo) badges.push({ icon: 'globe', text: state.geo.crs.label })
      if (state.long) badges.push(`pivoted from long format (${state.long.variables.length} variables)`)
      if (loaded < src.numRows) {
        loadMore.hidden = false
        loadMore.disabled = false
        loadMore.textContent = `Load next ${formatCount(Math.min(app.pageRows, src.numRows - loaded))} rows`
      }
    }
    $('fileBadges').innerHTML = badges.map(b => (typeof b === 'string' ? `<span class="badge">${escapeHtml(b)}</span>` : `<span class="badge">${icon(b.icon, 12)} ${escapeHtml(b.text)}</span>`)).join('')
    const chip = $('filterChip')
    chip.hidden = !state.bboxFilter
    if (state.bboxFilter) $('filterChipText').textContent = `BBox filter: ${formatCount(state.view.length)} of ${formatCount(state.rows.length)} rows`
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
    app.openEntry({ ...entry, sibling: siblingOf(entry) })
  }

  $('fileSearch').oninput = debounce(e => filterTree(e.target.value), 100)
  $('loadMore').onclick = async (/** @type {{ target: HTMLButtonElement }} */ e) => {
    e.target.disabled = true
    e.target.textContent = 'Loading…'
    try { await app.loadMore() } catch (err) { toast(`Could not read more rows: ${err.message}`) }
  }
  $('clearFilter').onclick = () => app.setBbox(null)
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
