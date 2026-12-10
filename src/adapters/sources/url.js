// FileSourcePort for a file on the web: a URL typed in the sidebar, or ?url=… in the page address.
// Parquet is read with HTTP range requests (only the footer and the row groups needed), so a large
// file on S3, GCS or any static server opens without downloading it. Other formats are downloaded whole.
// The server must allow cross-origin reads (CORS). Nothing but the URL's own requests leaves the browser.

const MIME = { parquet: 'application/vnd.apache.parquet', csv: 'text/csv', json: 'application/json', geojson: 'application/geo+json' }

/** The file name a URL points to ("data.parquet" for https://host/path/data.parquet?sig=…). */
export function nameFromUrl(url) {
  const u = new URL(url)
  const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '')
  return last || u.hostname
}

/** Only http(s), and a usable URL; returns the normalised URL or throws a readable error. */
export function checkUrl(text) {
  let u
  try { u = new URL(String(text).trim()) } catch { throw new Error('That is not a web address.') }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http and https addresses can be opened.')
  return u.href
}

/**
 * A File-like object over HTTP: size, slice(a, b).arrayBuffer() with Range requests, text(),
 * arrayBuffer() and stream(). When the server ignores ranges, the first read downloads the file once.
 * @param {string} url
 * @param {{ fetch?: typeof fetch }} [opts]
 */
export async function remoteFile(url, { fetch: f = globalThis.fetch.bind(globalThis) } = {}) {
  const name = nameFromUrl(url)
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  let size = null
  let ranges = false
  let res = await f(url, { method: 'HEAD' }).catch(() => null)
  if (res && res.ok) {
    const n = Number(res.headers.get('content-length'))
    if (Number.isFinite(n) && n > 0) size = n
    ranges = res.headers.get('accept-ranges') === 'bytes'
  }
  /** @type {Blob|null} the whole file, once downloaded */
  let whole = null
  const download = async () => {
    if (whole) return whole
    const r = await f(url)
    if (!r.ok) throw new Error(`The server answered ${r.status} ${r.statusText}`.trim())
    whole = await r.blob()
    size = whole.size
    return whole
  }
  if (size === null) {
    // No HEAD (some signed URLs allow only GET): ask for one byte, the answer says the size.
    res = await f(url, { headers: { Range: 'bytes=0-0' } }).catch(err => { throw networkError(err) })
    if (!res.ok) throw new Error(`The server answered ${res.status} ${res.statusText}`.trim())
    const total = res.status === 206 ? Number(res.headers.get('content-range')?.split('/')[1]) : NaN
    if (Number.isFinite(total) && total > 0) { size = total; ranges = true; await res.body?.cancel() } else { whole = await res.blob(); size = whole.size }
  }

  /** Bytes [start, end) of the file. */
  async function bytes(start, end) {
    if (whole || !ranges) return (await download()).slice(start, end).arrayBuffer()
    if (end <= start) return new ArrayBuffer(0)
    const r = await f(url, { headers: { Range: `bytes=${start}-${end - 1}` } }).catch(err => { throw networkError(err) })
    if (r.status === 206) return r.arrayBuffer()
    if (r.ok) { whole = await r.blob(); return whole.slice(start, end).arrayBuffer() } // ranges ignored after all
    throw new Error(`The server answered ${r.status} ${r.statusText}`.trim())
  }

  return {
    name,
    url,
    type: MIME[ext] ?? '',
    lastModified: Date.now(),
    get size() { return size },
    /** Lazy: nothing is fetched until arrayBuffer() or text() is called on the slice. */
    slice(start = 0, end = size) {
      const a = Math.max(0, start < 0 ? size + start : start)
      const b = Math.min(size, end < 0 ? size + end : end)
      return { size: Math.max(0, b - a), arrayBuffer: () => bytes(a, b), text: async () => new TextDecoder().decode(await bytes(a, b)) }
    },
    arrayBuffer: async () => (await download()).arrayBuffer(),
    text: async () => (await download()).text(),
    stream: () => {
      if (whole) return whole.stream()
      const { readable, writable } = new TransformStream()
      f(url).then(r => {
        if (!r.ok || !r.body) throw new Error(`The server answered ${r.status} ${r.statusText}`.trim())
        return r.body.pipeTo(writable)
      }).catch(err => writable.abort(err))
      return readable
    },
  }
}

function networkError(err) {
  return new Error(`Could not reach the file (${err?.message ?? err}). The server may not allow reading it from another site (CORS).`)
}

/** An entry for the app; its siblings (a shapefile's .dbf) are the same URL with another extension. */
export function urlEntry(url, opts = {}) {
  return {
    path: nameFromUrl(url),
    url,
    getFile: () => /** @type {Promise<any>} */ (remoteFile(url, opts)),
    sibling: async ext => {
      const u = new URL(url)
      u.pathname = u.pathname.replace(/\.[^./]+$/, `.${ext}`)
      try { return /** @type {any} */ (await remoteFile(u.href, opts)) } catch { return null }
    },
  }
}

/**
 * @param {object} deps
 * @param {HTMLFormElement} deps.form   holds an input named "url"
 * @param {(message: string) => void} deps.onError
 * @returns {import('../../ports/index.js').FileSource}
 */
export function createUrlSource({ form, onError }) {
  return {
    id: 'url',
    available: () => typeof fetch === 'function' && !!form,
    start(onFiles) {
      const openUrl = text => {
        try {
          const url = checkUrl(text)
          onFiles([urlEntry(url)], new URL(url).hostname, true)
          return true
        } catch (err) { onError(err.message); return false }
      }
      form.addEventListener('submit', e => {
        e.preventDefault()
        const input = /** @type {HTMLInputElement} */ (form.elements.namedItem('url'))
        if (openUrl(input.value)) input.value = ''
      })
      const fromPage = new URLSearchParams(location.search).get('url')
      if (fromPage) openUrl(fromPage)
    },
  }
}
