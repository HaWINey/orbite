/**
 * Cet appareil et Web Push : est-il capable, abonné, refusé ? (iPhone : seulement depuis l'app installée, iOS 16.4+.)
 * Les abonnements passent par le bloc : /api/b/notifications/{key,subscribe,unsubscribe}.
 */

export type EtatAppareil =
  | { kind: 'incompatible'; ios: boolean; installee: boolean }
  | { kind: 'refuse' }
  | { kind: 'inactif' }
  | { kind: 'actif'; id: string }

const API = '/api/b/notifications'

export function estIOS(): boolean {
  const n = navigator as Navigator & { maxTouchPoints?: number }
  return /iPhone|iPad|iPod/.test(n.userAgent) || (/Macintosh/.test(n.userAgent) && (n.maxTouchPoints ?? 0) > 1)
}

export function estInstallee(): boolean {
  const n = navigator as Navigator & { standalone?: boolean }
  return n.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches)
}

/** Le Service Worker d'Orbite (absent en dev : il n'est enregistré que dans la version construite). */
async function enregistrement(attente = 4000): Promise<ServiceWorkerRegistration | null> {
  const ready = navigator.serviceWorker.ready
  const delai = new Promise<null>((r) => setTimeout(() => r(null), attente))
  return Promise.race([ready, delai])
}

const capable = () => 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window

export function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

/** Le même calcul que le serveur : sha256(endpoint), 12 premiers caractères hexadécimaux. */
export async function idAppareil(endpoint: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12)
}

async function cle(): Promise<string> {
  const res = await fetch(`${API}/key`)
  if (!res.ok) throw new Error("Le serveur n'a pas donné sa clé de notifications.")
  return (await res.json()).key
}

const memeCle = (sub: PushSubscription, key: string) => {
  const a = sub.options?.applicationServerKey
  if (!a) return true
  const x = new Uint8Array(a as ArrayBuffer)
  const y = urlBase64ToUint8Array(key)
  return x.length === y.length && x.every((v, i) => v === y[i])
}

export async function etatAppareil(): Promise<EtatAppareil> {
  if (!capable()) return { kind: 'incompatible', ios: estIOS(), installee: estInstallee() }
  if (Notification.permission === 'denied') return { kind: 'refuse' }
  const reg = await enregistrement()
  if (!reg) return { kind: 'inactif' }
  const sub = await reg.pushManager.getSubscription()
  if (!sub || Notification.permission !== 'granted') return { kind: 'inactif' }
  if (!memeCle(sub, await cle())) return { kind: 'inactif' }
  return { kind: 'actif', id: await idAppareil(sub.endpoint) }
}

/** Demande la permission, abonne cet appareil avec la clé du bloc et l'enregistre sur le serveur. */
export async function activer(): Promise<EtatAppareil> {
  if (!capable()) {
    throw new Error(
      estIOS() && !estInstallee()
        ? "Installe d'abord Orbite sur l'écran d'accueil (Partager → « Sur l'écran d'accueil »), puis ouvre-le depuis son icône."
        : 'Ce navigateur ne reçoit pas de notifications.',
    )
  }
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Notifications refusées. Tu peux les permettre dans les réglages de l’appareil.')
  const key = await cle()
  const reg = await enregistrement()
  if (!reg) throw new Error("Le Service Worker d'Orbite n'est pas prêt : recharge la page et réessaie.")
  let sub = await reg.pushManager.getSubscription()
  if (sub && !memeCle(sub, key)) {
    // Abonné avec une autre clé (l'ancien envoi du cœur, retiré depuis) : on le remplace par un abonnement à notre clé.
    await sub.unsubscribe().catch(() => false)
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) as BufferSource })
  const res = await fetch(`${API}/subscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  })
  if (!res.ok) throw new Error("Le serveur n'a pas pu enregistrer cet appareil.")
  const { id } = await res.json()
  return { kind: 'actif', id }
}

/** Désabonne cet appareil (navigateur et serveur). */
export async function desactiver(): Promise<EtatAppareil> {
  if (!capable()) return { kind: 'incompatible', ios: estIOS(), installee: estInstallee() }
  const reg = await enregistrement()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    const endpoint = sub.endpoint
    await sub.unsubscribe().catch(() => false)
    await fetch(`${API}/unsubscribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint }) })
  }
  return { kind: 'inactif' }
}
