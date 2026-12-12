// PROJJSON for the CRSs BurnParquet can write into GeoParquet without a projection library:
// the file's own PROJJSON, and UTM zones on WGS 84 (EPSG:326zz / 327zz) and ETRS89 (EPSG:258zz).
// Pure. Checked against pyproj (CRS.from_json_dict(...).to_epsg()) in test/core/projjson.test.mjs.

const BASES = {
  wgs84: {
    type: 'GeographicCRS', name: 'WGS 84',
    datum: { type: 'GeodeticReferenceFrame', name: 'World Geodetic System 1984', ellipsoid: { name: 'WGS 84', semi_major_axis: 6378137, inverse_flattening: 298.257223563 } },
    coordinate_system: { subtype: 'ellipsoidal', axis: [
      { name: 'Geodetic latitude', abbreviation: 'Lat', direction: 'north', unit: 'degree' },
      { name: 'Geodetic longitude', abbreviation: 'Lon', direction: 'east', unit: 'degree' }] },
    id: { authority: 'EPSG', code: 4326 },
  },
  etrs89: {
    type: 'GeographicCRS', name: 'ETRS89',
    datum: { type: 'GeodeticReferenceFrame', name: 'European Terrestrial Reference System 1989', ellipsoid: { name: 'GRS 1980', semi_major_axis: 6378137, inverse_flattening: 298.257222101 } },
    coordinate_system: { subtype: 'ellipsoidal', axis: [
      { name: 'Geodetic latitude', abbreviation: 'Lat', direction: 'north', unit: 'degree' },
      { name: 'Geodetic longitude', abbreviation: 'Lon', direction: 'east', unit: 'degree' }] },
    id: { authority: 'EPSG', code: 4258 },
  },
}

const param = (name, value, unit, code) => ({ name, value, unit, id: { authority: 'EPSG', code } })

function utm(base, zone, south, code) {
  const zoneName = `UTM zone ${zone}${south ? 'S' : 'N'}`
  return {
    $schema: 'https://proj.org/schemas/v0.7/projjson.schema.json',
    type: 'ProjectedCRS',
    name: `${BASES[base].name} / ${zoneName}`,
    base_crs: BASES[base],
    conversion: {
      name: zoneName,
      method: { name: 'Transverse Mercator', id: { authority: 'EPSG', code: 9807 } },
      parameters: [
        param('Latitude of natural origin', 0, 'degree', 8801),
        param('Longitude of natural origin', zone * 6 - 183, 'degree', 8802),
        param('Scale factor at natural origin', 0.9996, 'unity', 8805),
        param('False easting', 500000, 'metre', 8806),
        param('False northing', south ? 10000000 : 0, 'metre', 8807),
      ],
    },
    coordinate_system: { subtype: 'Cartesian', axis: [
      { name: 'Easting', abbreviation: 'E', direction: 'east', unit: 'metre' },
      { name: 'Northing', abbreviation: 'N', direction: 'north', unit: 'metre' }] },
    id: { authority: 'EPSG', code },
  }
}

/** PROJJSON for an EPSG code BurnParquet knows by heart, else null. */
export function projjsonForCode(code) {
  const m = /^EPSG:(\d+)$/i.exec(String(code ?? '').trim())
  if (!m) return null
  const n = Number(m[1])
  if (n >= 32601 && n <= 32660) return utm('wgs84', n - 32600, false, n)
  if (n >= 32701 && n <= 32760) return utm('wgs84', n - 32700, true, n)
  if (n >= 25828 && n <= 25838) return utm('etrs89', n - 25800, false, n)
  return null
}

/**
 * How to write a geometry column whose CRS is `crs` (core/crs.js CrsInfo):
 *   { mode: 'native', crs: <PROJJSON> }  keep the coordinates, write this CRS
 *   { mode: 'native', crs: undefined }   already lon/lat: write no CRS (GeoParquet's default, OGC:CRS84)
 *   { mode: 'native', crs: null }        unknown: keep the coordinates, say crs: null
 *   { mode: 'lonlat' }                   cannot write this CRS: reproject to lon/lat
 * @param {{ code: string|null, def: any, geographic: boolean, unknown: boolean }|null} crs
 */
export function geoParquetCrs(crs) {
  if (!crs || crs.unknown) return { mode: 'native', crs: null }
  if (crs.geographic) return { mode: 'native', crs: undefined }
  if (crs.def && typeof crs.def === 'object') return { mode: 'native', crs: crs.def }
  const pj = projjsonForCode(crs.code)
  return pj ? { mode: 'native', crs: pj } : { mode: 'lonlat' }
}
