// Builds BurnParquet.
//   node scripts/build.mjs        -> dist/ (website + PWA) and dist/burnparquet.html (single file)
//   node scripts/build.mjs --dev  -> dist/ without minifying, rebuilds on change, serves http://localhost:8000
import * as esbuild from 'esbuild'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const DIST = join(ROOT, 'dist')
const dev = process.argv.includes('--dev')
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
    .replace('__ICON__', () => icon)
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
  const result = await esbuild.build({ ...common, plugins: [maplibreWorker, samplesModule(true)], minify: true, write: false, outdir: join(DIST, 'single') })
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
  return html.length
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
  for (const [out, info] of Object.entries(metafile.outputs)) console.log(`${relative(ROOT, join(ROOT, out)).padEnd(40)} ${kb(info.bytes)}`)
  console.log(`${'dist/burnparquet.html'.padEnd(40)} ${kb(single)}`)
  console.log(`version ${version}`)
}
