self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data?.json() || {} } catch { /* Use a generic message. */ }
  event.waitUntil(self.registration.showNotification('Neope · Calendario', {
    body: typeof data.body === 'string' ? data.body : 'Tienes eventos próximos en el calendario.',
    icon: '/brand/neope-favicon.png',
    badge: '/brand/neope-favicon.png',
    tag: typeof data.tag === 'string' ? data.tag : 'neope-calendar',
    data: { url: '/?calendar=1' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil((async () => {
    const url = new URL(event.notification.data?.url || '/?calendar=1', self.location.origin).href
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin)
    if (existing) { await existing.focus(); existing.postMessage({ type: 'OPEN_CALENDAR' }); return }
    await self.clients.openWindow(url)
  })())
})
