const cacheId = 'qauth-' + VERSION
self.addEventListener('push', (event) => {
  let approval = false
  try {
    approval = event.data.json().kind === 'approval'
  } catch {}
  event.waitUntil(
    self.registration.showNotification(approval ? 'Sign-in request' : 'QAUTH alerts', {
      body: approval ? 'Open QAUTH to review this request.' : 'Test notification received.',
      icon: '/icon-192.png',
      tag: approval ? 'qauth-approval' : 'qauth-test',
      data: { approval },
    })
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const approval = event.notification.data?.approval === true
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const existing = list.find((c) => new URL(c.url).pathname === '/')
      if (existing) {
        await existing.focus()
        if (approval) existing.postMessage({ kind: 'approval' })
        return
      }
      await self.clients.openWindow(approval ? '/#approvals' : '/')
    })()
  )
})
self.addEventListener('install', (e) => e.waitUntil(caches.open(cacheId).then((c) => c.addAll(ASSETS))))
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((list) =>
        Promise.all(
          list.filter((k) => k.startsWith('qauth-') && k !== cacheId).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  )
)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (
    e.request.method === 'GET' &&
    url.origin === self.location.origin &&
    ASSETS.includes(url.pathname) &&
    !url.search
  ) {
    e.respondWith(
      caches.open(cacheId).then(async (c) => (await c.match(e.request)) || fetch(e.request))
    )
  }
})
