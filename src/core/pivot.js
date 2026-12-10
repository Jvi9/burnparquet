// Long format ("keys | variable | value") to wide format (one column per variable).
import { isDate, looksLikeTimeColumn } from './format.js'

/** Returns the key columns (everything except variable and value), or null when not long format. */
export function detectLongFormat(columnNames) {
  if (!columnNames.includes('variable') || !columnNames.includes('value')) return null
  const keys = columnNames.filter(c => c !== 'variable' && c !== 'value')
  return keys.length ? keys : null
}

const keyPart = v => (isDate(v) ? v.toISOString() : v)

/** One wide row per unique combination of key columns, sorted by time when there is a time key. */
export function pivotLongToWide(rows, keyColumns, varCol = 'variable', valCol = 'value') {
  const byKey = new Map()
  const variables = new Set()
  for (const row of rows) {
    const key = JSON.stringify(keyColumns.map(k => keyPart(row[k])))
    let out = byKey.get(key)
    if (!out) {
      out = {}
      for (const k of keyColumns) out[k] = row[k]
      byKey.set(key, out)
    }
    const name = String(row[varCol])
    variables.add(name)
    out[name] = row[valCol]
  }
  const wide = [...byKey.values()]
  // Every row gets every variable, so tables and charts line up.
  for (const r of wide) for (const v of variables) if (!(v in r)) r[v] = null

  const timeCol = keyColumns.find(k => looksLikeTimeColumn(k) || isDate(wide[0]?.[k]))
  if (timeCol) wide.sort((a, b) => toTime(a[timeCol]) - toTime(b[timeCol]))
  return { rows: wide, variables: [...variables], timeCol }
}

function toTime(v) {
  if (isDate(v)) return v.getTime()
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? 0 : t
}
