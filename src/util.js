const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ESC[c])
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export function formatNumber(v, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  if (Number.isInteger(v)) return v.toLocaleString('en-US')
  const abs = Math.abs(v)
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e9)) return v.toExponential(digits)
  return v.toLocaleString('en-US', { maximumFractionDigits: digits })
}

export function isDate(v) {
  return v instanceof Date && !Number.isNaN(v.getTime())
}

export function formatDate(d) {
  if (!isDate(d)) return String(d)
  const iso = d.toISOString()
  // Drop the time part when it is exactly midnight UTC.
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.replace('T', ' ').replace(/\.000Z$/, 'Z')
}

export function looksLikeTimeColumn(name) {
  return /(time|date|fecha|hora|_at$|_on$)/i.test(name)
}

export function debounce(fn, ms = 150) {
  let t
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms) }
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') node.className = v
    else if (k === 'text') node.textContent = v
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else node.setAttribute(k, v === true ? '' : v)
  }
  for (const c of [].concat(children)) if (c != null) node.append(c)
  return node
}

let toastTimer
export function toast(message, { action, onAction, timeout = 3500 } = {}) {
  const box = document.getElementById('toast')
  box.replaceChildren(el('span', { text: message }))
  if (action) box.append(el('button', { text: action, onclick: () => { box.hidden = true; onAction() } }))
  box.hidden = false
  clearTimeout(toastTimer)
  if (timeout) toastTimer = setTimeout(() => { box.hidden = true }, timeout)
}

export async function copyText(text, label = 'Copied') {
  try {
    await navigator.clipboard.writeText(text)
    toast(`${label} to clipboard`)
  } catch {
    toast('Clipboard is not available here')
  }
}
