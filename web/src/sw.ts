/// <reference lib="webworker" />
/**
 * Service Worker d'Orbite : l'interface est en cache (ouverture instantanée), les notifications push
 * s'affichent et un toucher ouvre la bonne page. /ws, /b/* et /api/* ne sont jamais en cache.
 */
import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NEVER_CACHE, notificationFromPush, targetUrl } from './swlogic.ts'

declare const self: ServiceWorkerGlobalScope

self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: NEVER_CACHE }))

self.addEventListener('push', (event) => {
  const n = notificationFromPush(event.data?.text())
  event.waitUntil(self.registration.showNotification(n.title, n.options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = targetUrl(event.notification.data?.href, self.location.origin)
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin) {
          await w.focus()
          return void (await w.navigate(url).catch(() => null))
        }
      }
      await self.clients.openWindow(url)
    })(),
  )
})
