import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { FastifyReply } from 'fastify'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Piste, PisteCat, Recherche } from '../types.ts'
import { memeChanson } from './appariement.ts'
import { CatalogueMuet, makeCatalogue, PasTrouve } from './catalogue.ts'
import type { Outils } from './jellyfin.ts'
import { makeLidarr } from './lidarr.ts'
import { makeRange } from './range.ts'
import { makeSoulseek, type Dort } from './soulseek.ts'
import { makeTelechargements } from './telechargements.ts'
import { makeYoutube } from './youtube.ts'

/**
 * Le catalogue Deezer et les téléchargements (voir CONTRAT.md, partie B).
 *
 * Réglages (config.blocs.musique, hors du dépôt) :
 *   racineHote                 la bibliothèque (défaut /mnt/nas/media/music)
 *   slskdUrl, slskdCle         Soulseek (http://127.0.0.1:5030, /docker/servarr/slskd/slskd.yml)
 *   slskdHote, slskdConteneur  ses téléchargements (/mnt/nas/media/downloads/slskd = /downloads)
 *   lidarrUrl, lidarrCle       Lidarr (http://127.0.0.1:8686, /docker/servarr/lidarr/config.xml)
 *   lidarrHote, lidarrConteneur  (/mnt/nas = /data)
 *   youtubeConteneur           (ytdl-sub), youtubeHote, youtubeRacine (/mnt/nas/media/downloads/ytdl-sub-music = /music)
 */

const TOPIC = 'musique:telechargements'
const DELAI_DEEZER = 2_500
const DELAI_LOCALE = 1_200

export const dort: Dort = (ms, signal) =>
  new Promise((ok, non) => {
    if (signal?.aborted) return non(signal.reason)
    const fin = () => (clearTimeout(t), non(signal!.reason))
    const t = setTimeout(() => (signal?.removeEventListener('abort', fin), ok()), ms)
    signal?.addEventListener('abort', fin, { once: true })
  })

export async function acquisition(ctx: BlocContext, outils: Outils, deps: { dort?: Dort; rythme?: number } = {}) {
  const reglage = (nom: string, defaut: string) => {
    const v = ctx.blocConfig[nom]
    return (typeof v === 'string' && v.trim() ? v.trim() : defaut).replace(/\/+$/, '')
  }
  const attente = deps.dort ?? dort
  const catalogue = makeCatalogue({ fetch: ctx.fetch, now: ctx.now, dossier: join(ctx.dataDir, 'catalogue-images'), attends: (ms) => attente(ms) })
  const commun = { fetch: ctx.fetch, now: ctx.now, dort: attente }

  const tel = makeTelechargements({
    outils, catalogue,
    soulseek: makeSoulseek({
      ...commun, base: reglage('slskdUrl', 'http://127.0.0.1:5030'), fichierCle: reglage('slskdCle', '/docker/servarr/slskd/slskd.yml'),
      racineHote: reglage('slskdHote', '/mnt/nas/media/downloads/slskd'), racineConteneur: reglage('slskdConteneur', '/downloads'),
    }),
    lidarr: makeLidarr({
      ...commun, base: reglage('lidarrUrl', 'http://127.0.0.1:8686'), fichierCle: reglage('lidarrCle', '/docker/servarr/lidarr/config.xml'),
      racineHote: reglage('lidarrHote', '/mnt/nas'), racineConteneur: reglage('lidarrConteneur', '/data'),
    }),
    youtube: makeYoutube({
      run: ctx.run, conteneur: reglage('youtubeConteneur', 'ytdl-sub'),
      racineHote: reglage('youtubeHote', '/mnt/nas/media/downloads/ytdl-sub-music'), racineConteneur: reglage('youtubeRacine', '/music'),
    }),
    range: makeRange({ run: ctx.run, musique: reglage('racineHote', '/mnt/nas/media/music'), tmp: join(ctx.dataDir, 'tmp') }),
    fichier: join(ctx.dataDir, 'telechargements.json'),
    now: ctx.now, log: ctx.log, rythme: deps.rythme,
    publie: (l) => ctx.hub.publish(TOPIC, l),
    prete: (x) => outils.demandePrete?.(x),
    panne: (m) => ctx.atoi.set('soulseek', m === null ? null : { title: 'Soulseek ne marche pas', detail: `Une des sources qui trouvent tes chansons. Les autres prennent la relève, mais la qualité peut être moins bonne. Message : ${m}`, faire: 'Attends un peu, ça revient souvent tout seul. Si ça dure une journée, demande à Claude de regarder Soulseek.', severity: 'caution', href: '#/s/musique/telechargements' }),
  })

  ctx.hub.provide(TOPIC, () => tel.liste())
  ctx.hub.onAction('musique', 'telecharger', (x) => tel.telecharger(x?.type, x?.cat))
  ctx.hub.onAction('musique', 'annuler', (x) => tel.annuler(x?.id))
  ctx.hub.onAction('musique', 'reessayer', (x) => tel.reessayer(x?.id))
  ctx.hub.onAction('musique', 'mauvaise', (x) => tel.mauvaise(x?.id))
  ctx.app.addHook('onClose', () => tel.arrete())

  /** Ajoute la piste locale de l’utilisateur à chaque titre du catalogue. Un retard ne bloque jamais la page. */
  async function avecLocales(pistes: PisteCat[], deja: Piste[] = []): Promise<PisteCat[]> {
    const l = pistes.map((p): PisteCat => {
      const ici = deja.find((x) => x.qualite === 'flac' && memeChanson(x, p))
      return ici ? { ...p, locale: ici } : { ...p }
    })
    const reste = l.filter((p) => !p.locale)
    let fini = false
    const ouvrier = async () => {
      for (let p = reste.shift(); p && !fini; p = reste.shift()) {
        const x = await outils.trouver(p.artiste, p.titre, p.duree).catch(() => null)
        if (x && !fini) p.locale = x
      }
    }
    let t: NodeJS.Timeout | undefined
    await Promise.race([Promise.all([ouvrier(), ouvrier(), ouvrier(), ouvrier()]), new Promise((ok) => (t = setTimeout(ok, DELAI_LOCALE)))])
    clearTimeout(t)
    fini = true
    return l
  }

  const refuse = (reply: FastifyReply, e: unknown) => {
    if (e instanceof PasTrouve) return reply.code(404).send({ error: e.message })
    if (e instanceof CatalogueMuet) return reply.code(502).send({ error: e.message })
    throw e
  }
  const numero = (s: string) => (/^[1-9]\d{0,15}$/.test(s) ? Number(s) : null)

  ctx.app.get<{ Querystring: { q?: string } }>('/api/b/musique/chercher', async (req, reply): Promise<Recherche | void> => {
    const q = String(req.query.q ?? '').trim().slice(0, 200)
    const vide = { pistes: [], albums: [], artistes: [] }
    if (!q) return { q, ici: vide, catalogue: vide }
    const [ici, cat] = await Promise.all([
      outils.chercherIci(q).catch((e: unknown) => {
        ctx.log(`recherche dans la bibliothèque : ${e instanceof Error ? e.message : String(e)}`)
        return null
      }),
      catalogue.cherche(q, DELAI_DEEZER).catch(() => null),
    ])
    if (!ici && !cat) return reply.code(502).send({ error: 'Ni ta bibliothèque ni le catalogue ne répondent.' })
    return { q, ici: ici ?? vide, catalogue: cat && { ...cat, pistes: await avecLocales(cat.pistes, ici?.pistes) } }
  })

  ctx.app.get<{ Params: { cat: string } }>('/api/b/musique/catalogue/album/:cat', async (req, reply) => {
    const cat = numero(req.params.cat)
    if (!cat) return reply.code(400).send({ error: 'Album invalide.' })
    try {
      const a = await catalogue.album(cat)
      return { ...a, pistes: await avecLocales(a.pistes) }
    } catch (e) {
      return refuse(reply, e)
    }
  })
  ctx.app.get<{ Params: { cat: string } }>('/api/b/musique/catalogue/artiste/:cat', async (req, reply) => {
    const cat = numero(req.params.cat)
    if (!cat) return reply.code(400).send({ error: 'Artiste invalide.' })
    try {
      const a = await catalogue.artiste(cat)
      return { ...a, pistes: await avecLocales(a.pistes) }
    } catch (e) {
      return refuse(reply, e)
    }
  })

  ctx.app.get<{ Params: { cat: string } }>('/api/b/musique/catalogue/extrait/:cat', { exposeHeadRoute: false }, async (req, reply) => {
    const cat = numero(req.params.cat)
    if (!cat) return reply.code(400).send({ error: 'Chanson invalide.' })
    const parti = new AbortController()
    reply.raw.once('close', () => parti.abort())
    const plage = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : undefined
    let res: Response
    try {
      res = await catalogue.extrait(cat, plage, parti.signal)
    } catch (e) {
      return refuse(reply, e)
    }
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (res.status === 416) {
      void res.body?.cancel()
      return reply.code(416).header('content-range', res.headers.get('content-range') ?? 'bytes */*').send()
    }
    if ((res.status !== 200 && res.status !== 206) || !type.startsWith('audio/') || !res.body) {
      void res.body?.cancel()
      return reply.code(502).send({ error: 'Deezer n’a pas renvoyé l’extrait.' })
    }
    reply.code(res.status).headers({ 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff', 'content-type': type, 'accept-ranges': 'bytes' })
    for (const h of ['content-length', 'content-range']) {
      const v = res.headers.get(h)
      if (v) reply.header(h, v)
    }
    const flux = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
    flux.on('error', () => {}) // coupure normale quand on passe à une autre chanson
    return reply.send(flux)
  })

  // /catalogue/image/cover/<md5>?t=96|300|800 : l'écran n'envoie jamais d'adresse, seulement l'empreinte.
  ctx.app.get<{ Params: { type: string; md5: string }; Querystring: { t?: string } }>('/api/b/musique/catalogue/image/:type/:md5', async (req, reply) => {
    const b = await catalogue.image(req.params.type, req.params.md5, Number(req.query.t) || 300)
    if (!b) return reply.code(404).send({ error: 'Pas d’image.' })
    return reply.headers({ 'cache-control': 'private, max-age=2592000, immutable', 'x-content-type-options': 'nosniff', 'content-type': 'image/jpeg' }).send(b)
  })

  outils.brancher?.({ catalogue, demander: (l) => tel.demander(l) })
  await tel.demarre()
}
