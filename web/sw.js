// BLOODBOY service worker: precache the static app shell and play offline.
// Bump CACHE_VERSION whenever the cached files change in a release.
const CACHE_VERSION = 'bloodboy-v9'
const CACHE_PREFIX = 'bloodboy-'

// Everything the page needs to boot and play the bundled default ROMs.
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './pwa.js',
  './player.js',
  './host.js',
  './render.js',
  './window.js',
  './abi.js',
  './editor.js',
  './trap.js',
  './audio-worklet.js',
  './ui.wgsl',
  './surface.wasm',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './roms/tobu.gb',
  './roms/2048.gb',
  './roms/CREDITS.md',
]

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache =>
      Promise.all(
        PRECACHE.map(url =>
          cache.add(new Request(url, { cache: 'reload' })).catch(err => {
            console.warn('BLOODBOY SW: could not cache', url, err)
          })
        )
      )
    ).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION)
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  )
})

function isNavigation(req, url) {
  return req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')
}

function offlineResponse() {
  return new Response('BLOODBOY is offline and this file is not cached.', {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

function revalidate(request, cacheKey) {
  return fetch(request)
    .then(fresh => {
      if (fresh && fresh.ok && fresh.type === 'basic') {
        caches.open(CACHE_VERSION)
          .then(cache => cache.put(cacheKey, fresh.clone()))
          .catch(() => {})
      }
      return fresh
    })
    .catch(() => null)
}

async function handleFetch(event, url, cacheKey, networkPromise) {
  const cache = await caches.open(CACHE_VERSION)

  // Navigation requests: try the network first so updates are picked up, then
  // fall back to the cached page (or index.html) when offline.
  if (isNavigation(event.request, url)) {
    try {
      const fresh = await fetch(event.request)
      if (fresh && fresh.ok) {
        cache.put(cacheKey, fresh.clone()).catch(() => {})
      }
      return fresh
    } catch (err) {
      const cached = (await cache.match(cacheKey)) || (await cache.match('./index.html')) || (await cache.match('./'))
      return cached || offlineResponse()
    }
  }

  // Other same-origin GETs: serve from cache immediately while the network
  // refresh started in the fetch handler updates the cache in the background.
  const cached = await cache.match(cacheKey)
  if (cached) return cached
  const fresh = networkPromise ? await networkPromise : await revalidate(event.request, cacheKey)
  return fresh || offlineResponse()
}

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  let url
  try {
    url = new URL(req.url)
  } catch (err) {
    return
  }
  if (url.origin !== self.location.origin) return
  if (url.pathname.endsWith('/sw.js')) return
  // Ignore range requests (some browsers use them for large media).
  if (req.headers.has('range')) return
  const cacheKey = new Request(url.origin + url.pathname, { method: 'GET' })
  let networkPromise = null
  if (!isNavigation(req, url)) {
    networkPromise = revalidate(req, cacheKey)
    event.waitUntil(networkPromise.then(() => undefined))
  }
  event.respondWith(handleFetch(event, url, cacheKey, networkPromise))
})

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})
