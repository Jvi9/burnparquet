// Copies GeoStriker's normalisation rules into BurnParquet, so "Burn" follows the same rules as
// /geostriker:strike, and writes a golden file from GeoStriker's own Python for the parity test.
//
//   node scripts/sync-geostriker.mjs [GEOSTRIKER_DIR]
//
// GEOSTRIKER_DIR defaults to the newest ~/.claude/plugins/cache/*/geostriker/<version>/.
// Writes src/core/burn-rules.json (always) and test/fixtures/geostriker-golden.json (when GeoStriker's
// .venv is there). Commit both. Re-run after updating GeoStriker; the test then shows what changed.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'

const ROOT = resolve(import.meta.dirname, '..')

function findGeoStriker() {
  const cache = join(homedir(), '.claude/plugins/cache')
  const found = []
  for (const market of existsSync(cache) ? readdirSync(cache) : []) {
    const dir = join(cache, market, 'geostriker')
    if (!existsSync(dir)) continue
    for (const v of readdirSync(dir)) {
      const p = join(dir, v)
      if (existsSync(join(p, 'core/translate.py'))) found.push(p)
    }
  }
  return found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
}

/** Enough TOML for preferences.toml and aliases.toml: sections, quoted keys, strings, numbers, arrays. */
export function parseToml(text) {
  const out = {}
  let section = out
  let pending = ''
  for (const raw of text.split('\n')) {
    let line = ''
    let quoted = false
    for (const ch of raw) { // drop comments outside strings
      if (ch === '"') quoted = !quoted
      if (ch === '#' && !quoted) break
      line += ch
    }
    pending += `${line.trim()} `
    const open = (pending.match(/\[/g) ?? []).length - (pending.match(/\]/g) ?? []).length
    if (open > 0 && pending.includes('=')) continue // a multi-line array
    const stmt = pending.trim()
    pending = ''
    if (!stmt) continue
    const sec = stmt.match(/^\[([^\]]+)\]$/)
    if (sec) { section = out[sec[1].trim()] = {}; continue }
    const kv = stmt.match(/^("([^"]*)"|[A-Za-z0-9_-]+)\s*=\s*(.+)$/)
    if (!kv) throw new Error(`TOML: cannot read "${stmt}"`)
    const key = kv[2] ?? kv[1]
    section[key] = JSON.parse(kv[3].replace(/,\s*\]/g, ']'))
  }
  return out
}

/** A Python set or list of string literals, e.g. BLANKS = {"", "null", …}. */
function pythonStrings(src, name) {
  const m = src.match(new RegExp(`^${name}\\s*=\\s*[{[]([^}\\]]*)[}\\]]`, 'm'))
  if (!m) throw new Error(`translate.py: ${name} not found`)
  return [...m[1].matchAll(/"([^"]*)"/g)].map(x => x[1])
}

const dir = resolve(process.argv[2] ?? findGeoStriker() ?? '')
if (!existsSync(join(dir, 'core/translate.py'))) {
  console.error('GeoStriker not found: pass its folder (the one with core/translate.py)')
  process.exit(1)
}
const prefs = parseToml(readFileSync(join(dir, 'preferences.toml'), 'utf8'))
const aliasSections = parseToml(readFileSync(join(dir, 'aliases.toml'), 'utf8'))
const translate = readFileSync(join(dir, 'core/translate.py'), 'utf8')
const version = parseToml(readFileSync(join(dir, 'pyproject.toml'), 'utf8')).project.version

const aliases = {}
for (const sec of Object.values(aliasSections)) if (sec && typeof sec === 'object') Object.assign(aliases, sec)

const rules = {
  geostriker_version: version,
  blanks: pythonStrings(translate, 'BLANKS').sort(),
  keep: pythonStrings(translate, 'KEEP'),
  zero_means_missing: prefs.vector.zero_means_missing,
  absent_labels: prefs.vector.absent_labels,
  key_max_len: 60,
  aliases, // keys are folded already; burn.js folds them again, as load_aliases does
}
writeFileSync(join(ROOT, 'src/core/burn-rules.json'), `${JSON.stringify(rules, null, 2)}\n`)
console.log(`src/core/burn-rules.json  GeoStriker ${version}: ${rules.blanks.length} blanks, ${Object.keys(aliases).length} aliases`)

// Golden file: GeoStriker's own snake / match_key / apply_map on test/fixtures/burn-input.json.
const python = join(dir, '.venv/bin/python')
if (!existsSync(python)) {
  console.log('No GeoStriker .venv: golden file not refreshed (run `uv sync` in GeoStriker first)')
  process.exit(0)
}
const py = `
import json, sys, math
sys.path.insert(0, ${JSON.stringify(dir)})
import geopandas as gpd, pandas as pd
from shapely.geometry import Point
from core.common import snake, match_key, load_prefs
from core.translate import apply_map
inp = json.load(open(sys.argv[1]))
prefs = load_prefs()
cols = inp["columns"]
df = pd.DataFrame({k: pd.Series(v, dtype=object if any(isinstance(x, str) for x in v) else None) for k, v in cols.items()})
gdf = gpd.GeoDataFrame(df, geometry=[Point(i, i) for i in range(len(df))], crs="EPSG:4326")
res, info = apply_map(gdf, None, prefs)
def clean(v):
    if v is None: return None
    if isinstance(v, float) and math.isnan(v): return None
    if hasattr(v, "item"): v = v.item()
    if isinstance(v, float) and math.isnan(v): return None
    return v
out = {"names": {s: snake(s) for s in inp["names"]}, "keys": {s: match_key(s) for s in inp["names"]},
       "columns": [c for c in res.columns if c != "geometry"],
       "values": {c: [clean(v) for v in res[c].tolist()] for c in res.columns if c != "geometry"},
       "steps": info["steps"], "renamed": info["renamed"], "absent_rows": info["absent_rows"]}
print(json.dumps(out, ensure_ascii=False))
`
const input = join(ROOT, 'test/fixtures/burn-input.json')
const golden = execFileSync(python, ['-I', '-c', py, input], { encoding: 'utf8', cwd: dir })
mkdirSync(join(ROOT, 'test/fixtures'), { recursive: true })
writeFileSync(join(ROOT, 'test/fixtures/geostriker-golden.json'), `${JSON.stringify(JSON.parse(golden), null, 2)}\n`)
console.log('test/fixtures/geostriker-golden.json  from GeoStriker apply_map')
