// Basemaps that need no API key. Each keeps its attribution on the map.
// "Simple world" is embedded (Natural Earth 1:110m, scripts/make-world.mjs), so it works offline and on
// air-gapped machines; the map falls back to it when the tiles cannot be reached.
import WORLD from './world-110m.json'
const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'

const raster = (tiles, attribution, maxzoom = 19) => ({
  version: 8,
  sources: { base: { type: 'raster', tiles: [tiles], tileSize: 256, attribution, maxzoom } },
  layers: [{ id: 'base', type: 'raster', source: 'base' }],
})

export const BASEMAPS = [
  { id: 'positron', label: 'Light (OpenFreeMap)', style: 'https://tiles.openfreemap.org/styles/positron' },
  { id: 'dark', label: 'Dark (OpenFreeMap)', style: 'https://tiles.openfreemap.org/styles/dark' },
  { id: 'liberty', label: 'Streets (OpenFreeMap)', style: 'https://tiles.openfreemap.org/styles/liberty' },
  { id: 'osm', label: 'OpenStreetMap', style: raster('https://tile.openstreetmap.org/{z}/{x}/{y}.png', OSM) },
  {
    id: 'topo',
    label: 'Topographic (OpenTopoMap)',
    style: raster('https://tile.opentopomap.org/{z}/{x}/{y}.png', `${OSM}, SRTM | © <a href="https://opentopomap.org" target="_blank" rel="noopener">OpenTopoMap</a> (CC-BY-SA)`, 17),
  },
  {
    id: 'imagery',
    label: 'Satellite (Esri World Imagery)',
    style: raster(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    ),
  },
  {
    id: 'world',
    label: 'Simple world (works offline)',
    style: {
      version: 8,
      sources: {
        land: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: WORLD.land } }, attribution: 'Made with <a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a>' },
        borders: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: WORLD.borders } } },
      },
      layers: [
        { id: 'ocean', type: 'background', paint: { 'background-color': '#dde6ed' } },
        { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#f7f6f2' } },
        { id: 'coast', type: 'line', source: 'land', paint: { 'line-color': '#b5c3cf', 'line-width': 0.6 } },
        { id: 'borders', type: 'line', source: 'borders', paint: { 'line-color': '#c3c7cc', 'line-width': 0.6, 'line-dasharray': [3, 2] } },
      ],
    },
  },
  {
    id: 'blank',
    label: 'None (works offline)',
    style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e9ecef' } }] },
  },
]

/** Used when the theme does not name one (--basemap in ui/tokens.css) and the user has not picked one. */
export const DEFAULT_BASEMAP = 'positron'
/** Used offline: needs nothing from the network. */
export const OFFLINE_BASEMAP = 'world'
