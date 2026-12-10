// RECORD · the drawer on the right.
// Shows:    the selected row as highlighted JSON, or the whole file for JSON/text documents.
// Shapes:   all.
// Listens:  status, dataset, selection.
// Sends:    nothing (Copy JSON uses the clipboard port).
import './record.css'
import { highlightJson, toPlain } from './json-highlight.js'
import { icon } from '../../ui/icons.js'

/** @returns {import('../../ports/index.js').Panel} */
export function createRecordPanel() {
  let root, title, viewer, ctx
  let copyValue = ''

  function show(heading, html, copy) {
    root.hidden = false
    title.textContent = heading
    viewer.innerHTML = html
    copyValue = copy
  }

  return {
    id: 'record',
    title: 'Record',
    slot: 'drawer',
    supports: () => true,
    mount(el, context) {
      ctx = context
      root = el
      el.hidden = true
      el.innerHTML = `
        <header>
          <h3 id="recordTitle">Record</h3>
          <div><button id="copyJson">Copy JSON</button> <button id="closeRecord" title="Close">${icon('close', 12)}</button></div>
        </header>
        <pre id="jsonViewer"></pre>`
      title = el.querySelector('#recordTitle')
      viewer = el.querySelector('#jsonViewer')
      const button = id => /** @type {HTMLElement} */ (el.querySelector(`#${id}`))
      button('copyJson').onclick = () => ctx.clipboard.copy(copyValue, 'Copied')
      button('closeRecord').onclick = () => { el.hidden = true }
    },
    update(state, changes) {
      if (state.status === 'document' && (changes.has('dataset') || changes.has('status'))) {
        const doc = state.document
        if (doc.kind === 'text') {
          root.hidden = false
          title.textContent = 'File contents'
          viewer.textContent = doc.data
          copyValue = doc.data
        } else show('File contents', highlightJson(doc.data), JSON.stringify(toPlain(doc.data), null, 2))
        return
      }
      if (changes.has('dataset')) root.hidden = true
      if (changes.has('selection') && state.selection) {
        const row = state.rows[state.selection.rid]
        if (row) show(`Row ${state.selection.rid + 1}`, highlightJson(row), JSON.stringify(toPlain(row), null, 2))
      }
    },
  }
}
