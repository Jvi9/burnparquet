// ReaderPort for newline-delimited JSON (NDJSON, JSON Lines, GeoJSONSeq): one object per line.
// GeoJSON Features (one per line) become rows with a geometry column, like a FeatureCollection.
// Blank lines are skipped; a line that is not JSON stops the read with its line number.
import { inferColumns } from '../../core/dataset.js'

/** @type {import('../../ports/index.js').Reader} */
export const ndjsonReader = {
  id: 'ndjson',
  accepts: name => /\.(ndjson|jsonl|geojsonl|geojsons)$/i.test(name),
  async open(file) {
    const rows = parseNdjson(await file.text())
    return { kind: 'ndjson', numRows: rows.length, columns: inferColumns(rows), meta: {}, readRows: async (s, e) => rows.slice(s, e) }
  },
}

export function parseNdjson(text) {
  const rows = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    // GeoJSONSeq (RFC 8142) starts each record with an RS character
    const line = lines[i].replace(/^\u001e/, '').trim()
    if (!line) continue
    let v
    try { v = JSON.parse(line) } catch { throw new Error(`Line ${i + 1} is not valid JSON.`) }
    if (v?.type === 'Feature') rows.push({ ...(v.properties ?? {}), geometry: v.geometry ?? null })
    else if (v && typeof v === 'object' && !Array.isArray(v)) rows.push(v)
    else rows.push({ value: v })
  }
  return rows
}
