import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import webpush from 'web-push'
import type { Notice } from '../../../server/src/types.ts'

/** L'abonnement tel que le navigateur le donne (PushSubscription.toJSON()). */
export type Abonnement = { endpoint: string; keys: { p256dh: string; auth: string }; expirationTime?: number | null }
export type Sender = (sub: Abonnement, payload: string, options: webpush.RequestOptions) => Promise<unknown>

/** Un appareil abonné, tel que gardé sur disque (l'adresse d'envoi et les clés ne quittent jamais le serveur). */
type Stored = Abonnement & { id: string; label: string; user?: string; since: number; lastOk?: number; lastError?: string }
/** Ce que la page voit d'un appareil. */
export type Appareil = { id: string; label: string; since: number; lastOk?: number; lastError?: string }
export type Envoi = { title: string; body: string; at: number; sent: number; removed: number; failed: number; skipped?: boolean }
export type Resultat = { sent: number; removed: number; failed: number; skipped?: boolean }

/** Les services push des navigateurs : on n'envoie jamais ailleurs (pas de requête vers une adresse arbitraire). */
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/]

const JOURNAL = 30
const SANS_TAG_MS = 5_000

export const idAppareil = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex').slice(0, 12)

/** Un nom lisible tiré du User-Agent (« iPhone », « Mac »…). */
export function nomAppareil(ua: string | undefined): string {
  if (!ua) return 'Appareil'
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Linux/.test(ua)) return 'Linux'
  return 'Appareil'
}

function writeJson(file: string, data: unknown) {
  writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 })
  renameSync(file + '.tmp', file)
}

/**
 * Web Push du bloc : clés VAPID créées au premier démarrage (dataDir/vapid.json), abonnements
 * (dataDir/abonnements.json), dédoublonnage par tag, nettoyage des abonnements expirés et journal.
 */
export class Envoyeur {
  private vapid: { publicKey: string; privateKey: string }
  private subs: Stored[]
  private recent = new Map<string, { sig: string; at: number }>()
  private log: Envoi[] = []
  private now: () => number
  private dedupeMs: number

  constructor(
    private dir: string,
    private subject: string,
    private sender: Sender = (s, p, o) => webpush.sendNotification(s, p, o),
    opts: { now?: () => number; dedupeMs?: number } = {},
  ) {
    this.now = opts.now ?? Date.now
    this.dedupeMs = opts.dedupeMs ?? 10 * 60_000
    mkdirSync(dir, { recursive: true })
    const vf = join(dir, 'vapid.json')
    if (existsSync(vf)) this.vapid = JSON.parse(readFileSync(vf, 'utf8'))
    else {
      this.vapid = webpush.generateVAPIDKeys()
      writeJson(vf, this.vapid)
    }
    const sf = join(dir, 'abonnements.json')
    this.subs = existsSync(sf) ? JSON.parse(readFileSync(sf, 'utf8')) : []
  }

  publicKey(): string {
    return this.vapid.publicKey
  }

  appareils(): Appareil[] {
    return this.subs.map(({ id, label, since, lastOk, lastError }) => ({
      id,
      label,
      since,
      ...(lastOk !== undefined ? { lastOk } : {}),
      ...(lastError !== undefined ? { lastError } : {}),
    }))
  }

  journal(): Envoi[] {
    return [...this.log]
  }

  has(id: string): boolean {
    return this.subs.some((s) => s.id === id)
  }

  subscribe(sub: Abonnement, info: { label?: string; user?: string } = {}): Appareil {
    let url: URL
    try {
      url = new URL(sub?.endpoint)
    } catch {
      throw new Error('Abonnement push invalide.')
    }
    const { p256dh, auth } = sub.keys ?? ({} as Abonnement['keys'])
    if (url.protocol !== 'https:' || typeof p256dh !== 'string' || typeof auth !== 'string' || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
      throw new Error('Abonnement push invalide.')
    }
    if (!PUSH_HOSTS.some((h) => h.test(url.hostname))) throw new Error(`Service push inconnu (${url.hostname}).`)
    const id = idAppareil(sub.endpoint)
    const old = this.subs.find((s) => s.id === id)
    const entry: Stored = {
      endpoint: sub.endpoint,
      keys: { p256dh, auth },
      ...(typeof sub.expirationTime === 'number' ? { expirationTime: sub.expirationTime } : {}),
      id,
      label: String(info.label ?? old?.label ?? 'Appareil').slice(0, 40),
      ...(info.user ? { user: info.user } : {}),
      since: old?.since ?? this.now(),
    }
    this.subs = [...this.subs.filter((s) => s.id !== id), entry]
    this.save()
    return { id, label: entry.label, since: entry.since }
  }

  /** Oublie un appareil par son id ou son adresse d'envoi. */
  forget(idOrEndpoint: string): boolean {
    const before = this.subs.length
    this.subs = this.subs.filter((s) => s.id !== idOrEndpoint && s.endpoint !== idOrEndpoint)
    if (this.subs.length === before) return false
    this.save()
    return true
  }

  async send(n: Notice, opts: { force?: boolean; only?: string } = {}): Promise<Resultat> {
    const now = this.now()
    const notice: Notice = {
      title: String(n.title ?? 'Orbite').slice(0, 120),
      body: String(n.body ?? '').slice(0, 400),
      ...(n.href ? { href: String(n.href) } : {}),
      ...(n.tag ? { tag: String(n.tag) } : {}),
    }
    const payload = JSON.stringify(notice)

    if (!opts.force) {
      for (const [k, v] of this.recent) if (now - v.at > Math.max(this.dedupeMs, SANS_TAG_MS)) this.recent.delete(k)
      const key = notice.tag ? `tag:${notice.tag}` : `txt:${notice.title}\n${notice.body}`
      const window = notice.tag ? this.dedupeMs : SANS_TAG_MS
      const seen = this.recent.get(key)
      if (seen && seen.sig === payload && now - seen.at < window) {
        const r = { sent: 0, removed: 0, failed: 0, skipped: true }
        this.remember(notice, now, r)
        return r
      }
      this.recent.set(key, { sig: payload, at: now })
    }

    // Abonnements dont la date d'expiration est passée : retirés sans envoi.
    const expired = this.subs.filter((s) => typeof s.expirationTime === 'number' && s.expirationTime <= now)
    const targets = this.subs.filter((s) => !expired.includes(s) && (!opts.only || s.id === opts.only))
    const options: webpush.RequestOptions = {
      TTL: 4 * 3600,
      urgency: 'high',
      ...(notice.tag ? { topic: topicOf(notice.tag) } : {}),
      vapidDetails: { subject: this.subject, ...this.vapid },
    }
    const gone = new Set(expired.map((s) => s.id))
    let sent = 0
    let failed = 0
    await Promise.all(
      targets.map(async (s) => {
        try {
          await this.sender({ endpoint: s.endpoint, keys: s.keys }, payload, options)
          s.lastOk = this.now()
          delete s.lastError
          sent++
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode
          if (code === 404 || code === 410) gone.add(s.id)
          else {
            failed++
            s.lastError = `${code ?? 'réseau'} : ${err instanceof Error ? err.message : String(err)}`.slice(0, 160)
          }
        }
      }),
    )
    if (gone.size) this.subs = this.subs.filter((s) => !gone.has(s.id))
    if (targets.length || gone.size) this.save()
    const r = { sent, removed: gone.size, failed }
    this.remember(notice, now, r)
    return r
  }

  private remember(n: Notice, at: number, r: Resultat) {
    this.log = [{ title: n.title, body: n.body, at, ...r }, ...this.log].slice(0, JOURNAL)
  }

  private save() {
    writeJson(join(this.dir, 'abonnements.json'), this.subs)
  }
}

/** En-tête Topic de Web Push (≤ 32 caractères URL-safe) : le service remplace une notification en attente du même sujet. */
function topicOf(tag: string): string {
  return createHash('sha256').update(tag).digest('base64url').slice(0, 32)
}
