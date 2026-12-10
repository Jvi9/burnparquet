// ReaderPort for JSON, GeoJSON and text. A FeatureCollection or an array of objects becomes a table;
// anything else is a document shown in the record drawer.
import { inferColumns } from '../../core/dataset.js'

/** @type {import('../../ports/index.js').Reader} */
export const jsonReader = {
  id: 'json',
  accepts: name => /\.(json|geojson|txt)$/i.test(name),
  async open(file) {
    const text = await file.text()
    let parsed
    try { parsed = parseJsonData(text) } catch { return { kind: 'document', documentKind: 'text', data: text } }
    if (!parsed.rows) return { kind: 'document', documentKind: 'json', data: parsed.data }
    const rows = parsed.rows
    return { kind: parsed.kind, numRows: rows.length, columns: inferColumns(rows), meta: {}, readRows: async (s, e) => rows.slice(s, e) }
  },
}

export function parseJsonData(text) {
  const data = JSON.parse(text)
  if (data?.type === 'FeatureCollection' && Array.isArray(data.features)) {
    return { kind: 'geojson', data, rows: data.features.map(f => ({ ...(f.properties ?? {}), geometry: f.geometry ?? null })) }
  }
  if (data?.type === 'Feature' && data.geometry) {
    return { kind: 'geojson', data, rows: [{ ...(data.properties ?? {}), geometry: data.geometry }] }
  }
  if (Array.isArray(data) && data.length && data.every(r => r && typeof r === 'object' && !Array.isArray(r))) {
    return { kind: 'json-rows', data, rows: data }
  }
  return { kind: 'json', data, rows: null }
}
