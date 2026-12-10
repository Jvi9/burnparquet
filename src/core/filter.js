// Row filters typed as text, compiled into a test over a row. Pure.
//
//   temperature > 25 and name = "Pulse-0004"
//   date >= 2026-06-25 and not (battery < 3.6 or status is null)
//   sensor_id in ("a1", "b2")   ·   name ~ pulse   (contains, any case)   ·   name !~ test
//
//   columns   a bare name (letters, digits, _ and .), or `any name` / "any name" in quotes
//   operators = == != <> > >= < <= ~ !~ in, is null, is not null; combine with and, or, not, ( )
//   values    numbers, "text" or 'text', dates (2026-06-25, 2026-06-25T10:00, …Z), true, false, null,
//             or a bare word (read as text)
// Rows with no value fail every comparison except != and is null. Dates compare by time.
import { isDate } from './format.js'

export class FilterError extends Error {
  /** @param {string} message @param {number} at character position */
  constructor(message, at) { super(message); this.at = at }
}

const DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?/
const OPS = ['==', '!=', '<>', '>=', '<=', '!~', '=', '>', '<', '~']

function tokenize(text) {
  const out = []
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (/\s/.test(c)) { i++; continue }
    const at = i
    if (c === '(' || c === ')' || c === ',') { out.push({ t: c, at }); i++; continue }
    const op = OPS.find(o => text.startsWith(o, i))
    if (op) { out.push({ t: 'op', v: op === '==' ? '=' : op === '<>' ? '!=' : op, at }); i += op.length; continue }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1, s = ''
      while (j < text.length && text[j] !== c) { if (text[j] === '\\' && j + 1 < text.length) j++; s += text[j++] }
      if (j >= text.length) throw new FilterError(`Missing closing ${c}`, at)
      out.push({ t: c === '`' ? 'name' : 'str', v: s, quoted: c, at })
      i = j + 1
      continue
    }
    const date = DATE.exec(text.slice(i))
    if (date && !/[\w.]/.test(text[i + date[0].length] ?? '')) {
      const iso = date[0].replace(' ', 'T')
      const t = Date.parse(/T/.test(iso) && !/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? `${iso}Z` : iso)
      if (Number.isNaN(t)) throw new FilterError(`Not a date: ${date[0]}`, at)
      out.push({ t: 'date', v: t, at }); i += date[0].length; continue
    }
    const n = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(text.slice(i))
    if (n && !/[A-Za-z_]/.test(text[i + n[0].length] ?? '')) { out.push({ t: 'num', v: Number(n[0]), at }); i += n[0].length; continue }
    const w = /^[\p{L}_][\p{L}\p{N}_.\-]*/u.exec(text.slice(i))
    if (w) { out.push({ t: 'word', v: w[0], at }); i += w[0].length; continue }
    throw new FilterError(`Unexpected "${c}"`, at)
  }
  return out
}

const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'null', 'true', 'false'])
const kw = (tok, word) => tok?.t === 'word' && tok.v.toLowerCase() === word

/**
 * @param {string} text
 * @param {string[]} columns  column names, for checking and for case-insensitive matching
 * @returns {(row: object) => boolean}
 */
export function compileFilter(text, columns) {
  const toks = tokenize(text)
  if (!toks.length) throw new FilterError('Type a condition, for example: temperature > 25', 0)
  let p = 0
  const peek = () => toks[p]
  const end = () => (toks[p] ? toks[p].at : text.length)

  const column = () => {
    const tok = toks[p]
    if (!tok || !(tok.t === 'word' || tok.t === 'name' || (tok.t === 'str' && tok.quoted === '"'))) throw new FilterError('Expected a column name', end())
    if (tok.t === 'word' && KEYWORDS.has(tok.v.toLowerCase())) throw new FilterError(`Expected a column name before "${tok.v}"`, tok.at)
    p++
    const name = columns.includes(tok.v) ? tok.v : columns.find(c => c.toLowerCase() === tok.v.toLowerCase())
    if (name === undefined) throw new FilterError(`No column named "${tok.v}"`, tok.at)
    return name
  }

  const value = () => {
    const tok = toks[p]
    if (!tok) throw new FilterError('Expected a value', end())
    p++
    if (tok.t === 'num' || tok.t === 'date') return { kind: tok.t, v: tok.v }
    if (tok.t === 'str') return { kind: 'str', v: tok.v }
    if (tok.t === 'word') {
      const w = tok.v.toLowerCase()
      if (w === 'true' || w === 'false') return { kind: 'bool', v: w === 'true' }
      if (w === 'null') return { kind: 'null', v: null }
      if (w === 'and' || w === 'or') throw new FilterError(`Expected a value before "${tok.v}"`, tok.at)
      return { kind: 'str', v: tok.v }
    }
    throw new FilterError('Expected a value', tok.at)
  }

  const comparison = () => {
    const col = column()
    const tok = peek()
    if (kw(tok, 'is')) {
      p++
      const negate = kw(peek(), 'not')
      if (negate) p++
      if (!kw(peek(), 'null')) throw new FilterError('Expected "null" after "is"', end())
      p++
      return negate ? r => !isNull(r[col]) : r => isNull(r[col])
    }
    if (kw(tok, 'in') || (kw(tok, 'not') && kw(toks[p + 1], 'in'))) {
      const negate = kw(tok, 'not')
      p += negate ? 2 : 1
      if (peek()?.t !== '(') throw new FilterError('Expected ( after "in"', end())
      p++
      const vals = [value()]
      while (peek()?.t === ',') { p++; vals.push(value()) }
      if (peek()?.t !== ')') throw new FilterError('Expected )', end())
      p++
      const test = r => vals.some(v => compare(r[col], '=', v))
      return negate ? r => !test(r) : test
    }
    if (tok?.t !== 'op') throw new FilterError(`Expected an operator after ${col} (=, !=, >, <, ~, in, is null)`, end())
    p++
    const v = value()
    return r => compare(r[col], tok.v, v)
  }

  const primary = () => {
    if (peek()?.t === '(') {
      p++
      const e = or()
      if (peek()?.t !== ')') throw new FilterError('Expected )', end())
      p++
      return e
    }
    return comparison()
  }
  const not = () => {
    if (kw(peek(), 'not') && !kw(toks[p + 1], 'in')) { p++; const e = not(); return r => !e(r) }
    return primary()
  }
  const and = () => {
    let e = not()
    while (kw(peek(), 'and')) { p++; const a = e, b = not(); e = r => a(r) && b(r) }
    return e
  }
  const or = () => {
    let e = and()
    while (kw(peek(), 'or')) { p++; const a = e, b = and(); e = r => a(r) || b(r) }
    return e
  }

  const test = or()
  if (p < toks.length) throw new FilterError(`Unexpected "${text.slice(toks[p].at).split(/\s/)[0]}" (join conditions with and / or)`, toks[p].at)
  return test
}

const isNull = v => v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))

/** One comparison. Values are matched to the cell's type: dates by time, numbers as numbers. */
function compare(cell, op, { kind, v }) {
  if (kind === 'null') return op === '=' ? isNull(cell) : op === '!=' ? !isNull(cell) : false
  if (isNull(cell)) return op === '!=' || op === '!~'
  if (op === '~' || op === '!~') {
    const has = String(isDate(cell) ? cell.toISOString() : cell).toLowerCase().includes(String(v).toLowerCase())
    return op === '~' ? has : !has
  }
  let a = cell, b = v
  if (isDate(cell)) {
    a = cell.getTime()
    b = kind === 'date' || kind === 'num' ? v : Date.parse(String(v))
    if (Number.isNaN(b)) return op === '!='
  } else if (typeof cell === 'number') {
    if (kind === 'str') { b = Number(v); if (Number.isNaN(b)) return op === '!=' }
    if (kind === 'bool') b = v ? 1 : 0
  } else if (typeof cell === 'boolean') {
    if (kind !== 'bool') b = String(v).toLowerCase() === 'true' ? true : String(v).toLowerCase() === 'false' ? false : v
  } else {
    a = String(cell)
    b = kind === 'date' ? null : String(v)
    if (b === null) { const t = Date.parse(a); if (Number.isNaN(t)) return op === '!='; a = t; b = v }
  }
  switch (op) {
    case '=': return a === b
    case '!=': return a !== b
    case '>': return a > b
    case '>=': return a >= b
    case '<': return a < b
    case '<=': return a <= b
  }
  return false
}
