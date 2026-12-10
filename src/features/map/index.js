// MAP · the data on a map.
// Shows:    features reprojected to lon/lat; cursor coordinates (lon/lat + file CRS); bbox drawing,
//           typing and filtering; basemap switcher; colour by a numeric column; the selected feature.
// Shapes:   tables with a geometry column (GeoParquet, native GEOMETRY, GeoJSON).
// Listens:  dataset, rows, view, bbox, selection, theme.
// Sends:    app.select(rid, 'map'), app.setBbox(bbox, filterOn).
// MapLibre is heavy, so map-view.js is imported only the first time the map is shown.
import './map.css'

const TEMPLATE = `
  <div class="map-wrap">
    <div id="map"></div>
    <div class="map-toolbar">
      <button id="fitData" title="Zoom to the data">⤢ Fit to data</button>
      <button id="drawBbox" title="Drag a rectangle on the map">▭ Draw bbox</button>
      <span class="goto-wrap">
        <button id="gotoBboxToggle" title="Type a bbox to zoom to">⌖ Go to bbox</button>
        <form id="gotoBboxForm" class="map-card goto" hidden>
          <label>minx, miny, maxx, maxy
            <input id="gotoBboxInput" placeholder="-70.5, -24.2, -68.1, -22.0" autocomplete="off">
          </label>
          <div class="row">
            <select id="gotoBboxCrs"></select>
            <button type="submit" class="primary">Go</button>
          </div>
        </form>
      </span>
      <label>Colour by <select id="colorBySelect"></select></label>
      <label>Basemap <select id="basemapSelect"></select></label>
    </div>
    <div id="bboxPanel" class="map-card bbox" hidden>
      <h4>Bounding box</h4>
      <div class="bbox-row"><span class="label">WGS84</span><code id="bboxWgs84"></code><button id="bboxCopyWgs" title="Copy">⧉</button></div>
      <div class="bbox-row" id="bboxNativeRow" hidden><span class="label"></span><code id="bboxNative"></code><button id="bboxCopyNative" title="Copy">⧉</button></div>
      <label class="check"><input type="checkbox" id="bboxFilter"> Only show rows inside</label>
      <div class="row">
        <button id="bboxCopyWkt">Copy WKT</button>
        <button id="bboxZoom">Zoom</button>
        <button id="bboxClear">Clear</button>
      </div>
    </div>
    <div id="mapLegend" class="map-card legend" hidden></div>
    <div id="mapNote" class="map-note" hidden></div>
    <div id="cursorCoords" class="coords" title="Click to copy lon, lat">Move the cursor over the map</div>
  </div>`

function layerFrom(state) {
  const g = state.geo
  if (!g?.projection) return null
  return {
    features: g.features, bboxes: g.bboxes, extent: g.extent, projection: g.projection, crs: g.crs,
    numericColumns: state.numericColumns, getValue: (rid, col) => state.rows[rid]?.[col],
  }
}

/** @returns {import('../../ports/index.js').Panel} */
export function createMapPanel() {
  let root, ctx
  let viewPromise = null

  function getView() {
    viewPromise ??= import('./map-view.js').then(({ createMapView }) => createMapView(root, {
      onSelect: rid => ctx.app.select(rid, 'map'),
      onBboxChange: (bbox, filterOn) => ctx.app.setBbox(bbox, filterOn),
      clipboard: ctx.clipboard,
      prefs: ctx.prefs,
    }))
    return viewPromise
  }

  return {
    id: 'map',
    title: 'Map',
    slot: 'tab',
    supports: state => state.status === 'ready' && !!state.geo,
    mount(el, context) {
      root = el
      ctx = context
      el.innerHTML = TEMPLATE
    },
    async show() {
      const mv = await getView()
      mv.show()
    },
    async update(state, changes) {
      const mv = await getView()
      if (changes.has('dataset') || changes.has('rows')) {
        mv.setLayer(layerFrom(state), { fit: changes.has('dataset') })
        mv.note(state.geo?.note)
      }
      if (changes.has('bbox') && !state.bbox && mv.bbox) mv.clearBbox()
      if (['dataset', 'rows', 'view', 'bbox'].some(c => changes.has(c))) mv.setVisible(state.bboxFilter ? new Set(state.view) : null)
      if (state.selection && (changes.has('selection') || changes.has('dataset') || changes.has('rows'))) {
        mv.select(state.selection.rid, { fly: changes.has('selection') && state.selection.from !== 'map' })
      }
      if (changes.has('theme')) mv.refreshTheme()
    },
  }
}
