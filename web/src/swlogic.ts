/** Logique pure du Service Worker (testée à part). */

/** Ces chemins ne passent jamais par le cache : le hub, les WebSockets des blocs, l'API. */
export const NEVER_CACHE = [/^\/ws(\/|$)/, /^\/b\//, /^\/api\//]

export const neverCache = (pathname: string) => NEVER_CACHE.some((r) => r.test(pathname))

export type ShownNotification = { title: string; options: NotificationOptions & { data: { href: string } } }

/** Le contenu d'un push {title, body, href, tag} → la notification affichée. Résiste à un contenu illisible. */
export function notificationFromPush(text: string | undefined | null): ShownNotification {
  let n: { title?: unknown; body?: unknown; href?: unknown; tag?: unknown } = {}
  try {
    n = text ? JSON.parse(text) : {}
  } catch {
    n = { body: text ?? '' }
  }
  return {
    title: typeof n.title === 'string' && n.title ? n.title : 'Orbite',
    options: {
      body: typeof n.body === 'string' ? n.body : '',
      tag: typeof n.tag === 'string' ? n.tag : undefined,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { href: typeof n.href === 'string' ? n.href : '#/' },
    },
  }
}

/** L'adresse à ouvrir au toucher : toujours dans Orbite (jamais un autre site). */
export function targetUrl(href: unknown, origin: string): string {
  if (typeof href !== 'string' || href === '') return `${origin}/`
  if (href.startsWith('#')) return `${origin}/${href}`
  try {
    const u = new URL(href, origin)
    return u.origin === origin ? u.href : `${origin}/`
  } catch {
    return `${origin}/`
  }
}
