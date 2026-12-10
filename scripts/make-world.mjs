// Builds src/features/map/world-110m.json, the offline "Simple world" basemap: Natural Earth 1:110m land
// and country borders (public domain, https://www.naturalearthdata.com), rounded to 0.01° (~1 km).
//   node scripts/make-world.mjs [folder with ne_110m_land.geojson and ne_110m_admin_0_boundary_lines_land.geojson]
// Without a folder the two files are downloaded from the natural-earth-vector repository.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/'
const dir = process.argv[2]

async function load(name) {
  if (dir) return JSON.parse(readFileSync(join(dir, `${name}.geojson`), 'utf8'))
  const res = await fetch(BASE + name + '.geojson')
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`)
  return res.json()
}

const round = p => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]
function line(cs) {
  const out = []
  for (const c of cs.map(round)) if (!out.length || out.at(-1)[0] !== c[0] || out.at(-1)[1] !== c[1]) out.push(c)
  return out
}

const land = (await load('ne_110m_land')).features.flatMap(f => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates))
  .map(rings => rings.map(line).filter(r => r.length >= 4)).filter(rings => rings.length)
const borders = (await load('ne_110m_admin_0_boundary_lines_land')).features.flatMap(f => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates))
  .map(line).filter(l => l.length >= 2)

const out = join(ROOT, 'src/features/map/world-110m.json')
writeFileSync(out, JSON.stringify({ source: 'Natural Earth 1:110m (public domain)', land, borders }))
console.log(`${out}: ${land.length} land polygons, ${borders.length} border lines, ${(readFileSync(out).length / 1024).toFixed(0)} KB`)
