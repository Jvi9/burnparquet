// Getting files into the app: folder picker, file input, drag and drop, the OS (PWA file handling).
import { el, escapeHtml, formatBytes } from './util.js'

export const SUPPORTED = /\.(parquet|geoparquet|pq|json|geojson|txt)$/i

/** Recursively lists a folder handle (File System Access API). */
async function walkHandle(handle, path = '') {
  const out = []
  for await (const [name, entry] of handle.entries()) {
    if (name.startsWith('.')) continue
    if (entry.kind === 'file') out.push({ path: path + name, getFile: () => entry.getFile() })
    else out.push(...(await walkHandle(entry, `${path}${name}/`)))
  }
  return out
}

/** Recursively lists a dropped folder (webkitGetAsEntry works in every browser). */
async function walkEntry(entry, path = '') {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej))
    return [{ path: path + entry.name, getFile: async () => file, size: file.size }]
  }
  const reader = entry.createReader()
  const children = []
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej))
    if (!batch.length) break
    children.push(...batch)
  }
  const out = []
  for (const c of children) if (!c.name.startsWith('.')) out.push(...(await walkEntry(c, `${path}${entry.name}/`)))
  return out
}

export function setupFileSources({ onFiles }) {
  const pickFolder = document.getElementById('pickFolder')
  const pickFiles = document.getElementById('pickFiles')
  const input = document.getElementById('fileInput')
  const dropzone = document.getElementById('dropOverlay')

  if (!('showDirectoryPicker' in window)) {
    pickFolder.hidden = true // Firefox and Safari: files and drag and drop still work
  }
  pickFolder.onclick = async () => {
    try {
      const dir = await window.showDirectoryPicker()
      onFiles(await walkHandle(dir, ''), dir.name)
    } catch (e) {
      if (e.name !== 'AbortError') throw e
    }
  }
  pickFiles.onclick = () => input.click()
  input.onchange = () => {
    const files = [...input.files].map(f => ({ path: f.name, getFile: async () => f, size: f.size }))
    if (files.length) onFiles(files, null, files.length === 1)
    input.value = ''
  }

  let depth = 0
  document.addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { depth++; dropzone.hidden = false } })
  document.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; dropzone.hidden = true } })
  document.addEventListener('dragover', e => e.preventDefault())
  document.addEventListener('drop', async e => {
    e.preventDefault()
    depth = 0
    dropzone.hidden = true
    const entries = [...(e.dataTransfer?.items ?? [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean)
    let files = []
    if (entries.length) for (const entry of entries) files.push(...(await walkEntry(entry)))
    else files = [...(e.dataTransfer?.files ?? [])].map(f => ({ path: f.name, getFile: async () => f, size: f.size }))
    if (files.length) onFiles(files, entries.length === 1 && entries[0].isDirectory ? entries[0].name : null, files.length === 1)
  })

  // Installed app: files opened from the OS ("Open with BurnParquet") arrive here.
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async params => {
      if (!params.files?.length) return
      const files = await Promise.all(params.files.map(async h => ({ path: h.name, getFile: () => h.getFile() })))
      onFiles(files, null, true)
    })
  }
}

/** Sidebar list as a collapsible tree; returns a function to filter it. */
export function renderFileTree(files, { onOpen, activePath }) {
  const root = document.getElementById('fileTree')
  const tree = { dirs: new Map(), files: [] }
  for (const f of files) {
    const parts = f.path.split('/')
    let node = tree
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] })
      node = node.dirs.get(dir)
    }
    node.files.push({ ...f, name: parts.at(-1) })
  }

  const build = (node) => {
    const ul = el('ul')
    for (const [name, child] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
      const details = el('details', { open: true }, [el('summary', { text: name }), build(child)])
      ul.append(el('li', { class: 'dir' }, [details]))
    }
    for (const f of node.files.sort((a, b) => a.name.localeCompare(b.name))) {
      const supported = SUPPORTED.test(f.name)
      const btn = el('button', {
        class: `file${supported ? '' : ' unsupported'}${f.path === activePath ? ' active' : ''}`,
        title: supported ? f.path : `${f.path} (not a supported type)`,
        disabled: !supported,
        'data-path': f.path,
        onclick: () => onOpen(f),
      })
      btn.innerHTML = `<span class="name">${escapeHtml(f.name)}</span>${f.size ? `<span class="size">${escapeHtml(formatBytes(f.size))}</span>` : ''}`
      ul.append(el('li', {}, [btn]))
    }
    return ul
  }
  root.replaceChildren(build(tree))

  return query => {
    const q = query.trim().toLowerCase()
    for (const btn of root.querySelectorAll('button.file')) btn.parentElement.hidden = q && !btn.dataset.path.toLowerCase().includes(q)
    for (const li of [...root.querySelectorAll('li.dir')].reverse()) {
      li.hidden = q && !li.querySelector('li:not([hidden]) button.file')
      if (q) li.querySelector('details').open = true
    }
  }
}

export function markActive(path) {
  for (const btn of document.querySelectorAll('#fileTree button.file')) btn.classList.toggle('active', btn.dataset.path === path)
}
