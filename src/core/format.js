// Text formatting shared by every layer. Pure: no DOM.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Everything that comes from a file must pass through here before it reaches innerHTML. */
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

export const formatCount = n => n.toLocaleString('en-US')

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
