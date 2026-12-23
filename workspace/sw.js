// Cache only the offline editor. Never cache responses, Telegram launches or credentials.
const cacheName = 'fja-workspace-v4'
const assets = [
  './',
  'index.html',
  'app.js',
  'boards.js',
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
self.addEventListener('install', (e) => e.waitUntil(caches.open(cacheName).then((c) => c.addAll(assets))))
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('fja-workspace-') && name !== cacheName) await caches.delete(name)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (
    e.request.method !== 'GET' ||
    url.origin !== location.origin ||
    url.search ||
    !assets.some((path) => new URL(path, self.registration.scope).href === url.href)
  )
    return
  e.respondWith(
    (async () => {
      const cache = await caches.open(cacheName)
      // Same-origin module requests may carry Origin. Only the static asset allowlist ignores Vary.
      const hit = await cache.match(e.request, { ignoreVary: true })
      return hit || fetch(e.request)
    })(),
  )
})
