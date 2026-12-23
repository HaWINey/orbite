import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import type { Sources } from './sources.ts'
import type { Lancement, Tele } from './types.ts'

/** L'application Plex sur un Roku. */
const PLEX = '13535'
const TOUCHES = { pause: 'Play', reculer: 'Rev', avancer: 'Fwd', retour: 'Back', moins: 'VolumeDown', plus: 'VolumeUp' } as const
export type Touche = keyof typeof TOUCHES
export const estTouche = (t: unknown): t is Touche => typeof t === 'string' && Object.hasOwn(TOUCHES, t)
export type TeleConnue = Tele & { ip: string }

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms))
const lire = (xml: string, balise: string) => xml.match(new RegExp(`<${balise}>([^<]*)</${balise}>`))?.[1]?.trim() ?? ''
const FERME = 'Sur la télé : Paramètres, Système, Paramètres système avancés, Contrôle par applis mobiles, puis « Activé ».'

/** Les adresses de la maison (jamais Docker ni Tailscale). */
export function reseaux(): string[] {
  return Object.entries(networkInterfaces())
    .filter(([n]) => !/^(lo|br-|docker|veth|tailscale|tun|wg)/.test(n))
    .flatMap(([, l]) => l ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))
    .map((a) => a.address)
}

/** Demande au réseau « qui est un Roku ? » et écoute 2,5 secondes. */
function annonce(): Promise<string[]> {
  return new Promise((fini) => {
    const s = createSocket('udp4')
    const ips = new Set<string>()
    const clore = () => { try { s.close() } catch { /* déjà fermé */ } fini([...ips]) }
    s.on('error', clore)
    s.on('message', (m, de) => { if (/roku/i.test(m.toString())) ips.add(de.address) })
    s.send('M-SEARCH * HTTP/1.1\r\nHost: 239.255.255.250:1900\r\nMan: "ssdp:discover"\r\nMX: 2\r\nST: roku:ecp\r\n\r\n', 1900, '239.255.255.250')
    setTimeout(clore, 2500)
  })
}

export type TeleDeps = { fetch: typeof fetch; sources: Sources; annonce?: () => Promise<string[]>; reseaux?: () => string[]; pas?: number }

export function makeTele({ fetch, sources, ...d }: TeleDeps) {
  const pas = d.pas ?? 1000
  const maison = d.reseaux ?? reseaux
  const ecp = (ip: string, chemin: string, method = 'GET', delai = 4000) => fetch(`http://${ip}:8060${chemin}`, { method, signal: AbortSignal.timeout(delai) })

  async function regarder(ip: string, delai = 1500): Promise<TeleConnue | null> {
    try {
      const res = await ecp(ip, '/query/device-info', 'GET', delai)
      const xml = await res.text()
      const id = lire(xml, 'serial-number') || lire(xml, 'udn')
      if (!res.ok || !id) return null
      return { id, ip, nom: lire(xml, 'user-device-name') || lire(xml, 'friendly-device-name') || 'Roku', modele: lire(xml, 'model-name'), repond: true, allumee: lire(xml, 'power-mode') === 'PowerOn' }
    } catch {
      return null
    }
  }

  async function chercher(connues: TeleConnue[]): Promise<TeleConnue[]> {
    const ips = new Set([...connues.map((t) => t.ip), ...(await (d.annonce ?? annonce)())])
    for (const a of maison()) {
      const base = a.split('.').slice(0, 3).join('.')
      for (let i = 1; i < 255; i++) if (`${base}.${i}` !== a) ips.add(`${base}.${i}`)
    }
    const vues: TeleConnue[] = []
    const file = [...ips]
    await Promise.all(Array.from({ length: 50 }, async () => {
      for (let ip = file.shift(); ip; ip = file.shift()) {
        const t = await regarder(ip)
        if (t && !vues.some((v) => v.id === t.id)) vues.push(t)
      }
    }))
    return [...vues, ...connues.filter((c) => !vues.some((v) => v.id === c.id)).map((c) => ({ ...c, repond: false, allumee: false }))].sort((a, b) => a.nom.localeCompare(b.nom))
  }

  async function appuyer(t: TeleConnue, touche: Touche) {
    const res = await ecp(t.ip, `/keypress/${TOUCHES[touche]}`, 'POST').catch(() => null)
    if (!res) throw new Error(`${t.nom} ne répond pas.`)
    if (!res.ok) throw new Error(`${t.nom} refuse la télécommande. ${FERME}`)
  }

  /** Allume la télé, ouvre Plex, lui donne le film, puis vérifie dans Plex qu'il joue vraiment. */
  async function ouvrir(t: TeleConnue, plexId: string, suite: boolean): Promise<Lancement> {
    const ici = await regarder(t.ip, 4000)
    if (!ici || ici.id !== t.id) throw new Error(`${t.nom} ne répond pas. Allume la télé, puis réessaie. ${FERME}`)
    if (!ici.allumee) {
      await ecp(t.ip, '/keypress/PowerOn', 'POST').catch(() => null)
      await attendre(2 * pas)
    }
    const ouvre = await ecp(t.ip, `/launch/${PLEX}`, 'POST', 10_000).catch(() => null)
    if (!ouvre) throw new Error(`${t.nom} ne répond plus.`)
    if (ouvre.status === 404) throw new Error(`Plex n’est pas installé sur ${t.nom}.`)
    if (!ouvre.ok) throw new Error(`${t.nom} refuse d’ouvrir Plex. ${FERME}`)

    const manuel = { joue: false, message: `Plex est ouvert sur ${t.nom}, mais il n’a pas accepté le titre. Choisis-le avec la télécommande.` }
    let lecteur: string | undefined
    let bloque = false
    for (let i = 0; i < 25 && !lecteur && !bloque; i++) {
      await attendre(pas)
      lecteur = await fetch(`http://${t.ip}:8324/resources`, { headers: { 'x-plex-client-identifier': 'orbite-cinema' }, signal: AbortSignal.timeout(2500) })
        .then((r) => r.text())
        .then((x) => ((bloque = /remote control is disabled/i.test(x)), x))
        .then((x) => x.match(/<Player\b[^>]*\bmachineIdentifier="([^"]+)"/)?.[1])
        .catch(() => undefined)
    }
    if (bloque) return { joue: false, message: `Plex est ouvert sur ${t.nom}, mais son contrôle à distance est désactivé. Dans Plex sur la télé, va dans les Paramètres, active le contrôle à distance, puis réessaie.` }
    if (!lecteur) return manuel

    const cle = `/library/metadata/${plexId}`
    const [{ machineIdentifier: serveur }, passe, item] = await Promise.all([
      sources.plex('/identity'),
      sources.plex('/security/token?type=delegation&scope=all'),
      sources.plex(cle).then((c) => c.Metadata?.[0]),
    ])
    const liste = await sources.plex(
      `/playQueues?${new URLSearchParams({ type: 'video', uri: `server://${serveur}/com.plexapp.plugins.library${cle}`, shuffle: '0', repeat: '0', own: '1', continuous: suite ? '1' : '0' })}`,
      { method: 'POST' },
    )
    const adresse = maison().find((a) => a.split('.').slice(0, 3).join('.') === t.ip.split('.').slice(0, 3).join('.')) ?? maison()[0]
    // La télé reçoit un laissez-passer temporaire de Plex, jamais le jeton permanent.
    if (!passe.token || !liste.playQueueID || !adresse) return manuel
    const params = new URLSearchParams({
      providerIdentifier: 'com.plexapp.plugins.library', machineIdentifier: serveur, protocol: 'http', address: adresse, port: '32400',
      offset: String(item?.viewOffset ?? 0), key: cle, token: passe.token, type: 'video', commandID: '1', containerKey: `/playQueues/${liste.playQueueID}?window=100&own=1`,
    })
    const joue = await fetch(`http://${t.ip}:8324/player/playback/playMedia?${params}`, {
      headers: { 'x-plex-client-identifier': 'orbite-cinema', 'x-plex-device-name': 'Orbite', 'x-plex-target-client-identifier': lecteur },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null)
    if (!joue?.ok) return manuel
    for (let i = 0; i < 15; i++) {
      await attendre(pas)
      const s = await sources.plex('/status/sessions').catch(() => ({}))
      if ((s.Metadata ?? []).some((m: any) => String(m.ratingKey) === plexId && m.Player?.machineIdentifier === lecteur)) return { joue: true, message: `C’est parti sur ${t.nom}.` }
    }
    return { joue: false, message: `${t.nom} a reçu le titre, mais je ne le vois pas encore jouer. Regarde la télé.` }
  }

  return { chercher, regarder, appuyer, ouvrir }
}
