// Basemaps that need no API key. Each keeps its attribution on the map.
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
    id: 'blank',
    label: 'None (works offline)',
    style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e9ecef' } }] },
  },
]

export const DEFAULT_BASEMAP = 'positron'
