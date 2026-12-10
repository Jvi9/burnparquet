// Columnar rows. Loaded rows are stored by column: numbers and dates in Float64Array, repeated text as
// dictionary codes, booleans as bytes, anything else (geometry, lists, mixed values) in a plain array.
// Each row is a tiny object holding only its index; its fields are getters shared by every row through
// one prototype, so `rows[rid][col]`, `for…in`, `col in row` and JSON.stringify(row) work as before,
// while 1 M rows × 10 columns take tens of MB instead of about 1 GB. Pure; no packages.
//
//   const table = createTable()
//   const rows = table.append(objectsFromTheReader)   // Row objects, rid = position in table.rows
//   table.append(nextPage)                            // the same table grows; earlier rows stay valid
//
// Rows are read-only. A column that meets a value its storage cannot hold (text in a number column,
// say) becomes a plain array; a column first seen on a later page is null on the earlier rows.

const INDEX = Symbol('rid')
const TABLE = Symbol('table')
const NO_CODE = 0xffffffff
/** Text columns keep a dictionary while it stays below this share of the rows (or 256 values). */
const DICT_SHARE = 0.5

/** A value computed on read (core/geo.js slimGeometry stores geometry once this way). */
class Lazy { constructor(fn) { this.fn = fn } }

const isDateValue = v => v instanceof Date || Object.prototype.toString.call(v) === '[object Date]'

function kindOf(v) {
  if (typeof v === 'number') return 'num'
  if (typeof v === 'string') return 'dict'
  if (typeof v === 'boolean') return 'bool'
  if (isDateValue(v)) return 'date'
  return 'any'
}

/** Storage for one column; `capacity` grows by doubling. */
function createColumn(kind, capacity) {
  const col = { kind, nulls: null, data: null, strings: null, codes: null }
  if (kind === 'num' || kind === 'date') col.data = new Float64Array(capacity)
  else if (kind === 'bool') col.data = new Uint8Array(capacity).fill(2)
  else if (kind === 'dict') { col.data = new Uint32Array(capacity).fill(NO_CODE); col.strings = []; col.codes = new Map() }
  else col.data = new Array(capacity).fill(null)
  return col
}

function grow(col, capacity) {
  if (col.data.length >= capacity) return
  if (Array.isArray(col.data)) { const old = col.data.length; col.data.length = capacity; col.data.fill(null, old); return }
  const next = new /** @type {any} */ (col.data.constructor)(capacity)
  next.set(col.data)
  if (col.kind === 'bool') next.fill(2, col.data.length)
  if (col.kind === 'dict') next.fill(NO_CODE, col.data.length)
  col.data = next
  if (col.nulls) { const n = new Uint8Array(capacity); n.set(col.nulls); col.nulls = n }
}

function read(col, i) {
  switch (col.kind) {
    case 'num': return col.nulls?.[i] ? null : col.data[i]
    case 'date': return col.nulls?.[i] ? null : new Date(col.data[i])
    case 'bool': { const b = col.data[i]; return b === 2 ? null : b === 1 }
    case 'dict': { const c = col.data[i]; return c === NO_CODE ? null : col.strings[c] }
    default: { const v = col.data[i]; return v instanceof Lazy ? v.fn() : v }
  }
}

/** Writes v at i; returns false when the column's storage cannot hold it. */
function write(col, i, v) {
  if (v === null || v === undefined) {
    if (col.kind === 'num' || col.kind === 'date') { col.nulls ??= new Uint8Array(col.data.length); col.nulls[i] = 1 }
    return true // bool, dict and any already start as null
  }
  switch (col.kind) {
    case 'num': if (typeof v !== 'number') return false; col.data[i] = v; return true
    case 'date': if (!isDateValue(v)) return false; col.data[i] = v.getTime(); return true
    case 'bool': if (typeof v !== 'boolean') return false; col.data[i] = v ? 1 : 0; return true
    case 'dict': {
      if (typeof v !== 'string') return false
      let c = col.codes.get(v)
      if (c === undefined) { c = col.strings.length; col.strings.push(v); col.codes.set(v, c) }
      col.data[i] = c
      return true
    }
    default: col.data[i] = v; return true
  }
}

/** Turns a column into a plain array (its storage could not hold a new value, or text is too varied). */
function toAny(col, length) {
  const values = new Array(col.data.length).fill(null)
  for (let i = 0; i < length; i++) values[i] = read(col, i)
  col.kind = 'any'
  col.data = values
  col.nulls = col.strings = col.codes = null
}

export function createTable() {
  /** @type {Map<string, ReturnType<typeof createColumn>>} */
  const cols = new Map()
  const names = []
  const rows = []
  let capacity = 0
  const table = { names, rows, cols, get length() { return rows.length }, append, setLazy, stats }
  const proto = Object.create(null)
  Object.defineProperty(proto, TABLE, { value: table })
  Object.defineProperty(proto, 'toJSON', {
    value() { const o = {}; for (const n of names) o[n] = this[n]; return o },
    writable: true, configurable: true, enumerable: false,
  })

  function addColumn(name, kind) {
    const col = createColumn(kind, capacity)
    cols.set(name, col)
    names.push(name)
    if (name !== 'toJSON') {
      Object.defineProperty(proto, name, {
        get() { return read(col, this[INDEX]) },
        enumerable: true, configurable: true,
      })
    }
    return col
  }

  /** Adds rows (plain objects); returns their Row objects, also pushed onto table.rows. */
  function append(objects) {
    const start = rows.length
    const end = start + objects.length
    if (end > capacity) {
      capacity = Math.max(end, capacity * 2, 1024)
      for (const col of cols.values()) grow(col, capacity)
    }
    // Columns seen in this page, in first-seen order; the first non-null value picks the storage.
    for (const o of objects) {
      for (const k in o) {
        if (cols.has(k)) continue
        let kind = 'any'
        for (const p of objects) { const v = p[k]; if (v !== null && v !== undefined) { kind = kindOf(v); break } }
        addColumn(k, kind)
      }
    }
    for (const [name, col] of cols) {
      for (let j = 0; j < objects.length; j++) {
        const v = objects[j][name]
        if (!write(col, start + j, v)) { toAny(col, start + j); write(col, start + j, v) }
      }
      // Text with mostly different values gains nothing from a dictionary.
      if (col.kind === 'dict' && col.strings.length > 256 && col.strings.length > end * DICT_SHARE) toAny(col, end)
    }
    const out = new Array(objects.length)
    for (let j = 0; j < objects.length; j++) {
      const r = Object.create(proto)
      r[INDEX] = start + j
      out[j] = r
      rows.push(r)
    }
    return out
  }

  /** Replaces a stored value with one computed on read. */
  function setLazy(name, rid, fn) {
    const col = cols.get(name)
    if (!col) return
    if (col.kind !== 'any') toAny(col, rows.length)
    col.data[rid] = new Lazy(fn)
  }

  /** How each column is stored, for the overview's file details and tests. */
  function stats() {
    return names.map(n => {
      const c = cols.get(n)
      return { name: n, kind: c.kind, distinct: c.strings?.length ?? null }
    })
  }

  return table
}

/** The table a Row object belongs to, or null for plain objects. */
export function tableOf(row) {
  return row && typeof row === 'object' ? row[TABLE] ?? null : null
}

/** The rows of `objects` stored by column: a new table, or appended to the table of `previous`. */
export function columnar(objects, previous = null) {
  const table = (previous?.length && tableOf(previous[0])) || createTable()
  return table.append(objects)
}
