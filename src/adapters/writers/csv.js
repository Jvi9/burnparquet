// ExporterPort: CSV (RFC 4180, UTF-8, comma, CRLF). Geometry is written as WKT in the file's own CRS,
// dates as ISO 8601 and lists or objects as JSON, so the file opens again here and anywhere else.
import { plainValue } from '../../core/export.js'
import { toWkt } from '../../core/wkt.js'

/** @param {import('../../core/export.js').ExportTable} table */
export function toCsv(table) {
  const cell = v => {
    if (v === null || v === undefined) return ''
    const s = String(v)
    return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [table.columns.map(c => cell(c.name)).join(',')]
  for (const r of table.rows) {
    lines.push(table.columns.map(c => {
      const v = r[c.name]
      if (c.kind === 'geometry') return cell(v && typeof v === 'object' && v.type ? toWkt(v) : null)
      return cell(plainValue(v, c.kind))
    }).join(','))
  }
  return lines.join('\r\n') + '\r\n'
}

/** @type {import('../../ports/index.js').Exporter} */
export const csvExporter = {
  id: 'csv',
  label: 'CSV',
  ext: 'csv',
  hint: 'geometry as WKT, in the file’s coordinates',
  supports: () => true,
  write: async table => new Blob([toCsv(table)], { type: 'text/csv;charset=utf-8' }),
}
