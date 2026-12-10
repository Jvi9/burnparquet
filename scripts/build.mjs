// Builds BurnParquet.
//   node scripts/build.mjs        -> dist/ (website + PWA) and dist/burnparquet.html (single file)
//   node scripts/build.mjs --dev  -> dist/ without minifying, rebuilds on change, serves http://localhost:8000
//   node scripts/build.mjs --update-budget  -> also accept the current sizes as the new size budget
// Size budget: size-budget.json keeps the size of every shipped file and its biggest inputs. The build
// fails when a file grows more than BUDGET_SLACK past it, and prints which inputs grew.
import * as esbuild from 'esbuild'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const DIST = join(ROOT, 'dist')
const dev = process.argv.includes('--dev')
const updateBudget = process.argv.includes('--update-budget')
const BUDGET_FILE = join(ROOT, 'size-budget.json')
const BUDGET_SLACK = 0.1
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

// MapLibre runs its rendering work in a web worker. Bundling the worker's code as a string
// lets the app start it from a Blob, so no separate worker file is needed (single-file build).
const maplibreWorker = {
  name: 'maplibre-worker',
  setup(build) {
    build.onResolve({ filter: /^virtual:maplibre-worker$/ }, () => ({ path: 'maplibre-worker', namespace: 'virtual' }))
    build.onLoad({ filter: /.*/, namespace: 'virtual' }, () => ({
      contents: readFileSync(join(ROOT, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'), 'utf8'),
      loader: 'text',
    }))
  },
}

// The samples: embedded as base64 in the single file (a page opened from file:// cannot fetch the
// files next to it), left out of the website build, which fetches them from samples/.
const samplesModule = embed => ({
  name: 'samples',
  setup(build) {
    build.onResolve({ filter: /^virtual:samples$/ }, () => ({ path: 'samples', namespace: 'virtual-samples' }))
    build.onLoad({ filter: /.*/, namespace: 'virtual-samples' }, () => {
      const dir = join(ROOT, 'samples')
      if (!embed || !existsSync(dir)) return { contents: 'export default null', loader: 'js' }
      const files = Object.fromEntries(readdirSync(dir).filter(n => n !== 'index.json').sort()
        .map(n => [n, readFileSync(join(dir, n)).toString('base64')]))
      return { contents: `export default ${JSON.stringify(files)}`, loader: 'js' }
    })
  },
})

const common = {
  entryPoints: [join(ROOT, 'src/main.js')],
  bundle: true,
  format: 'esm',
  target: ['chrome110', 'firefox115', 'safari16'],
  plugins: [maplibreWorker, samplesModule(false)],
  define: { __DEV__: String(dev) },
  logLevel: 'warning',
  legalComments: 'none',
}

function listFiles(dir) {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? listFiles(p) : [p]
  })
}

function page({ head, body, icon, version }) {
  return readFileSync(join(ROOT, 'src/index.html'), 'utf8')
    .replace('<!--HEAD-->', () => head)
    .replace('<!--BODY-->', () => body)
    .replaceAll('__ICON__', () => icon)
    .replaceAll('__VERSION__', () => version)
}

function writeSiteShell(version) {
  cpSync(join(ROOT, 'public'), DIST, { recursive: true })
  writeFileSync(join(DIST, 'index.html'), page({
    head: '<link rel="manifest" href="manifest.webmanifest">\n  <link rel="stylesheet" href="app.css">\n  <script type="module" src="app.js"></script>',
    body: '',
    icon: 'icon.svg',
    version,
  }))
  // Sample data for the "Try the sample data" button.
  const samples = join(ROOT, 'samples')
  if (existsSync(samples)) {
    cpSync(samples, join(DIST, 'samples'), { recursive: true })
    const names = readdirSync(samples).filter(n => n !== 'index.json').sort()
    writeFileSync(join(DIST, 'samples/index.json'), JSON.stringify(names))
  }
}

function writeServiceWorker(version) {
  const assets = listFiles(DIST)
    .map(p => relative(DIST, p))
    .filter(p => !p.startsWith('samples/') && p !== 'sw.js' && p !== 'burnparquet.html' && !p.endsWith('.map'))
  const sw = readFileSync(join(ROOT, 'public/sw.js'), 'utf8')
    .replaceAll('__VERSION__', version)
    .replaceAll('__ASSETS__', JSON.stringify(['./', ...assets.map(a => `./${a}`)]))
  writeFileSync(join(DIST, 'sw.js'), sw)
}

async function buildSite({ minify }) {
  const result = await esbuild.build({
    ...common,
    outdir: DIST,
    entryNames: 'app',
    chunkNames: 'chunks/[name]-[hash]',
    splitting: true, // the map (MapLibre) loads only when a file has geometry
    minify,
    sourcemap: !minify,
    metafile: true,
  })
  return result
}

async function buildSingleFile(version) {
  const result = await esbuild.build({ ...common, plugins: [maplibreWorker, samplesModule(true)], minify: true, write: false, outdir: join(DIST, 'single'), metafile: true })
  const js = result.outputFiles.find(f => f.path.endsWith('.js')).text
  const css = result.outputFiles.find(f => f.path.endsWith('.css')).text
  const icon = `data:image/svg+xml,${encodeURIComponent(readFileSync(join(ROOT, 'public/icon.svg'), 'utf8'))}`
  const html = page({
    head: `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`,
    body: `<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>`,
    icon,
    version,
  })
  writeFileSync(join(DIST, 'burnparquet.html'), html)
  const jsOut = Object.entries(result.metafile.outputs).find(([o]) => o.endsWith('.js'))[1]
  return { bytes: Buffer.byteLength(html), inputs: jsOut.inputs }
}

// ---- size budget --------------------------------------------------------------------

/** Output name without its content hash, so a budget entry survives rebuilds. */
const stableName = out => relative(ROOT, join(ROOT, out)).replace(/-[A-Z0-9]{8}(\.\w+)$/, '$1')

function sizes(metafile, single) {
  const files = {}
  for (const [out, info] of Object.entries(metafile.outputs)) {
    if (out.endsWith('.map')) continue
    files[stableName(out)] = { bytes: info.bytes, inputs: topInputs(info.inputs) }
  }
  files['dist/burnparquet.html'] = { bytes: single.bytes, inputs: topInputs(single.inputs) }
  return files
}

function topInputs(inputs, n = 12) {
  return Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.bytesInOutput]).filter(([, b]) => b > 0).sort((a, b) => b[1] - a[1]).slice(0, n))
}

function checkBudget(files) {
  if (updateBudget || !existsSync(BUDGET_FILE)) {
    writeFileSync(BUDGET_FILE, `${JSON.stringify({ slack: BUDGET_SLACK, files }, null, 2)}\n`)
    console.log(`size budget written to ${relative(ROOT, BUDGET_FILE)}`)
    return
  }
  const budget = JSON.parse(readFileSync(BUDGET_FILE, 'utf8'))
  const over = []
  for (const [name, now] of Object.entries(files)) {
    const was = budget.files[name]
    if (!was) { console.log(`size budget: ${name} is new (${kb(now.bytes)}); run "npm run build -- --update-budget" to add it`); continue }
    if (now.bytes <= was.bytes * (1 + (budget.slack ?? BUDGET_SLACK))) continue
    const grew = Object.entries(now.inputs).map(([input, b]) => [input, b - (was.inputs[input] ?? 0)]).filter(([, d]) => d > 1024).sort((a, b) => b[1] - a[1])
    over.push(`  ${name}: ${kb(was.bytes)} → ${kb(now.bytes)} (+${(100 * (now.bytes / was.bytes - 1)).toFixed(0)} %)${grew.map(([i, d]) => `\n      +${kb(d).padStart(7)}  ${i}`).join('')}`)
  }
  if (over.length) {
    console.error(`Size budget exceeded (more than ${(100 * (budget.slack ?? BUDGET_SLACK)).toFixed(0)} % over size-budget.json):\n${over.join('\n')}`)
    console.error('If the growth is wanted, accept it with: npm run build -- --update-budget')
    process.exit(1)
  }
}

const kb = n => `${(n / 1024).toFixed(0)} KB`

if (dev) {
  rmSync(DIST, { recursive: true, force: true })
  mkdirSync(DIST, { recursive: true })
  writeSiteShell(`${pkg.version}-dev`)
  const ctx = await esbuild.context({
    ...common, outdir: DIST, entryNames: 'app', chunkNames: 'chunks/[name]-[hash]', splitting: true, sourcemap: true,
  })
  await ctx.watch()
  const { port } = await ctx.serve({ servedir: DIST, port: 8000 })
  console.log(`BurnParquet dev server: http://localhost:${port}  (rebuilds on save; no service worker in dev)`)
} else {
  rmSync(DIST, { recursive: true, force: true })
  mkdirSync(DIST, { recursive: true })
  const { metafile } = await buildSite({ minify: true })
  const hash = createHash('sha256')
  // The version (and so the service worker cache) changes whenever any shipped file changes.
  const inputs = [...Object.keys(metafile.outputs).map(o => join(ROOT, o)), join(ROOT, 'src/index.html'), ...listFiles(join(ROOT, 'public'))]
  for (const file of inputs.sort()) hash.update(readFileSync(file))
  const version = `${pkg.version}+${hash.digest('hex').slice(0, 8)}`
  writeSiteShell(version)
  writeServiceWorker(version)
  const single = await buildSingleFile(version)
  for (const [out, info] of Object.entries(metafile.outputs)) if (!out.endsWith('.map')) console.log(`${relative(ROOT, join(ROOT, out)).padEnd(40)} ${kb(info.bytes)}`)
  console.log(`${'dist/burnparquet.html'.padEnd(40)} ${kb(single.bytes)}`)
  console.log(`version ${version}`)
  checkBudget(sizes(metafile, single))
}
