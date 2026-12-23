import { useEffect, useState } from 'react'

export type Route =
  | { view: 'maison' }
  | { view: 'session'; kind: string; id: string }
  | { view: 'tab'; name: string }

/** #/ → Maison · #/s/<kind>/<id> → Session pleine page · #/t/<bloc> → onglet d'un bloc (téléphone). */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  try {
    if (parts[0] === 's' && parts.length >= 3) return { view: 'session', kind: parts[1], id: decodeURIComponent(parts.slice(2).join('/')) }
    if (parts[0] === 't' && parts[1]) return { view: 'tab', name: parts[1] }
  } catch {
    /* adresse mal encodée : retour à la Maison */
  }
  return { view: 'maison' }
}

export function sessionHref(kind: string, id: string): string {
  return `#/s/${kind}/${encodeURIComponent(id)}`
}

export function navigate(to: string): void {
  const hash = to.startsWith('#') ? to : `#${to.startsWith('/') ? to : '/' + to}`
  if (location.hash !== hash) location.hash = hash
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash))
  useEffect(() => {
    const f = () => setRoute(parseRoute(location.hash))
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return route
}
