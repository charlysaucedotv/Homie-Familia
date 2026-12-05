// Service worker de Homie Familia: muestra las notificaciones push aunque la app esté cerrada.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { body: event.data?.text() } }
  event.waitUntil(self.registration.showNotification(data.title || 'Homie Familia', {
    body: data.body || '',
    tag: data.tag,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    requireInteraction: !!data.urgent,
    renotify: !!data.urgent,
    vibrate: data.urgent ? [400, 200, 400, 200, 400] : [200],
    data: { url: data.url || '/' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of all) {
      if ('focus' in client) { await client.focus(); if ('navigate' in client) await client.navigate(url).catch(() => {}); return }
    }
    await self.clients.openWindow(url)
  })())
})
