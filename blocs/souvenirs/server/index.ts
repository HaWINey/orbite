import { existsSync, mkdirSync } from 'node:fs'
import { readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Annee, Jour, Photo } from '../types.ts'
import { ImmichError, makeImmich, type Fetch, type ImmichAsset } from './immich.ts'
import { makeLeger } from './leger.ts'

/**
 * Bloc Souvenirs : les photos Immich prises le même jour, les années passées.
 *
 * - sujet 'souvenirs:jour' (Jour) : instantané à l'abonnement, relu au plus une fois l'heure (et au changement de jour)
 * - action 'souvenirs' / 'rafraichir' : relit Immich tout de suite
 * - GET /api/b/souvenirs/thumb/:id : l'aperçu de la photo, servi par Orbite (cache dans dataDir/thumbs, 30 jours)
 * - GET /api/b/souvenirs/video/:id : la vidéo, en flux depuis Immich (avec Range, pour avancer dedans) ;
 *   ?leger=1 : sa version 720p, préparée par Orbite (dataDir/legeres, gardée 2 jours)
 *
 * Réglages (config.blocs.souvenirs, hors du dépôt) :
 *   apiKey    clé d'API Immich en lecture (memory.read, asset.read, asset.view) — sans elle, la carte explique quoi faire
 *   url       adresse d'Immich vue du serveur (défaut http://127.0.0.1:2283)
 *   lien      adresse d'Immich vue des appareils de l’utilisateur, pour ouvrir une photo (défaut http://<serveur>:2283)
 *   annees    combien d'années chercher quand Immich n'a pas de souvenirs prêts (défaut 20)
 *   parAnnee  photos gardées par année (défaut 12)
 */

const TZ = 'America/Toronto'
const TOPIC = 'souvenirs:jour'
const TTL_OK = 60 * 60_000
const TTL_ERR = 2 * 60_000
const KEEP_THUMBS = 30 * 86_400_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png', 'image/avif': 'avif' }
const TYPE_OF = Object.fromEntries(Object.entries(EXT).map(([t, e]) => [e, t]))

/* ---------- Dates du Québec ---------- */

const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
})

/** « 2026-12-20 » : la date du jour à l'heure du Québec. */
export function quebecDate(d: Date): string {
  return ymd.format(d)
}

/** Décalage (ms) de l'heure du Québec par rapport à l'UTC à cet instant (ex. -5 h l'hiver). */
function offsetAt(ms: number): number {
  const p: Record<string, number> = {}
  for (const x of parts.formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(ms / 1000) * 1000
}

/** L'instant UTC de minuit, heure du Québec, le jour donné (mois de 1 à 12). */
function quebecMidnight(y: number, m: number, d: number): number {
  const guess = Date.UTC(y, m - 1, d)
  const first = guess - offsetAt(guess)
  return guess - offsetAt(first)
}

/** Les bornes UTC d'une journée du Québec : [minuit, minuit le lendemain[. */
export function dayBounds(y: number, m: number, d: number): { after: string; before: string } {
  return { after: new Date(quebecMidnight(y, m, d)).toISOString(), before: new Date(quebecMidnight(y, m, d + 1)).toISOString() }
}

/* ---------- Le bloc ---------- */

export type Deps = { fetch?: Fetch; now?: () => Date }

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const int = (v: unknown, def: number, max: number) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), max) : def
}

export function register(ctx: BlocContext, deps: Deps = {}) {
  // ctx.fetch / ctx.now (contrat du cœur) ; `deps` reste pour les anciens tests.
  const fetch = deps.fetch ?? ctx.fetch ?? globalThis.fetch
  const now = deps.now ?? (() => new Date(ctx.now ? ctx.now() : Date.now()))
  const cfg = ctx.blocConfig
  const apiKey = str(cfg.apiKey)
  const base = str(cfg.url) ?? 'http://127.0.0.1:2283'
  const lien = (str(cfg.lien) ?? `http://${ctx.config.serverName}:2283`).replace(/\/+$/, '')
  const annees = int(cfg.annees, 20, 100)
  const parAnnee = int(cfg.parAnnee, 12, 100) || 12
  const thumbs = join(ctx.dataDir, 'thumbs')
  const immich = apiKey ? makeImmich({ base, apiKey, fetch }) : null
  const leger = makeLeger({
    dir: join(ctx.dataDir, 'legeres'),
    run: ctx.run,
    source: (id, signal) => immich!.video(id, {}, signal),
    pret: () => cache && ctx.hub.publish(TOPIC, vue(cache.jour)),
    log: ctx.log,
  })
  /** Le jour tel qu'on le montre : avec les versions légères déjà prêtes. */
  const vue = (j: Jour): Jour =>
    j.etat !== 'ok'
      ? j
      : { ...j, annees: j.annees.map((a) => ({ ...a, photos: a.photos.map((p) => (p.video && leger.a(p.id.toLowerCase()) ? { ...p, leger: true as const } : p)) })) }

  let cache: { date: string; at: number; jour: Jour } | null = null
  let inflight: Promise<Jour> | null = null
  /** Les ids des photos du jour : seules celles-là passent par la route des vignettes. */
  let known = new Set<string>()
  let videos = new Set<string>()

  const toPhoto = (a: ImmichAsset): Photo => {
    const e = a.exifInfo ?? {}
    const lieu = str(e.city) ?? str(e.state) ?? str(e.country)
    return {
      id: a.id,
      date: (a.localDateTime ?? a.fileCreatedAt ?? '').slice(0, 10),
      ...(lieu ? { lieu } : {}),
      ...(a.type === 'VIDEO' ? { video: true } : {}),
      lien: `${lien}/photos/${a.id}`,
    }
  }
  const visible = (a: ImmichAsset) =>
    !!a?.id && UUID.test(a.id) && !a.isTrashed && !a.isArchived && (a.visibility === undefined || a.visibility === 'timeline')

  /** Regroupe par année (la plus récente d'abord), sans doublons, au plus `parAnnee` photos par année. */
  function group(byYear: Map<number, ImmichAsset[]>, thisYear: number): Annee[] {
    return [...byYear.entries()]
      .filter(([y]) => y < thisYear)
      .sort(([a], [b]) => b - a)
      .map(([annee, assets]) => {
        const seen = new Set<string>()
        const photos = assets.filter((a) => visible(a) && !seen.has(a.id) && seen.add(a.id)).slice(0, parAnnee).map(toPhoto)
        return { annee, ilya: thisYear - annee, photos }
      })
      .filter((a) => a.photos.length > 0)
  }

  async function fromMemories(date: string, thisYear: number): Promise<Annee[] | null> {
    let list
    try {
      list = await immich!.memories(date)
    } catch (e) {
      if (e instanceof ImmichError && e.status === 404) return null // route absente : on passe par la recherche
      throw e
    }
    const byYear = new Map<number, ImmichAsset[]>()
    for (const m of list) {
      if (m?.type !== 'on_this_day' || m.isTrashed || m.deletedAt) continue
      const y = Number(m.data?.year ?? (m.memoryAt ?? '').slice(0, 4))
      if (!Number.isInteger(y)) continue
      byYear.set(y, [...(byYear.get(y) ?? []), ...(m.assets ?? [])])
    }
    return group(byYear, thisYear)
  }

  async function fromSearch(date: string, thisYear: number): Promise<Annee[]> {
    const [, m, d] = date.split('-').map(Number)
    const byYear = new Map<number, ImmichAsset[]>()
    for (let i = 1; i <= annees; i++) {
      const y = thisYear - i
      if (new Date(Date.UTC(y, m - 1, d)).getUTCMonth() !== m - 1) continue // 29 février d'une année ordinaire
      const { after, before } = dayBounds(y, m, d)
      const items = await immich!.takenBetween(after, before, parAnnee)
      if (items.length) byYear.set(y, items)
    }
    return group(byYear, thisYear)
  }

  async function compute(date: string): Promise<Jour> {
    const thisYear = Number(date.slice(0, 4))
    try {
      let list = await fromMemories(date, thisYear)
      if (!list || list.length === 0) list = await fromSearch(date, thisYear)
      return list.length ? { etat: 'ok', date, annees: list } : { etat: 'vide', date }
    } catch (e) {
      const message = e instanceof ImmichError ? e.message : `Impossible de lire les souvenirs : ${e instanceof Error ? e.message : String(e)}`
      ctx.log(message)
      return { etat: 'erreur', date, message }
    }
  }

  async function load(force = false): Promise<Jour> {
    if (!immich) return { etat: 'sans-cle' }
    const date = quebecDate(now())
    const t = now().getTime()
    if (!force && cache && cache.date === date && t - cache.at < (cache.jour.etat === 'erreur' ? TTL_ERR : TTL_OK)) return cache.jour
    if (inflight) return inflight
    inflight = (async () => {
      const jour = await compute(date)
      cache = { date, at: now().getTime(), jour }
      if (jour.etat === 'ok') known = new Set(jour.annees.flatMap((a) => a.photos.map((p) => p.id)))
      else if (jour.etat === 'vide') known = new Set()
      if (jour.etat !== 'erreur') videos = new Set(jour.etat === 'ok' ? jour.annees.flatMap((a) => a.photos.filter((p) => p.video).map((p) => p.id.toLowerCase())) : [])
      await pruneThumbs()
      await leger.menage(now().getTime())
      void leger.prepare(videos)
      return jour
    })().finally(() => {
      inflight = null
    })
    return inflight
  }

  async function pruneThumbs() {
    if (!existsSync(thumbs)) return
    const limit = now().getTime() - KEEP_THUMBS
    for (const f of await readdir(thumbs)) {
      const p = join(thumbs, f)
      try {
        if ((await stat(p)).mtimeMs < limit) await unlink(p)
      } catch {
        /* déjà parti */
      }
    }
  }

  ctx.hub.provide(TOPIC, async () => vue(await load()))
  ctx.hub.onAction('souvenirs', 'rafraichir', async () => {
    const jour = vue(await load(true))
    ctx.hub.publish(TOPIC, jour)
    return jour
  })

  // Relit au changement de jour ou quand le cache a vieilli, seulement si quelqu'un regarde.
  const timer = setInterval(() => {
    if (!immich || ctx.hub.watched(TOPIC) === 0) return
    load().then((j) => ctx.hub.publish(TOPIC, vue(j)), () => {})
  }, 10 * 60_000)
  timer.unref()
  ctx.app.addHook('onClose', async () => {
    clearInterval(timer)
    leger.arrete()
  })

  ctx.app.get<{ Params: { id: string } }>('/api/b/souvenirs/thumb/:id', async (req, reply) => {
    const id = req.params.id
    if (!UUID.test(id)) return reply.code(400).send({ error: 'Id de photo invalide.' })
    if (!immich) return reply.code(404).send({ error: 'Pas de clé d’API Immich.' })
    const headers = { 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' }

    for (const ext of Object.values(EXT)) {
      const p = join(thumbs, `${id.toLowerCase()}.${ext}`)
      if (existsSync(p)) return reply.headers({ ...headers, 'content-type': TYPE_OF[ext] }).send(await readFile(p))
    }

    await load()
    if (!known.has(id) && !known.has(id.toLowerCase())) return reply.code(404).send({ error: 'Cette photo n’est pas dans les souvenirs du jour.' })

    let thumb
    try {
      thumb = await immich.thumbnail(id)
    } catch (e) {
      return reply.code(502).send({ error: e instanceof Error ? e.message : String(e) })
    }
    if (!thumb.type.startsWith('image/')) return reply.code(502).send({ error: 'Immich n’a pas renvoyé une image.' })
    const ext = EXT[thumb.type]
    if (ext) {
      try {
        mkdirSync(thumbs, { recursive: true })
        const p = join(thumbs, `${id.toLowerCase()}.${ext}`)
        await writeFile(`${p}.part`, thumb.bytes)
        await rename(`${p}.part`, p)
      } catch (e) {
        ctx.log(`vignette non gardée en cache : ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return reply.headers({ ...headers, 'content-type': thumb.type }).send(thumb.bytes)
  })
  // La vidéo elle-même, en flux depuis Immich (la clé reste sur le serveur).
  ctx.app.get<{ Params: { id: string }; Querystring: { leger?: string } }>('/api/b/souvenirs/video/:id', { exposeHeadRoute: false }, async (req, reply) => {
    const id = req.params.id
    if (!UUID.test(id)) return reply.code(400).send({ error: 'Id de vidéo invalide.' })
    if (!immich) return reply.code(404).send({ error: 'Pas de clé d’API Immich.' })
    await load()
    if (!videos.has(id.toLowerCase())) return reply.code(404).send({ error: 'Cette vidéo n’est pas dans les souvenirs du jour.' })
    if (req.query.leger && leger.a(id.toLowerCase())) return leger.sert(id.toLowerCase(), req.headers.range, reply)

    const parti = new AbortController()
    reply.raw.once('close', () => parti.abort()) // page fermée ou vidéo avancée : Immich arrête d'envoyer
    const demande: Record<string, string> = {}
    for (const h of ['range', 'if-range'] as const) if (typeof req.headers[h] === 'string') demande[h] = req.headers[h]
    let res: Response
    try {
      res = await immich.video(id, demande, parti.signal)
    } catch (e) {
      return reply.code(502).send({ error: e instanceof Error ? e.message : String(e) })
    }
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (res.status === 416) {
      void res.body?.cancel()
      return reply.code(416).header('content-range', res.headers.get('content-range') ?? 'bytes */*').send()
    }
    if ((res.status !== 200 && res.status !== 206) || !type.startsWith('video/') || !res.body) {
      void res.body?.cancel()
      return reply.code(502).send({ error: `Immich n’a pas renvoyé la vidéo (${res.status}).` })
    }
    reply.code(res.status).headers({
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      // Les .mov d'iPhone sont du H.264 dans une boîte presque identique au MP4 : Chrome les refuse sous leur vrai nom.
      'content-type': type === 'video/quicktime' ? 'video/mp4' : type,
      'accept-ranges': 'bytes',
    })
    for (const h of ['content-length', 'content-range', 'etag', 'last-modified']) {
      const v = res.headers.get(h)
      if (v) reply.header(h, v)
    }
    const flux = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
    flux.on('error', () => {}) // coupure normale quand la page s'en va
    return reply.send(flux)
  })
}
