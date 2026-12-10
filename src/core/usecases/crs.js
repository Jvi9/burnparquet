// Use cases about the coordinate system: repair a file whose CRS is missing or wrong by picking one,
// remembered per file.
//   setCrs(text)   use this CRS (EPSG code, "UTM 19S", proj4, WKT, PROJJSON; core/crs.js parseCrsText)
//                  instead of the file's; null or '' goes back to the file's own. Returns null or { message }.
import { parseCrsText } from '../crs.js'
import { assess } from '../quality.js'
import { describeGeo } from './geo-layer.js'
import { viewOf } from './view.js'

const prefKey = (file, source) => `crs:${file.name}:${source.numRows}`

/** The CRS remembered for this file, or null (use the file's own). A remembered text that no longer parses is ignored. */
export function forcedCrs(ctx, file, source) {
  const text = ctx.prefs?.get(prefKey(file, source))
  if (!text) return null
  try { return { ...parseCrsText(text), text } } catch { return null }
}

/** @param {import('../app.js').AppContext} ctx */
export function crsUseCases(ctx) {
  const { store } = ctx

  async function setCrs(text) {
    const state = store.get()
    if (state.status !== 'ready' || !state.geo) return { message: 'This file has no geometry to place.' }
    const clean = (text ?? '').trim()
    let crs = null
    let projection = null
    if (clean) {
      try { crs = { ...parseCrsText(clean), text: clean } } catch (e) { return { message: e.message } }
      if (crs.unknown) return { message: 'Pick a coordinate system, not an unknown one.' }
      const my = ctx.token
      projection = await ctx.projection.make(crs)
      if (my !== ctx.token) return null
      if (!projection) {
        return { message: crs.code
          ? `Could not get a definition for ${crs.code}: it is not built in and epsg.io could not be reached (offline?). Paste its proj4 string or WKT instead.`
          : `Could not use this definition (${crs.label}).` }
      }
    }
    const my = ctx.token
    const geoCols = state.source.columns.filter(c => c.isGeo)
    // A fresh layer from the rows: their geometry still reads in the file's own coordinates.
    const geo = await describeGeo(ctx.projection, state.source, state.rows, geoCols, projection ? { projection, override: crs } : null, state.shape, crs)
    if (my !== ctx.token) return null
    ctx.prefs?.set(prefKey(state.file, state.source), clean)
    const latest = store.get()
    const patch = { geo, bbox: null, bboxFilter: false }
    const quality = assess({ ...latest, ...patch })
    store.set({ ...patch, quality, view: viewOf(latest, { ...patch, quality }) }, ['geo', 'bbox', 'view'])
    return null
  }

  return { setCrs }
}
