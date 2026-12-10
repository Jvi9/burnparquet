// The sidebar's file tree: a collapsible tree of the opened folder or files, with a filter box.
import { escapeHtml, formatBytes } from '../core/format.js'
import { el } from '../ui/el.js'
import { icon } from '../ui/icons.js'

/** Renders the tree; returns a function that filters it by text. */
export function renderFileTree(root, files, { onOpen, isSupported, activePath }) {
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

  const build = node => {
    const ul = el('ul')
    for (const [name, child] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
      const summary = el('summary')
      summary.innerHTML = `${icon('folder', 13)} ${escapeHtml(name)}`
      ul.append(el('li', { class: 'dir' }, [el('details', { open: true }, [summary, build(child)])]))
    }
    for (const f of node.files.sort((a, b) => a.name.localeCompare(b.name))) {
      const supported = isSupported(f.name)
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

export function markActive(root, path) {
  for (const btn of root.querySelectorAll('button.file')) btn.classList.toggle('active', btn.dataset.path === path)
}
