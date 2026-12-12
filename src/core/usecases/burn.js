// Use case "Burn": the whole file, normalised with GeoStriker's rules (core/burn.js), as a table a
// writer turns into <stem>_burned.parquet. It reads every row from the source page by page (not only
// the loaded rows, and without the filters: it normalises the delivery, not a view of it).
//   burnFile({ onProgress })  -> BurnedTable; onProgress(done, total) after each page
import { burnColumns, burnedName, BURN_RULES } from '../burn.js'
import { kindOfValues } from '../export.js'
import { mapCoordinates } from '../geo.js'
import { geoParquetCrs } from '../projjson.js'

/**
 * @typedef {object} BurnedTable
 * @property {string} name                 file name without extension: '<stem>_burned'
 * @property {{ name: string, kind: import('../export.js').ExportKind, values: any[] }[]} columns
 * @property {string|null} geoColumn       'geometry' when there is one
 * @property {object|null|undefined} geoCrs  PROJJSON to write, null (unknown) or undefined (lon/lat, the default)
 * @property {{ steps: string[], [key: string]: any }} meta  the 'geostriker' metadata block (GeoStriker's build_meta keys)
 * @property {number} numRows
 * @property {import('../burn.js').BurnInfo} info
 */

/** @param {import('../app.js').AppContext} ctx */
export function burnUseCases(ctx) {
  const { store } = ctx

  /** @param {{ onProgress?: (done: number, total: number) => void }} [opts] @returns {Promise<BurnedTable>} */
  async function burnFile({ onProgress } = {}) {
    const state = store.get()
    if (state.status !== 'ready') throw new Error('Open a table first.')
    const src = state.source
    const total = src.numRows
    const names = src.columns.map(c => c.name)
    const values = names.map(() => new Array(total))
    const page = ctx.pageRows
    for (let start = 0; start < total; start += page) {
      const end = Math.min(start + page, total)
      const rows = await src.readRows(start, end)
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]
        for (let j = 0; j < names.length; j++) values[j][start + i] = r[names[j]] ?? null
      }
      onProgress?.(end, total)
    }

    // Geometry: kept as delivered with its CRS when BurnParquet can write that CRS, else in lon/lat.
    const steps = []
    const g = state.geo
    let geoCrs
    let crsSource = null
    if (g) {
      crsSource = g.local ? null : g.override ? 'user' : 'source'
      if (g.override) steps.push(`CRS ${g.crs.label} assigned by the user`)
      const how = geoParquetCrs(g.local ? null : g.crs)
      geoCrs = how.crs
      if (how.mode === 'lonlat') {
        const j = names.indexOf(g.column)
        const fwd = g.projection.forward
        values[j] = values[j].map(v => (v && typeof v === 'object' && v.type ? mapCoordinates(v, fwd) : v))
        geoCrs = undefined
        steps.push(`reprojected ${g.crs.label} -> OGC:CRS84 (BurnParquet cannot write ${g.crs.label} as PROJJSON)`)
      }
    }

    const { columns, info } = burnColumns(names.map((name, j) => ({ name, values: values[j] })), { geometry: g?.column ?? null })
    steps.push(...info.steps)
    if (g) steps.push('geometry not checked or repaired (BurnParquet cannot; /geostriker:strike does)')
    steps.push(`written as ${g ? 'GeoParquet' : 'Parquet'} (snappy) by BurnParquet`)

    const file = state.file
    const meta = {
      geostriker_version: BURN_RULES.geostriker_version,
      processed_by: 'BurnParquet',
      processed_at: new Date().toISOString().replace(/\.\d+Z$/, '+00:00'),
      source: file?.name ?? state.entry?.path ?? null,
      source_layer: null,
      source_sha256: await sha256(file),
      licence: 'unknown',
      date: 'date_tbd',
      steps,
      crs_source: g ? crsSource : null,
    }
    if (file?.url) meta.source_url = file.url
    if (Object.keys(info.renamed).length) meta.original_names = info.renamed

    return {
      name: burnedName(state.entry?.path ?? file?.name),
      columns: columns.map(c => ({ name: c.name, values: c.values, kind: c.name === 'geometry' && g ? 'geometry' : kindOfValues(c.values) })),
      geoColumn: g ? 'geometry' : null,
      geoCrs,
      meta,
      numRows: total,
      info,
    }
  }

  return { burnFile }
}

const MAX_HASH_BYTES = 1024 ** 3 // hashing reads the whole file into memory once

/** sha256 of a local file (as GeoStriker records it), or null for a web address or a very large file. */
async function sha256(file) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle || !file || typeof file.arrayBuffer !== 'function' || !(file.size <= MAX_HASH_BYTES) || file.url) return null
  try {
    const hash = new Uint8Array(await subtle.digest('SHA-256', await file.arrayBuffer()))
    return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}
