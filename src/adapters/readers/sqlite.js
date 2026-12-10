// A small read-only SQLite file reader, enough for GeoPackage: the schema (sqlite_master) and the rows
// of ordinary rowid tables, straight from the file's B-tree pages. No SQL, no indexes, no WAL: a
// .gpkg-wal next to the file (changes not yet checkpointed) is not read.
// Format: https://www.sqlite.org/fileformat2.html
//
//   const db = openSqlite(bytes)
//   db.tables                          [{ name, rootpage, sql, columns: [{ name, type, rowid }] }]
//   const t = db.table('roads')        { count, row(i) → { col: value } }

const MAGIC = 'SQLite format 3\u0000'

/** @param {Uint8Array} bytes the whole file */
export function openSqlite(bytes) {
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 16)) !== MAGIC) throw new Error('This is not a SQLite / GeoPackage file.')
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pageSize = dv.getUint16(16)
  if (pageSize === 1) pageSize = 65536
  const usable = pageSize - bytes[20]
  const encoding = dv.getUint32(56)
  const decoder = new TextDecoder(encoding === 2 ? 'utf-16le' : encoding === 3 ? 'utf-16be' : 'utf-8')
  const pageStart = n => (n - 1) * pageSize

  function varint(o) {
    let v = 0
    for (let i = 0; i < 8; i++) {
      const b = bytes[o + i]
      v = v * 128 + (b & 0x7f)
      if (!(b & 0x80)) return [v, i + 1]
    }
    return [v * 256 + bytes[o + 8], 9]
  }

  /** Every leaf cell of a table B-tree, in rowid order, as (page, offset) pairs. */
  function cells(root) {
    const pages = [], offsets = []
    const stack = [root]
    const seen = new Set()
    while (stack.length) {
      const n = stack.pop()
      if (seen.has(n) || n < 1 || pageStart(n) >= bytes.length) throw new Error('The file is damaged (bad page number).')
      seen.add(n)
      const base = pageStart(n)
      const head = base + (n === 1 ? 100 : 0)
      const type = bytes[head]
      const count = dv.getUint16(head + 3)
      if (type === 13) { // table leaf
        for (let i = 0; i < count; i++) { pages.push(n); offsets.push(base + dv.getUint16(head + 8 + 2 * i)) }
      } else if (type === 5) { // table interior: children left to right, then the right-most pointer
        const children = []
        for (let i = 0; i < count; i++) children.push(dv.getUint32(base + dv.getUint16(head + 12 + 2 * i)))
        children.push(dv.getUint32(head + 8))
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]) // stack: push in reverse
      } else {
        throw new Error('Only ordinary (rowid) tables can be read.')
      }
    }
    return { pages, offsets }
  }

  /** The record payload of a leaf cell, following overflow pages. Returns [payload bytes, rowid]. */
  function payload(o) {
    const [size, a] = varint(o)
    const [rowid, b] = varint(o + a)
    const start = o + a + b
    const maxLocal = usable - 35
    if (size <= maxLocal) return [bytes.subarray(start, start + size), rowid]
    const minLocal = Math.floor(((usable - 12) * 32) / 255) - 23
    const k = minLocal + ((size - minLocal) % (usable - 4))
    const local = k <= maxLocal ? k : minLocal
    const out = new Uint8Array(size)
    out.set(bytes.subarray(start, start + local))
    let filled = local
    let next = dv.getUint32(start + local)
    while (next && filled < size) {
      const p = pageStart(next)
      const take = Math.min(usable - 4, size - filled)
      out.set(bytes.subarray(p + 4, p + 4 + take), filled)
      filled += take
      next = dv.getUint32(p)
    }
    return [out, rowid]
  }

  /** A record's values, in column order. */
  function record(p) {
    const pv = new DataView(p.buffer, p.byteOffset, p.byteLength)
    const vint = o => {
      let v = 0
      for (let i = 0; i < 8; i++) { const b = p[o + i]; v = v * 128 + (b & 0x7f); if (!(b & 0x80)) return [v, i + 1] }
      return [v * 256 + p[o + 8], 9]
    }
    const [headerSize, h0] = vint(0)
    const types = []
    for (let o = h0; o < headerSize;) { const [t, n] = vint(o); types.push(t); o += n }
    const values = []
    let o = headerSize
    for (const t of types) {
      let v = null
      if (t === 1) { v = pv.getInt8(o); o += 1 }
      else if (t === 2) { v = pv.getInt16(o); o += 2 }
      else if (t === 3) { v = (pv.getInt8(o) * 65536) + pv.getUint16(o + 1); o += 3 }
      else if (t === 4) { v = pv.getInt32(o); o += 4 }
      else if (t === 5) { v = pv.getInt16(o) * 4294967296 + pv.getUint32(o + 2); o += 6 }
      else if (t === 6) { const big = pv.getBigInt64(o); v = big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString(); o += 8 }
      else if (t === 7) { v = pv.getFloat64(o); o += 8 }
      else if (t === 8) v = 0
      else if (t === 9) v = 1
      else if (t >= 12 && t % 2 === 0) { const n = (t - 12) / 2; v = p.subarray(o, o + n); o += n }
      else if (t >= 13) { const n = (t - 13) / 2; v = decoder.decode(p.subarray(o, o + n)); o += n }
      values.push(v)
    }
    return values
  }

  /** Rows of a table given its root page and column list. */
  function readTable(root, columns) {
    const { pages, offsets } = cells(root)
    return {
      count: offsets.length,
      row(i) {
        const [p, rowid] = payload(offsets[i])
        const values = record(p)
        /** @type {Record<string, any>} */
        const out = {}
        for (let c = 0; c < columns.length; c++) {
          const col = columns[c]
          // An INTEGER PRIMARY KEY is the rowid; the record stores NULL in its place.
          out[col.name] = col.rowid ? rowid : values[c] ?? null
        }
        return out
      },
      pages,
    }
  }

  const masterCols = ['type', 'name', 'tbl_name', 'rootpage', 'sql'].map(name => ({ name, type: '', rowid: false }))
  const master = readTable(1, masterCols)
  const tables = []
  for (let i = 0; i < master.count; i++) {
    const r = master.row(i)
    if (r.type !== 'table' || !r.sql || /\bWITHOUT\s+ROWID\b/i.test(r.sql)) continue
    tables.push({ name: r.name, rootpage: r.rootpage, sql: r.sql, columns: parseColumns(r.sql) })
  }
  return {
    pageSize,
    tables,
    /** @param {string} name */
    table(name) {
      const t = tables.find(x => x.name.toLowerCase() === name.toLowerCase())
      return t ? readTable(t.rootpage, t.columns) : null
    },
  }
}

/** Column names and declared types from a CREATE TABLE statement. */
export function parseColumns(sql) {
  const open = sql.indexOf('(')
  if (open < 0) return []
  // Split the body on top-level commas (types like DECIMAL(10,2) and CHECK(...) hold commas).
  const parts = []
  let depth = 0, cur = '', quote = null
  for (let i = open + 1; i < sql.length; i++) {
    const ch = sql[i]
    if (quote) { cur += ch; if (ch === quote) quote = null; continue }
    if (ch === '"' || ch === "'" || ch === '`' || ch === '[') { quote = ch === '[' ? ']' : ch; cur += ch; continue }
    if (ch === '(') depth++
    if (ch === ')') { if (depth === 0) { parts.push(cur); break } depth-- }
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue }
    cur += ch
  }
  const out = []
  for (const raw of parts) {
    const def = raw.trim()
    if (!def || /^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i.test(def)) continue
    const m = /^("(?:[^"]|"")+"|`[^`]+`|\[[^\]]+\]|'[^']+'|[^\s]+)\s*(.*)$/s.exec(def)
    if (!m) continue
    const name = m[1].replace(/^["`[']|["`\]']$/g, '').replace(/""/g, '"')
    const rest = m[2]
    const type = (/^([A-Za-z_][\w ]*?)(?=\s*(\(|\b(PRIMARY|NOT|NULL|DEFAULT|UNIQUE|CHECK|REFERENCES|COLLATE|CONSTRAINT|GENERATED|AS)\b|$))/i.exec(rest)?.[1] ?? '').trim()
    const rowid = /^INTEGER$/i.test(type) && /\bPRIMARY\s+KEY\b/i.test(rest) && !/\bDESC\b/i.test(rest)
    out.push({ name, type, rowid })
  }
  return out
}
