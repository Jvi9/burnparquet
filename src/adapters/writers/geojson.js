// ExporterPort: GeoJSON (RFC 7946): a FeatureCollection in WGS84 lon/lat, every other column a property.
// Offered only when the geometry could be placed on the map (its CRS is known).
import { plainValue } from '../../core/export.js'

/** @param {import('../../core/export.js').ExportTable} table */
export function toGeoJson(table) {
  const props = table.columns.filter(c => c.kind !== 'geometry')
  const features = table.rows.map((r, i) => {
    /** @type {Record<string, any>} */
    const properties = {}
    for (const c of props) {
      const v = r[c.name]
      properties[c.name] = v instanceof Date || c.kind === 'string' ? plainValue(v, c.kind) : (v ?? null)
    }
    return { type: 'Feature', properties, geometry: table.lonlat?.[i] ?? null }
  })
  return { type: 'FeatureCollection', features }
}

/** @type {import('../../ports/index.js').Exporter} */
export const geojsonExporter = {
  id: 'geojson',
  label: 'GeoJSON',
  ext: 'geojson',
  hint: 'lon/lat (WGS 84)',
  supports: table => !!table.lonlat,
  write: async table => new Blob([JSON.stringify(toGeoJson(table))], { type: 'application/geo+json' }),
}
