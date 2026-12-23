import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { ErreurIa, makeDemande } from '../../../server/src/partage/ia.ts'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Avis, Etat, Numero } from '../types.ts'
import { ErreurNumero, fabriquer } from './fabrique.ts'
import { doitFaire, lireHeure, prochain, quebec } from './horaire.ts'
import { FICHIER, ID, Magasin, sommaire } from './magasin.ts'

/**
 * Bloc Journal : le petit journal de l’utilisateur (l'IA, le Québec, son métier), prêt le matin.
 * Sujets : 'journal:etat' (Etat) · 'journal:numero:<AAAA-MM-JJ>' (Numero ou null) · 'journal:avis' ({ « numéro/article »: 1 | -1 }).
 * Actions 'journal' : preparer {} · avis { numero, article, avis: 1 | -1 | null }.
 * HTTP : GET /api/b/journal/photo/<numéro>/<fichier>.jpg
 * Réglages (config.blocs.journal) : jours (tous par défaut ; [1,3,5] = lundi, mercredi, vendredi ; 0 = dimanche), heure ('6:30'), modele, claude (chemin).
 */
const ESSAIS = 4
const PAUSE = 10 * 60_000

export function register(ctx: BlocContext) {
  const c = ctx.blocConfig
  const jours = Array.isArray(c.jours) ? c.jours.map(Number) : [0, 1, 2, 3, 4, 5, 6]
  const heure = lireHeure(c.heure ?? '6:30')
  const magasin = new Magasin(ctx.dataDir, ctx.log)
  const ia = makeDemande({
    run: ctx.run, log: ctx.log, dossier: join(ctx.dataDir, 'claude'), delai: 6 * 60_000,
    programme: typeof c.claude === 'string' ? c.claude : '',
    modele: typeof c.modele === 'string' ? c.modele : 'claude-sonnet-5-6',
  })
  let enCours: string | null = null
  let erreur: string | null = null
  let essais = { id: '', n: 0, le: 0 }

  const etat = (): Etat => ({
    numeros: magasin.tous().map(sommaire), enCours, erreur,
    prochain: prochain(ctx.now(), jours, heure, (id) => !!magasin.lire(id)),
  })
  const avis = () => Object.fromEntries(Object.entries(magasin.avis).map(([k, v]) => [k, v.avis]))
  const publier = () => ctx.hub.publish('journal:etat', etat())
  ctx.hub.provide('journal:etat', etat)
  ctx.hub.provide('journal:avis', avis)
  ctx.hub.provide('journal:numero:', (t) => magasin.lire(t.slice('journal:numero:'.length)))

  async function preparer(): Promise<void> {
    if (enCours) return
    const { id } = quebec(ctx.now())
    essais = { id, n: essais.id === id ? essais.n + 1 : 1, le: ctx.now() }
    const etape = (m: string) => {
      enCours = m
      publier()
    }
    etape('Je commence')
    try {
      const gouts = Object.values(magasin.avis).sort((a, b) => b.le - a.le).slice(0, 60).map((x) => ({ titre: x.titre, avis: x.avis }))
      const n = await fabriquer({ fetch: ctx.fetch, ia, log: ctx.log, now: ctx.now, etape, photos: (x) => magasin.photos(x) }, id, magasin.tous(), gouts)
      magasin.garder(n)
      erreur = null
      ctx.atoi.set('panne', null)
      ctx.hub.publish(`journal:numero:${id}`, n)
      ctx.log(`numéro ${id} prêt : ${n.articles.length} sujets`)
    } catch (e) {
      erreur = e instanceof ErreurIa || e instanceof ErreurNumero ? e.message : 'Le numéro n’a pas pu être préparé.'
      ctx.log(`numéro ${id}, essai ${essais.n} : ${e instanceof Error ? e.message : String(e)}`)
      if (essais.n >= ESSAIS) {
        ctx.atoi.set('panne', { title: 'Pas de journal ce matin', detail: `Ton journal de 6 h 30 n’a pas pu se faire. ${erreur}`, faire: 'Touche Réessayer. Ça prend quelques minutes.', severity: 'caution', actions: [{ label: 'Réessayer', topic: 'journal', action: 'preparer' }] })
      }
    } finally {
      enCours = null
      publier()
    }
  }

  /** La notification part à l'heure dite, jamais avant, et une seule fois (`annonce` est gardé sur disque). */
  function annoncer(n: Numero) {
    magasin.garder({ ...n, annonce: true })
    ctx.notify({ title: 'Ton journal est prêt', body: n.resume || n.articles[0].titre, href: `#/s/journal/${n.id}`, tag: 'journal' })
  }

  function battement() {
    const q = quebec(ctx.now())
    const n = magasin.lire(q.id)
    if (n && !n.annonce && q.min >= heure) annoncer(n)
    if (n || enCours || !doitFaire(ctx.now(), jours, heure)) return
    if (essais.id === q.id && (essais.n >= ESSAIS || ctx.now() - essais.le < PAUSE)) return
    void preparer()
  }
  const timer = setInterval(battement, Number(c.battementMs) || 30_000)
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))

  ctx.hub.onAction('journal', 'preparer', async () => {
    if (enCours) throw new Error('Un numéro se prépare déjà.')
    if (magasin.lire(quebec(ctx.now()).id)) throw new Error('Le numéro d’aujourd’hui est déjà prêt.')
    void preparer()
    return {}
  })
  ctx.hub.onAction('journal', 'avis', async (d: { numero?: unknown; article?: unknown; avis?: unknown } | null) => {
    const a = magasin.lire(String(d?.numero ?? ''))?.articles.find((x) => x.id === d?.article)
    if (!a || !(d?.avis === 1 || d?.avis === -1 || d?.avis === null)) throw new Error('Je ne trouve pas cet article.')
    magasin.noter(`${d.numero}/${a.id}`, a.titre, d.avis as Avis | null, ctx.now())
    ctx.hub.publish('journal:avis', avis())
    return {}
  })

  ctx.app.get<{ Params: { numero: string; fichier: string } }>('/api/b/journal/photo/:numero/:fichier', async (req, reply) => {
    const { numero, fichier } = req.params
    if (!ID.test(numero) || !FICHIER.test(fichier)) return reply.code(404).send({ error: 'Introuvable.' })
    const chemin = join(magasin.photos(numero), fichier)
    const s = await stat(chemin).catch(() => null)
    if (!s?.isFile()) return reply.code(404).send({ error: 'Introuvable.' })
    return reply.header('cache-control', 'private, max-age=604800').header('content-length', s.size).type('image/jpeg').send(createReadStream(chemin))
  })
}
