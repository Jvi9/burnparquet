// Service worker: keeps the app itself available offline. Basemap tiles are not cached.
// The build fills in the cache version and the list of app files.
const CACHE = 'burnparquet-__VERSION__'
const ASSETS = __ASSETS__

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
    await self.clients.claim()
  })())
})

self.addEventListener('message', event => {
  if (event.data === 'skipWaiting') self.skipWaiting()
})

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  // App files: cache first. Navigations fall back to the cached page when offline.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    const hit = await cache.match(event.request, { ignoreSearch: true })
    if (hit) return hit
    try {
      return await fetch(event.request)
    } catch (e) {
      if (event.request.mode === 'navigate') return (await cache.match('./index.html')) ?? Response.error()
      throw e
    }
  })())
})
