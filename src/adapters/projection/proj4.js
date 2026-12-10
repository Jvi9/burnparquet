// ProjectionPort with proj4. Unknown EPSG codes are looked up on epsg.io when online
// (only the code is sent, never data).
import proj4 from 'proj4'
import { builtinDefinition } from '../../core/crs.js'

/** @returns {import('../../ports/index.js').Projection} */
export function createProj4Projection({ fetchDefinition = lookupEpsg } = {}) {
  return {
    async make(crs) {
      if (crs.unknown) return null
      if (crs.geographic) return { identity: true, forward: p => p, inverse: p => p }
      let def = crs.def ?? builtinDefinition(crs.code)
      if (!def && crs.code) def = await fetchDefinition(crs.code)
      if (!def) return null
      try {
        const converter = proj4(/** @type {string} */ (def), 'EPSG:4326') // a proj4 string, WKT or PROJJSON
        return { identity: false, forward: p => converter.forward(p), inverse: p => converter.inverse(p) }
      } catch {
        return null
      }
    },
  }
}

async function lookupEpsg(code) {
  const m = /^EPSG:(\d+)$/.exec(code)
  if (!m || (typeof navigator !== 'undefined' && !navigator.onLine)) return null
  try {
    const res = await fetch(`https://epsg.io/${m[1]}.proj4`)
    if (!res.ok) return null
    const text = (await res.text()).trim()
    return text.startsWith('+') ? text : null
  } catch {
    return null
  }
}
