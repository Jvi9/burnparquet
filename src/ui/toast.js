// Short messages at the bottom of the window, with an optional action button.
import { el } from './el.js'

let box = null
let timer

function ensureBox() {
  if (!box) {
    box = document.getElementById('toast') ?? document.body.appendChild(el('div', { id: 'toast', hidden: true }))
  }
  return box
}

/**
 * @param {string} message
 * @param {{ action?: string, onAction?: () => void, timeout?: number }} [opts]  timeout 0 keeps it open
 */
export function toast(message, { action, onAction, timeout = 3500 } = {}) {
  const b = ensureBox()
  b.replaceChildren(el('span', { text: message }))
  if (action) b.append(el('button', { text: action, onclick: () => { b.hidden = true; onAction() } }))
  b.hidden = false
  clearTimeout(timer)
  if (timeout) timer = setTimeout(() => { b.hidden = true }, timeout)
}
