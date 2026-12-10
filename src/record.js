// Syntax-highlighted JSON for the selected record or a whole JSON file.
import { escapeHtml, formatDate, isDate } from './util.js'

const MAX_CHARS = 400_000

export function toPlain(value) {
  return JSON.parse(JSON.stringify(value, (_, v) => (isDate(v) ? formatDate(v) : v)))
}

export function highlightJson(value) {
  let json = JSON.stringify(toPlain(value), null, 2) ?? 'undefined'
  // Keep coordinate pairs such as [x, y] or [x, y, z] on one line.
  json = json.replace(/\[\s+(-?[\d.eE+-]+),\s+(-?[\d.eE+-]+)(?:,\s+(-?[\d.eE+-]+))?\s+\]/g, (_, a, b, c) => `[${a}, ${b}${c ? `, ${c}` : ''}]`)
  let cut = ''
  if (json.length > MAX_CHARS) {
    cut = `\n… ${(json.length - MAX_CHARS).toLocaleString('en-US')} more characters (use Copy JSON for everything)`
    json = json.slice(0, MAX_CHARS)
  }
  return (
    escapeHtml(json).replace(/(&quot;(?:\\.|[^&\\]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (m, str, colon, lit) => {
      if (str) return colon ? `<span class="json-key">${str}</span>${colon}` : `<span class="json-string">${str}</span>`
      if (lit) return `<span class="json-${lit === 'null' ? 'null' : 'boolean'}">${m}</span>`
      return `<span class="json-number">${m}</span>`
    }) + escapeHtml(cut)
  )
}
