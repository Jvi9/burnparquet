// Data colours, from the dmsk-knife palettes (styles/palettes.json, v0.6.2).
// Themes colour the frame; these palettes colour the data, so a theme change never changes
// what a colour means. Rules (dmsk-knife styles/rules.md):
//   categories → qualitative · ordered values → sequential · change around a midpoint → diverging
//   more series than colours → extend by maximum contrast; more than 5 lines → vary the dash too.

export const PALETTES = {
  matte_1: { kind: 'qualitative', use: 'graphs (default)', colors: ['#177e89', '#084c61', '#db3a34', '#ffc857', '#323031'] },
  matte_2: { kind: 'qualitative', use: 'map categories (default)', colors: ['#e4572e', '#29335c', '#f3a712', '#a8c686', '#669bbc'] },
  // The hues of matte_1 and matte_2 in one order chosen so that the first 3, 4, … 8 colours are as far apart
  // as possible (matte_1 starts with two teals, which made the first two items of a file look alike).
  matte_series: { kind: 'qualitative', use: 'chart lines and items (default)', colors: ['#177e89', '#db3a34', '#a8c686', '#323031', '#f3a712', '#669bbc', '#ffc857', '#084c61', '#29335c', '#e4572e'] },
  greens_sage: { kind: 'sequential', use: 'vegetation, land', colors: ['#cad2c5', '#84a98c', '#52796f', '#354f52', '#2f3e46'] },
  browns: { kind: 'sequential', use: 'terrain, elevation', colors: ['#ddd78d', '#dcbf85', '#8b635c', '#60594d', '#93a29b'] },
  water_blues_10: { kind: 'sequential', use: 'water', colors: ['#e3f2fd', '#bbdefb', '#90caf9', '#64b5f6', '#42a5f5', '#2196f3', '#1e88e5', '#1976d2', '#1565c0', '#0d47a1'] },
  water_teal_5: { kind: 'sequential', use: 'water depth', colors: ['#ccdbdc', '#9ad1d4', '#80ced7', '#007ea7', '#003249'] },
  water_red_blue: { kind: 'diverging', use: 'anomalies, change', colors: ['#800016', '#a0001c', '#c00021', '#ff002b', '#ffffff', '#407ba7', '#004e89', '#002962', '#00043a'] },
  water_cyan_10: { kind: 'sequential', use: 'water graphs', colors: ['#3fc1c0', '#20bac5', '#00b2ca', '#04a6c2', '#0899ba', '#0f80aa', '#16679a', '#1a5b92', '#1c558e', '#1d4e89'] },
  greens_mint_9: { kind: 'sequential', use: 'heatmaps, densities (default sequential)', colors: ['#d8f3dc', '#b7e4c7', '#95d5b2', '#74c69d', '#52b788', '#40916c', '#2d6a4f', '#1b4332', '#081c15'] },
  greens_teal_10: { kind: 'sequential', use: 'vegetation graphs', colors: ['#99e2b4', '#88d4ab', '#78c6a3', '#67b99a', '#56ab91', '#469d89', '#358f80', '#248277', '#14746f', '#036666'] },
  // Multi-hue ramps built from the matte seeds above: every step changes hue, not only lightness,
  // so neighbouring values stay apart on a map. Low → high.
  matte_spectral: { kind: 'sequential', use: 'colour by a value (default ramp)', colors: ['#29335c', '#084c61', '#177e89', '#52b788', '#a8c686', '#ffc857', '#f3a712', '#e4572e', '#db3a34'] },
  water_spectral: { kind: 'sequential', use: 'water values, dry → wet', colors: ['#db3a34', '#f3a712', '#ffc857', '#a8c686', '#3fc1c0', '#0899ba', '#1976d2', '#1d4e89', '#29335c'] },
  blue_purple: { kind: 'sequential', use: 'soft backgrounds', colors: ['#b0d3ee', '#a1c7ea', '#91b2ea', '#a5b0e3', '#beafdd'] },
}

/** Which palette to use for what. Change here, not in the features. */
export const ROLES = {
  series: 'matte_series', // chart lines, items (one colour per item in charts, map and overview)
  categories: 'matte_2', // map categories, KML overlays
  sequential: 'matte_spectral', // colour by a value
  water: 'water_spectral', // colour by a value whose column looks water-related
  diverging: 'water_red_blue', // change around zero
}

/** Readings flagged as far from their neighbours (core/quality.js): one colour everywhere. */
export const FLAG = '#d9480f'

/** Line dash patterns, used together with colour once there are more than 5 series. */
export const DASHES = [[], [6, 4], [2, 3], [8, 3, 2, 3], [12, 4, 2, 4]]

// ---- colour maths (HSL) -------------------------------------------------------

const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
const rgb2hex = rgb => `#${rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`

/** @param {number[]} rgb */
function rgb2hsl([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

/** @param {number[]} hsl */
function hsl2rgb([h, s, l]) {
  const k = n => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0), f(8), f(4)]
}

/** Keeps a colour matte, like dmsk-knife: saturation ≤ 0.45, lightness 0.28–0.72. */
/** @param {number[]} hsl */
function matte([h, s, l]) {
  return [((h % 360) + 360) % 360, Math.min(s, 0.45), Math.min(0.72, Math.max(0.28, l))]
}

function distance(a, b) {
  const [x, y] = [hex2rgb(a), hex2rgb(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

function interpolate(colors, n) {
  if (n <= 1) return [colors[Math.floor(colors.length / 2)]]
  const out = []
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (colors.length - 1)
    const j = Math.min(Math.floor(t), colors.length - 2)
    const f = t - j
    const [a, b] = [hex2rgb(colors[j]), hex2rgb(colors[j + 1])]
    out.push(rgb2hex(a.map((v, k) => v + (b[k] - v) * f)))
  }
  return out
}

/**
 * n colours from a palette. Sequential and diverging palettes are interpolated; qualitative
 * palettes give the seeds first, then matte variants of the seeds (complementary, similar hues,
 * lighter and darker), picked one by one for the largest contrast with the colours already used.
 */
export function getPalette(name, n) {
  const p = PALETTES[name]
  if (!p) throw new Error(`Unknown palette ${name}`)
  if (p.kind !== 'qualitative') return interpolate(p.colors, n)
  if (n <= p.colors.length) return p.colors.slice(0, n)
  const candidates = []
  for (const seed of p.colors) {
    const [h, s, l] = rgb2hsl(hex2rgb(seed))
    for (const dh of [180, 30, -30, 60, -60, 120, -120]) candidates.push(rgb2hex(hsl2rgb(matte([h + dh, s, l]))))
    for (const dl of [0.18, -0.18]) candidates.push(rgb2hex(hsl2rgb(matte([h, s, l + dl]))))
  }
  const out = [...p.colors]
  const pool = [...new Set(candidates)].filter(c => !out.includes(c))
  while (out.length < n && pool.length) {
    let best = 0, bestScore = -1
    pool.forEach((c, i) => {
      const score = Math.min(...out.map(o => distance(c, o)))
      if (score > bestScore) { bestScore = score; best = i }
    })
    out.push(pool.splice(best, 1)[0])
  }
  while (out.length < n) out.push(out[out.length % p.colors.length]) // only for very large n
  return out
}

/**
 * Colours for a value ramp. The ramp always spans every hue of the palette; more distinct values
 * get more colour stops (3 to 9), so a column with few values gets a few far-apart colours.
 */
export function rampColors(columnName, distinct) {
  const n = Math.max(3, Math.min(9, distinct || 9))
  return getPalette(sequentialFor(columnName), n)
}

/** Sequential palette for colouring by a value: water-like columns run warm (dry) to blue (wet). */
export function sequentialFor(columnName) {
  return /water|level|flow|depth|rain|precip|caudal|nivel|agua|lluvia/i.test(columnName ?? '') ? ROLES.water : ROLES.sequential
}
