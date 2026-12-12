// "Burn": GeoStriker's soft normalisation of a table (core/translate.py apply_map, without a name map),
// ported to the browser. Pure. The rules (blanks, zero-means-missing words, absent labels, aliases)
// come from burn-rules.json, copied from GeoStriker by scripts/sync-geostriker.mjs, and
// test/core/burn.test.mjs checks the result against GeoStriker's own output.
//
// What it does, as GeoStriker does:
// - column names in ASCII snake_case ('Altura (m)' -> 'altura_m'), duplicates numbered, originals kept
// - blank text ('', 'n/a', '-', 'sin dato'…) -> null; text trimmed
// - numbers stored as text -> numbers when 98 % of the values are numbers (codes with leading zeros stay text);
//   the few values that are not numbers become null and are counted
// - 0 -> null in columns whose name says height, diameter, age… (zero_means_missing)
// - rows whose value says nothing is here ('Vacío', 'dead') are kept and flagged feature_absent / absent_note
// - <name>_key matching columns for short text (folded, lowercase, aliases: 'München' -> 'munich')
// - columns empty in every row are dropped
// What it does not do: geometry repair (needs GEOS) and translations (a judgement step); /geostriker:strike does.
import RULES from './burn-rules.json' with { type: 'json' }

export { RULES as BURN_RULES }

// Letters that are not "base letter + mark", so NFKD alone would drop them (core/common.py _SPECIAL).
const SPECIAL = {
  ß: 'ss', ẞ: 'SS', ł: 'l', Ł: 'L', ø: 'o', Ø: 'O', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', đ: 'd', Đ: 'D',
  ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH', ı: 'i', ħ: 'h', Ħ: 'H', ŋ: 'n', Ŋ: 'N',
}
const SPECIAL_RE = new RegExp(`[${Object.keys(SPECIAL).join('')}]`, 'g')

/** Same letters, no marks: 'Klaipėda' -> 'Klaipeda', 'Łódź' -> 'Lodz', 'Straße' -> 'Strasse'. */
export function asciiFold(text) {
  return String(text).replace(SPECIAL_RE, c => SPECIAL[c]).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\x00-\x7F]/g, '')
}

/** Matching key: folded, lowercase, punctuation as single spaces. 'Saint-Étienne ' -> 'saint etienne'. */
export function matchKey(text) {
  return asciiFold(text).toLowerCase().replace(/[^0-9a-z]+/g, ' ').trim()
}

/** ASCII snake_case: 'Altura (m)' -> 'altura_m', 'camelCase' -> 'camel_case', '2020 total' -> 'c_2020_total'. */
export function snake(name) {
  let s = asciiFold(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  s = s.replace(/[^0-9a-zA-Z]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase()
  if (!s) s = 'col'
  if (/^\d/.test(s)) s = `c_${s}`
  return s
}

function uniqueNames(names) {
  const seen = new Map()
  return names.map(n => {
    if (!seen.has(n)) { seen.set(n, 0); return n }
    seen.set(n, seen.get(n) + 1)
    return `${n}_${seen.get(n)}`
  })
}

const isMissing = v => v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many ?? `${one}s`)}`

/** Codes like '007' or postal codes must stay text: more than 10 % of the values have a leading zero. */
function looksCode(strings) {
  let n = 0
  for (const s of strings) if (/^0\d+$/.test(s)) n++
  return strings.length > 0 && n / strings.length > 0.1
}

/** A text column: every value is missing, a string or a number, and at least one is a string (or all missing). */
function isText(values) {
  let strings = 0, others = 0
  for (const v of values) {
    if (isMissing(v)) continue
    if (typeof v === 'string') strings++
    else if (typeof v === 'number') others++
    else return false
  }
  return strings > 0 || others === 0
}

function isNumeric(values) {
  let any = false
  for (const v of values) {
    if (isMissing(v)) continue
    if (typeof v !== 'number') return false
    any = true
  }
  return any
}

/**
 * @typedef {{ name: string, values: any[], from: string|null }} BurnColumn  from: the original column, or null for an added one
 * @typedef {object} BurnInfo
 * @property {Record<string, string>} renamed       original -> new name, when it changed
 * @property {Record<string, number>} missingToNull per original column
 * @property {string[]} castNumeric                 original names
 * @property {Record<string, {count: number, examples: string[]}>} coercedToNull
 * @property {Record<string, number>} absent       per original column
 * @property {number} absentRows
 * @property {string[]} keys                        the _key columns added
 * @property {Record<string, number>} aliasesUsed
 * @property {string[]} droppedEmptyColumns
 * @property {string[]} steps                       one line each, GeoStriker's wording
 */

/**
 * @param {{ name: string, values: any[] }[]} input  the columns of the whole file, geometry included
 * @param {{ geometry?: string|null, rules?: typeof RULES }} [opts]  geometry: the geometry column (renamed 'geometry')
 * @returns {{ columns: BurnColumn[], info: BurnInfo }}
 */
export function burnColumns(input, { geometry = null, rules = RULES } = {}) {
  const keep = new Set(rules.keep)
  const blanks = new Set(rules.blanks)
  const zeroWords = rules.zero_means_missing.map(w => w.toLowerCase())
  const absentKeys = new Set(rules.absent_labels.map(matchKey))
  const aliases = new Map(Object.entries(rules.aliases).map(([k, v]) => [matchKey(k), matchKey(v)]))
  const n = input[0]?.values.length ?? 0
  /** @type {BurnInfo} */
  const info = {
    renamed: {}, missingToNull: {}, castNumeric: [], coercedToNull: {}, absent: {}, absentRows: 0,
    keys: [], aliasesUsed: {}, droppedEmptyColumns: [], steps: [],
  }

  // The geometry column is GeoStriker's 'geometry' whatever the file called it.
  const cols = input.map(c => ({ name: c.name === geometry ? 'geometry' : c.name, values: c.values, text: false }))

  // ---- missing values, numbers stored as text, absent labels: on the original columns ----
  const absent = new Array(n).fill(false)
  const absentNote = new Array(n).fill(null)
  for (const col of cols) {
    if (keep.has(col.name)) continue
    let s = col.values.slice()
    let count = 0
    col.text = isText(s)
    if (col.text) {
      for (let i = 0; i < n; i++) {
        const v = s[i]
        if (typeof v === 'string' && blanks.has(v.trim().toLowerCase())) { s[i] = null; count++ } else if (typeof v === 'string') s[i] = v.trim()
      }
      // labels that say nothing is here: flag the row, keep it and its value
      const sn = snake(col.name)
      if (absentKeys.size && !sn.endsWith('_key') && !sn.endsWith('_en')) {
        let hits = 0
        for (let i = 0; i < n; i++) {
          if (typeof s[i] === 'string' && absentKeys.has(matchKey(s[i]))) {
            hits++
            absent[i] = true
            const note = `${col.name}=${s[i]}`
            absentNote[i] = absentNote[i] ? `${absentNote[i]}; ${note}` : note
          }
        }
        if (hits) info.absent[col.name] = hits
      }
      // numbers stored as text
      const present = []
      for (const v of s) if (!isMissing(v)) present.push(String(v))
      if (present.length) {
        let ok = 0
        const bad = new Set()
        let badCount = 0
        for (const t of present) {
          if (NUMBER.test(t.replace(/,/g, '.'))) ok++
          else { badCount++; bad.add(t) }
        }
        if (ok / present.length >= 0.98 && !looksCode(present)) {
          if (badCount) info.coercedToNull[col.name] = { count: badCount, examples: [...bad].sort().slice(0, 5) }
          s = s.map(v => {
            if (isMissing(v)) return null
            const t = String(v).replace(/,/g, '.')
            return NUMBER.test(t) ? Number(t) : null
          })
          info.castNumeric.push(col.name)
          col.text = false
        }
      }
    }
    const lower = `${col.name} ${col.name}`.toLowerCase()
    if (isNumeric(s) && zeroWords.some(w => lower.includes(w))) {
      for (let i = 0; i < n; i++) if (s[i] === 0) { s[i] = null; count++ }
    }
    col.values = s
    if (count) info.missingToNull[col.name] = count
  }
  for (const a of absent) if (a) info.absentRows++
  if (info.absentRows) {
    const old = cols.find(c => c.name === 'feature_absent') // a burned file burned again keeps its flags
    const oldNote = cols.find(c => c.name === 'absent_note')
    const flags = absent.map((a, i) => a || !!old?.values[i])
    const notes = absentNote.map((x, i) => x || oldNote?.values[i] || null)
    /** @type {[string, any[]][]} */
    const flagCols = [['feature_absent', flags], ['absent_note', notes]]
    for (const [name, values] of flagCols) {
      const c = cols.find(k => k.name === name)
      if (c) c.values = values
      else cols.push({ name, values, text: false })
    }
  }

  // ---- matching keys -> <name>_key ----
  const have = new Set(cols.map(c => snake(c.name)))
  const keyCols = new Map()
  for (const col of cols) {
    if (keep.has(col.name) || !col.text) continue
    const sn = snake(col.name)
    if (sn.endsWith('_key') || have.has(`${sn}_key`)) continue // already keyed (a burned file again)
    if (!wantsKey(col.values, rules.key_max_len)) continue
    let viaAlias = 0
    keyCols.set(col.name, col.values.map(v => {
      if (isMissing(v)) return null
      let k = matchKey(v)
      if (aliases.has(k)) { k = aliases.get(k); viaAlias++ }
      return k || null
    }))
    if (viaAlias) info.aliasesUsed[col.name] = viaAlias
  }

  // ---- names: soft snake_case; then <name>, <name>_key; the flag columns last ----
  const order = cols.filter(c => !keep.has(c.name))
  const names = uniqueNames(order.map(c => snake(c.name)))
  const taken = new Set(names)
  const free = name => {
    while (taken.has(name)) name += '_'
    taken.add(name)
    return name
  }
  /** @type {BurnColumn[]} */
  let out = []
  order.forEach((c, i) => {
    out.push({ name: names[i], values: c.values, from: c.name })
    if (names[i] !== c.name) info.renamed[c.name] = names[i]
    if (keyCols.has(c.name)) {
      const k = free(`${names[i]}_key`)
      out.push({ name: k, values: keyCols.get(c.name), from: null })
      info.keys.push(k)
    }
  })
  for (const c of cols) if (keep.has(c.name)) out.push({ name: c.name, values: c.values, from: c.name === 'geometry' ? geometry ?? 'geometry' : c.name })

  // ---- drop columns empty in every row ----
  out = out.filter(c => {
    if (keep.has(c.name) || c.values.some(v => !isMissing(v))) return true
    info.droppedEmptyColumns.push(c.name)
    return false
  })

  const steps = info.steps
  const nMissing = Object.keys(info.missingToNull).length
  if (nMissing) steps.push(`blanks and zero-as-missing -> null in ${nMissing} columns`)
  if (info.castNumeric.length) steps.push(`numbers stored as text cast to numeric: ${info.castNumeric.join(', ')}`)
  const coerced = Object.values(info.coercedToNull).reduce((a, v) => a + v.count, 0)
  if (coerced) steps.push(`${plural(coerced, 'text value')} in numeric columns became null (listed in V13)`)
  if (info.absentRows) steps.push(`${plural(info.absentRows, 'row says', 'rows say')} nothing is here: flagged feature_absent, kept`)
  if (info.keys.length) {
    const al = Object.values(info.aliasesUsed).reduce((a, v) => a + v, 0)
    steps.push(`matching keys added: ${info.keys.join(', ')}${al ? ` (${al} values via aliases)` : ''}`)
  }
  const nRenamed = Object.keys(info.renamed).length
  if (nRenamed) steps.push(`renamed ${nRenamed} columns to soft snake_case (originals in metadata)`)
  if (info.droppedEmptyColumns.length) steps.push(`dropped columns empty in every row: ${info.droppedEmptyColumns.join(', ')}`)
  return { columns: out, info }
}

/** Default for a _key column: short text whose matching form differs from the value (not codes). */
function wantsKey(values, maxLen) {
  const present = []
  for (const v of values) if (!isMissing(v)) present.push(String(v))
  if (!present.length || looksCode(present)) return false
  let longest = 0
  for (const s of present) longest = Math.max(longest, [...s].length)
  if (longest > maxLen) return false
  return present.some(s => matchKey(s) !== s)
}

/** The burned file's name: '<snake_case stem>_burned'. 'Árboles 2024.gpkg' -> 'arboles_2024_burned'. */
export function burnedName(path) {
  const stem = String(path ?? 'data').split('/').pop().replace(/\.[^.]+$/, '')
  return `${snake(stem)}_burned`
}
