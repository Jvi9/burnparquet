// ReaderPort for Parquet and GeoParquet (hyparquet). Opens lazily: only the footer is read here.
import { asyncBufferFromBlob, cachedAsyncBuffer, parquetMetadataAsync, parquetReadObjects, parquetSchema } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import { cleanRow } from '../../core/dataset.js'

/** @type {import('../../ports/index.js').Reader} */
export const parquetReader = {
  id: 'parquet',
  accepts: name => /\.(parquet|geoparquet|pq)$/i.test(name),
  open: openParquet,
}

export async function openParquet(file) {
  const buffer = cachedAsyncBuffer(asyncBufferFromBlob(file))
  const metadata = await parquetMetadataAsync(buffer)
  const tree = parquetSchema(metadata)
  const kv = Object.fromEntries((metadata.key_value_metadata ?? []).map(({ key, value }) => [key, value]))
  let geoMeta = null
  if (kv.geo) {
    try { geoMeta = JSON.parse(kv.geo) } catch { geoMeta = null }
  }
  return {
    kind: 'parquet',
    numRows: Number(metadata.num_rows),
    columns: tree.children.map(child => describeColumn(child, metadata)),
    meta: { metadata, kv, geoMeta },
    async readRows(rowStart, rowEnd) {
      const rows = await parquetReadObjects({ file: buffer, metadata, compressors, rowStart, rowEnd })
      return rows.map(cleanRow)
    },
    /** Only these columns, every row: Parquet is columnar, so the rest of the file is never decoded. */
    async readColumns(names) {
      const rows = await parquetReadObjects({ file: buffer, metadata, compressors, columns: names })
      return rows.map(cleanRow)
    },
  }
}

function describeColumn(node, metadata) {
  const el = node.element
  const lt = el.logical_type
  const type = node.children.length ? (lt?.type ?? el.converted_type ?? 'GROUP') : (lt?.type ?? el.converted_type ?? el.type)
  const isGeo = lt?.type === 'GEOMETRY' || lt?.type === 'GEOGRAPHY'
  const codecs = new Set()
  for (const rg of metadata.row_groups) {
    for (const c of rg.columns) if (c.meta_data?.path_in_schema?.[0] === el.name) codecs.add(c.meta_data.codec)
  }
  return {
    name: el.name,
    type,
    physical: el.type ?? 'GROUP',
    nullable: el.repetition_type !== 'REQUIRED',
    isGeo,
    geoKind: isGeo ? lt.type : null,
    crs: isGeo ? lt.crs : undefined,
    codecs: [...codecs],
  }
}
