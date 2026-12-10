// Enforces the layer rules in blueprint.md §2/§9: each layer may only import from the layers listed here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative, resolve, sep } from 'node:path'

const SRC = resolve(import.meta.dirname, '../src')
const ALLOWED = {
  core: ['core', 'ports'], // ports are core's own contracts (JSDoc types only)
  ports: ['core', 'ports'],
  adapters: ['core', 'ports', 'adapters'],
  ui: ['core', 'ui'],
  features: ['core', 'ports', 'ui', 'features'],
  shell: ['core', 'ports', 'ui', 'shell'],
  'main.js': ['*'],
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p)
    else if (p.endsWith('.js')) yield p
  }
}

const layerOf = file => relative(SRC, file).split(sep)[0]
const imports = code => [...code.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g)].map(m => m[1] ?? m[2] ?? m[3])

test('layers only import what the blueprint allows', () => {
  const bad = []
  for (const file of walk(SRC)) {
    const layer = layerOf(file)
    const allowed = ALLOWED[layer]
    if (!allowed) { bad.push(`${relative(SRC, file)}: unknown layer`); continue }
    for (const spec of imports(readFileSync(file, 'utf8'))) {
      if (!spec.startsWith('.')) {
        if (layer === 'core' && !spec.startsWith('virtual:')) bad.push(`${relative(SRC, file)} imports package ${spec} (core must stay pure)`)
        continue
      }
      const target = layerOf(resolve(dirname(file), spec))
      if (!allowed.includes('*') && !allowed.includes(target)) bad.push(`${relative(SRC, file)} → ${spec} (${layer} may not import ${target})`)
    }
  }
  assert.deepEqual(bad, [])
})

test('features never import each other', () => {
  const bad = []
  for (const file of walk(join(SRC, 'features'))) {
    const own = relative(join(SRC, 'features'), file).split(sep)[0]
    for (const spec of imports(readFileSync(file, 'utf8'))) {
      if (!spec.startsWith('.')) continue
      const target = resolve(dirname(file), spec)
      const rel = relative(join(SRC, 'features'), target)
      if (!rel.startsWith('..') && rel.split(sep)[0] !== own) bad.push(`${relative(SRC, file)} → ${spec}`)
    }
  }
  assert.deepEqual(bad, [])
})
