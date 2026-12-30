// Cache only the offline editor. Never cache responses, Telegram launches or credentials.
const hosted = location.origin === 'https://app.easyjobapps.com'
const cacheName = 'fja-workspace-v7'
const assets = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png',
  'app.js',
  'home.js',
  'flight.svg',
  'install.js',
  'boards.js',
  'board-handlers.json',
  'direct.js',
  'extension.js',
  'merge.js',
  'peer.js',
  'store.js',
  'style.css',
  'sync.js',
  'team.js',
  'work.js',
]
self.addEventListener('install', (e) => {
  if (hosted) return
  const files = assets.map((path) => new Request(new URL(path, self.registration.scope), {
    credentials: 'omit', redirect: 'error', cache: 'no-store',
  }))
  e.waitUntil(caches.open(cacheName).then((c) => c.addAll(files)))
})
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('fja-workspace-') && (hosted || name !== cacheName)) await caches.delete(name)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (e) => {
  // The hosted workspace always goes to the network, including its sign-in screen.
  if (hosted) return
  const url = new URL(e.request.url)
  if (
    e.request.method !== 'GET' ||
    e.request.headers.has('Authorization') ||
    url.origin !== location.origin ||
    url.search || url.hash ||
    !assets.some((path) => new URL(path, self.registration.scope).href === url.href)
  )
    return
  // When online always ask the host for the current editor, even if the
  // worker itself did not change in this release. Keep the offline fallback.
  const network = fetch(e.request, { cache: 'no-store', redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(8000) })
  e.waitUntil(network.then((response) => {
    if (!response.ok || response.redirected) return
    const copy = response.clone()
    return caches.open(cacheName).then((cache) => cache.put(e.request, copy))
  }).catch(() => {}))
  e.respondWith(network.catch(async (error) => {
    const hit = await (await caches.open(cacheName)).match(e.request, { ignoreVary: true })
    if (hit) return hit
    throw error
  }))
})
