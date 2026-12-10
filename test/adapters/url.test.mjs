// The URL source reads Parquet with range requests: only the footer on open, then the rows asked for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkUrl, nameFromUrl, remoteFile, urlEntry } from '../../src/adapters/sources/url.js'
import { openParquet } from '../../src/adapters/readers/parquet.js'

const bytes = readFileSync(new URL('../../samples/wells_points_wgs84.parquet', import.meta.url))

/** A fake server over one file; records every request. */
function server(body, { head = true, ranges = true, status = 200 } = {}) {
  const log = []
  const f = async (url, init = {}) => {
    const range = init.headers?.Range
    log.push(`${init.method ?? 'GET'} ${range ?? ''}`.trim())
    if (status !== 200) return new Response(null, { status, statusText: 'Not Found' })
    if (init.method === 'HEAD') {
      if (!head) return new Response(null, { status: 405 })
      return new Response(null, { status: 200, headers: { 'content-length': String(body.length), ...(ranges ? { 'accept-ranges': 'bytes' } : {}) } })
    }
    if (range && ranges) {
      const [a, b] = range.slice(6).split('-').map(Number)
      return new Response(body.subarray(a, b + 1), { status: 206, headers: { 'content-range': `bytes ${a}-${b}/${body.length}` } })
    }
    return new Response(body, { status: 200 })
  }
  return { f, log }
}

test('nameFromUrl and checkUrl', () => {
  assert.equal(nameFromUrl('https://h.example/a/b/wells.parquet?X-Sig=1'), 'wells.parquet')
  assert.equal(nameFromUrl('https://h.example/a%20b.csv'), 'a b.csv')
  assert.throws(() => checkUrl('file:///etc/passwd'), /http/)
  assert.throws(() => checkUrl('not a url'), /web address/)
  assert.equal(checkUrl(' https://h.example/x.parquet '), 'https://h.example/x.parquet')
})

test('Parquet over HTTP: HEAD, then only ranges, never the whole file', async () => {
  const { f, log } = server(bytes)
  const file = await remoteFile('https://h.example/wells.parquet', { fetch: f })
  assert.equal(file.size, bytes.length)
  const src = await openParquet(/** @type {any} */ (file))
  const rows = await src.readRows(0, 5)
  assert.equal(rows.length, 5)
  assert.equal(log[0], 'HEAD')
  assert.ok(log.slice(1).every(l => l.startsWith('GET bytes=')), log.join(' | '))
})

test('no HEAD: a one-byte range gives the size; no ranges: one download, then slices from it', async () => {
  const a = server(bytes, { head: false })
  const f1 = await remoteFile('https://h.example/w.parquet', { fetch: a.f })
  assert.equal(f1.size, bytes.length)
  assert.equal(a.log[1], 'GET bytes=0-0')

  const b = server(bytes, { ranges: false })
  const f2 = await remoteFile('https://h.example/w.parquet', { fetch: b.f })
  const src = await openParquet(/** @type {any} */ (f2))
  await src.readRows(0, 3)
  assert.equal(b.log.filter(l => l.startsWith('GET')).length, 1, b.log.join(' | '))
})

test('a missing file is a readable error; a missing sibling is null', async () => {
  const { f } = server(bytes, { status: 404 })
  await assert.rejects(remoteFile('https://h.example/nope.parquet', { fetch: f }), /404/)
  const entry = urlEntry('https://h.example/roads.shp', { fetch: f })
  assert.equal(await entry.sibling('dbf'), null)
})
