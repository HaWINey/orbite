import { appendFile, readFile, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as pause } from 'node:timers/promises'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Accueil, Album, Artiste, Page, PageAlbum, PageArtiste, PagePlaylist, Piste, Source } from '../types.ts'
import { ecrire, guichet, menage, servir, touche } from './cache.ts'
import { CatalogueMuet } from './catalogue.ts'
import {
  ErreurJellyfin, lireId, mimeDe, net, qualiteDuChemin, versAlbum, versArtiste, versPiste,
  type Acquis, type Item, type Jellyfin, type Outils,
} from './jellyfin.ts'
import type { Leger } from './leger.ts'
import { makeLot4 } from './lot4.ts'
import { compte, makeSacs, noter, sacNeuf, tirer, type Entree } from './melange.ts'
import { ID_MANIFESTE, Refus } from './manifestes.ts'
import type { Ondes } from './onde.ts'
import { makePlaylists } from './playlists.ts'
import { choisir, ficheDe, rang, sansCopies, type Fiche, type Repertoire } from './repertoire.ts'
import { cleArtiste, coeur, norme, premier } from './texte.ts'

/** Les routes et les actions de la bibliothèque (partie A de CONTRAT.md), et les outils donnés à l'acquisition. */

const TAILLES = [96, 300, 800]
const POCHETTES_MAX = 600e6
const GARDE_POCHETTE = 30 * 86_400_000
const ATTENTE_FICHIER = 10 * 60_000
/** Après la relecture demandée, on prend la piste même si Jellyfin n'a toujours pas lu ses étiquettes. */
const ATTENTE_ETIQUETTES = 90_000

type Deps = {
  ctx: BlocContext
  jf: Jellyfin
  rep: Repertoire
  ondes: Ondes
  leger: Leger
  /** Le même dossier, vu de l'hôte et vu de Jellyfin. */
  racineHote: string
  racineJellyfin: string
  manifestes: string
  /** Le dossier des .m3u8. */
  playlists: string
  rebatir: string
  spotify: string
  /** Le programme `claude` ; vide : ~/.local/bin, puis le PATH. */
  claude: string
  regroupe?: number
  rng?: () => number
  /** Entre deux questions à Jellyfin pendant attendreFichier. */
  sondage?: number
}

/** La source envoyée par la page, vérifiée. */
export function lireSource(x: unknown): Source {
  const s = (x ?? {}) as { type?: unknown; id?: unknown; nom?: unknown }
  const nom = typeof s.nom === 'string' ? { nom: s.nom.slice(0, 200) } : {}
  if (s.type === 'tout' || s.type === 'aimes') return { type: s.type }
  if (s.type === 'liste') return { type: 'liste', ...nom }
  if (s.type === 'album' || s.type === 'artiste' || s.type === 'playlist') {
    const id = s.type === 'playlist' && typeof s.id === 'string' && ID_MANIFESTE.test(s.id) ? s.id : lireId(s.id)
    if (id) return { type: s.type, id, ...nom }
  }
  if (s.type === 'radio') {
    const id = lireId(s.id)
    if (id) return { type: 'radio', id, ...nom }
  }
  throw new Refus('Source de lecture invalide.')
}
const cleSac = (s: Source) => ('id' in s ? `${s.type}-${s.id}` : s.type)

/** Garde un résultat un moment ; les demandes en même temps partagent la même. Une erreur n'est pas gardée. */
function memo<T>(now: () => number, duree: number, max = 60) {
  const m = new Map<string, { le: number; v: Promise<T> }>()
  return {
    lis(cle: string, fn: () => Promise<T>): Promise<T> {
      const c = m.get(cle)
      if (c && now() - c.le < duree) return c.v
      const v = fn()
      m.set(cle, { le: now(), v })
      v.catch(() => m.get(cle)?.v === v && m.delete(cle))
      if (m.size > max) m.delete(m.keys().next().value!)
      return v
    },
    oublie: () => m.clear(),
  }
}

export function biblio(d: Deps): Outils {
  const { ctx, jf, rep } = d
  const rng = d.rng ?? Math.random
  const pochettes = join(ctx.dataDir, 'pochettes')
  const sacs = makeSacs(join(ctx.dataDir, 'sacs'))
  const passeImages = guichet(6)
  let imagesFaites = 0

  /* ---------- Pistes ---------- */

  const favoris = memo<Set<string>>(ctx.now, 60_000)
  const lesFavoris = () =>
    favoris.lis('', async () => new Set((await jf.items({ includeItemTypes: 'Audio', filters: 'IsFavorite', limit: 5000 })).Items.map((i) => i.Id)))

  /** Complète la qualité : d'abord le répertoire, puis Jellyfin pour celles qu'il ne connaît pas encore. */
  async function completer(l: ReturnType<typeof versPiste>[]): Promise<Piste[]> {
    const sans = l.filter((p) => !(p.qualite ??= rep.fiche(p.id)?.qualite)).map((p) => p.id)
    const lues = sans.length ? await rep.qualites(sans) : null
    return l.map((p) => ({ ...p, qualite: p.qualite ?? lues?.get(p.id) ?? 'bas' }))
  }
  const enPistes = (l: Item[]) => completer(l.map(versPiste))
  /** Des fiches du répertoire aux pistes complètes, sans repasser par la liste de Jellyfin. */
  async function deFiches(l: readonly Fiche[]): Promise<Piste[]> {
    const f = l.length ? await lesFavoris() : null
    return completer(l.map(({ id, titre, artiste, artisteId, album, albumId, duree, no, disque, annee, image, qualite }) =>
      net({ id, titre, artiste, artisteId, album, albumId, duree, no, disque, annee, image, qualite, aime: f?.has(id) || undefined })))
  }
  async function itemPiste(id: string): Promise<Item | null> {
    return (await jf.parIds([id], 'Audio'))[0] ?? null
  }
  async function piste(id: string): Promise<Piste | null> {
    const i = lireId(id) && (await itemPiste(lireId(id)!))
    return i ? (await enPistes([i]))[0] : null
  }
  /** Le chemin d'une piste, vu de Jellyfin (jamais donné par la page). */
  async function cheminDe(id: string): Promise<string> {
    const chemin = rep.fiche(id)?.chemin || (await itemPiste(id))?.Path
    if (!chemin) throw new ErreurJellyfin('Cette piste n’est pas dans la bibliothèque.', 404)
    return chemin
  }
  /** Le même fichier, vu de l'hôte ; refuse tout ce qui sort du dossier de musique. */
  function versHote(chemin: string): string {
    const p = posix.normalize(chemin)
    if (!p.startsWith(`${d.racineJellyfin}/`)) throw new ErreurJellyfin('Ce fichier est hors du dossier de musique.', 404)
    return d.racineHote + p.slice(d.racineJellyfin.length)
  }
  function versJellyfin(cheminHote: string): string {
    const p = posix.normalize(cheminHote)
    if (!p.startsWith(`${d.racineHote}/`)) throw new Error('Ce fichier est hors du dossier de musique.')
    return d.racineJellyfin + p.slice(d.racineHote.length)
  }

  /* ---------- Recherche locale ---------- */

  /** Les ids des albums du répertoire dont le nom (ou l'artiste) contient tous les mots, les plus ressemblants d'abord. */
  function albumsNommes(q: string): string[] {
    const n = norme(q)
    if (!n) return []
    const mots = n.split(' ').map((m) => ` ${m}`)
    const vus = new Map<string, number>()
    for (const f of rep.fiches()) {
      if (!f.albumId || vus.has(f.albumId)) continue
      const nom = norme(f.album ?? '')
      if (!mots.every((m) => ` ${nom} ${norme(f.artiste)}`.includes(m))) continue
      vus.set(f.albumId, (nom === n ? 100 : nom.startsWith(n) ? 60 : mots.every((m) => ` ${nom}`.includes(m)) ? 40 : 20) - Math.min(15, nom.length / 6))
    }
    return [...vus].sort((x, y) => y[1] - x[1]).map(([id]) => id)
  }
  /** Une page d'albums cherchés, par le répertoire ; par Jellyfin tant qu'il n'est pas prêt. */
  async function albumsCherches(q: string, debut: number, n: number): Promise<{ items: Album[]; total: number }> {
    if (!rep.pret()) {
      const r = await jf.items({ includeItemTypes: 'MusicAlbum', searchTerm: q, startIndex: debut, limit: n, fields: 'ChildCount' })
      return { items: r.Items.map(versAlbum), total: r.TotalRecordCount }
    }
    const ids = albumsNommes(q)
    return { items: (await jf.parIds(ids.slice(debut, debut + n), 'MusicAlbum', 'ChildCount')).map(versAlbum), total: ids.length }
  }
  /** Tous les artistes crédités (pas seulement ceux des albums), les noms simples avant « A, B » et « A feat. B ». */
  async function artistesCherches(q: string, debut: number, n: number): Promise<{ items: Artiste[]; total: number }> {
    const r = await jf.artistes({ searchTerm: q, startIndex: debut, limit: n, fields: 'ItemCounts' }, true)
    const c = norme(q)
    const ordre = (a: Artiste) => (norme(a.nom) === c ? 0 : premier(a.nom) === a.nom ? 1 : 2)
    return { items: r.Items.map(versArtiste).sort((x, y) => ordre(x) - ordre(y)), total: r.TotalRecordCount }
  }
  async function pistesCherchees(q: string, debut: number, n: number, uniques = false): Promise<{ items: Piste[]; total: number }> {
    if (!rep.pret()) {
      const r = await jf.items({ includeItemTypes: 'Audio', searchTerm: q, startIndex: debut, limit: n, fields: 'Path' })
      return { items: await enPistes(r.Items), total: r.TotalRecordCount }
    }
    let l = rep.cherche(q)
    if (uniques) {
      // Une chanson une seule fois, dans sa meilleure qualité, à la place de sa copie la mieux classée.
      const vues = new Map<string, Fiche>()
      for (const f of l.slice(0, 400)) {
        const k = `${cleArtiste(f.artiste)}|${coeur(f.titre)}`
        const v = vues.get(k)
        if (!v || rang(f) > rang(v)) vues.set(k, f)
      }
      l = [...vues.values()]
    }
    return { items: await deFiches(l.slice(debut, debut + n)), total: l.length }
  }

  /* ---------- Playlists ---------- */

  const playlists = makePlaylists({
    ctx, jf, rep, manifestes: d.manifestes, dossier: d.playlists, racineJellyfin: d.racineJellyfin, rebatir: d.rebatir, spotify: d.spotify, regroupe: d.regroupe,
    dePistes: deFiches, enPistes, itemPiste,
    oublie: () => {
      bassins.oublie()
      accueils.oublie()
    },
  })
  /** La même playlist sous un ancien id : le sac du shuffle reste le même. */
  async function canon(s: Source): Promise<Source> {
    return s.type === 'playlist' ? { ...s, id: await playlists.canon(s.id).catch(() => s.id) } : s
  }

  /* ---------- Shuffle ---------- */

  type Bassin = { entrees: Entree[]; pistes: Map<string, Piste> | null }
  const entree = (p: { id: string; artiste: string; albumId?: string }): Entree => ({ id: p.id, artiste: cleArtiste(p.artiste), album: p.albumId })
  const bassins = memo<Bassin>(ctx.now, 60_000, 12)
  let tout: { version: number; entrees: Entree[] } | null = null

  async function bassin(s: Source): Promise<Bassin> {
    if (s.type === 'tout') {
      if (tout?.version !== rep.version()) tout = { version: rep.version(), entrees: sansCopies([...rep.fiches()]).map(entree) }
      return { entrees: tout.entrees, pistes: null }
    }
    return bassins.lis(cleSac(s), async () => {
      const lues =
        s.type === 'playlist'
          ? await playlists.pistes(s.id)
          : await enPistes(
              (
                await jf.items({
                  includeItemTypes: 'Audio', fields: 'Path', limit: 5000, enableTotalRecordCount: 'false',
                  ...(s.type === 'aimes' ? { filters: 'IsFavorite' } : s.type === 'album' ? { albumIds: s.id } : s.type === 'artiste' ? { artistIds: s.id } : {}),
                })
              ).Items,
            )
      const uniques = new Map(sansCopies(lues).map((p) => [p.id, p])) // une chanson deux fois dans la playlist ne passe qu'une fois par tour
      const pistes = [...uniques.values()]
      return { entrees: pistes.map(entree), pistes: new Map(pistes.map((p) => [p.id, p])) }
    })
  }

  async function melanger(corps: unknown): Promise<{ pistes: Piste[]; reste: number }> {
    const c = (corps ?? {}) as { source?: unknown; n?: unknown; exclure?: unknown }
    const source = await canon(lireSource(c.source))
    if (source.type === 'liste') throw new Refus('Une liste libre se mélange dans la page : le serveur ne connaît pas ses pistes.')
    if (source.type === 'radio') throw new Refus('Une radio se continue par /radio.')
    const n = borne(c.n, 50, 1, 200)
    const exclure = (Array.isArray(c.exclure) ? c.exclure : []).slice(-20_000).flatMap((x) => lireId(x) ?? [])

    if (source.type === 'tout' && !rep.pret()) {
      // Le répertoire se construit encore (première fois) : un échantillon au hasard, sans toucher au sac.
      const { Items } = await jf.items({ includeItemTypes: 'Audio', sortBy: 'Random', limit: 400, fields: 'Path' })
      const { sac } = await sacs.change('tout', (s) => ({ sac: s, rend: { sac: s } }))
      const parId = new Map(Items.map((i) => [i.Id, i]))
      const joues = new Set(sac.joues)
      const libres = Items.map(versPiste).filter((p) => !joues.has(p.id)).map(entree)
      const { ids } = tirer(sacNeuf(), libres, { n, exclure, rng })
      return { pistes: await enPistes(ids.map((id) => parId.get(id)!)), reste: Items.length }
    }

    const b = await bassin(source)
    const der = exclure.at(-1)
    const fiche = der ? (b.pistes?.get(der) ?? rep.fiche(der)) : undefined
    const { ids, reste } = await sacs.change(cleSac(source), (sac) => {
      const { sac: neuf, ...rend } = tirer(sac, b.entrees, { n, exclure, rng, avant: fiche && entree(fiche) })
      return { sac: neuf, rend }
    })
    if (!b.pistes) return { pistes: await deFiches(ids.flatMap((id) => rep.fiche(id) ?? [])), reste }
    const f = await lesFavoris()
    return { pistes: ids.map((id) => net({ ...b.pistes!.get(id)!, aime: f.has(id) || undefined })), reste }
  }

  /* ---------- Accueil ---------- */

  const total = memo<Accueil['total']>(ctx.now, 10 * 60_000)
  const accueils = memo<Accueil>(ctx.now, 20_000)
  async function accueil(): Promise<Accueil> {
    const [t, joues, ajoutes, listes, plus, f] = await Promise.all([
      total.lis('', async () => {
        const [p, al, ar] = await Promise.all([
          jf.items({ includeItemTypes: 'Audio', limit: 0 }),
          jf.items({ includeItemTypes: 'MusicAlbum', limit: 0 }),
          jf.artistes({ limit: 0 }),
        ])
        return { pistes: p.TotalRecordCount, albums: al.TotalRecordCount, artistes: ar.TotalRecordCount }
      }),
      jf.items({ includeItemTypes: 'Audio', filters: 'IsPlayed', sortBy: 'DatePlayed', sortOrder: 'Descending', limit: 150, enableTotalRecordCount: 'false' }),
      jf.items({ includeItemTypes: 'MusicAlbum', sortBy: 'DateCreated', sortOrder: 'Descending', limit: 18, fields: 'ChildCount', enableTotalRecordCount: 'false' }),
      playlists.liste(),
      jf.items({ includeItemTypes: 'Audio', filters: 'IsPlayed', sortBy: 'PlayCount,DatePlayed', sortOrder: 'Descending', limit: 20, fields: 'Path', enableTotalRecordCount: 'false' }),
      lesFavoris(),
    ])
    const recents = [...new Set(joues.Items.flatMap((i) => i.AlbumId ?? []))].slice(0, 18)
    return {
      recents: (await jf.parIds(recents, 'MusicAlbum', 'ChildCount')).map(versAlbum),
      ajoutes: ajoutes.Items.map(versAlbum),
      playlists: listes,
      plusJouees: await enPistes(plus.Items),
      aimes: f.size,
      total: t,
    }
  }

  /* ---------- Routes ---------- */

  type Q = Record<string, string | undefined>
  type Req = FastifyRequest<{ Params: { id: string }; Querystring: Q }>
  const PRE = '/api/b/musique'
  const erreur = (reply: FastifyReply, e: unknown) => {
    const code = e instanceof Refus ? 400 : e instanceof ErreurJellyfin ? e.code : e instanceof CatalogueMuet ? 502 : 500
    if (code === 500) ctx.log(e instanceof Error ? e.message : String(e))
    return reply.code(code).send({ error: code !== 500 ? (e as Error).message : 'Quelque chose a mal tourné dans Musique.' })
  }
  const lit = (chemin: string, fn: (req: Req, reply: FastifyReply) => Promise<unknown>) =>
    ctx.app.get<{ Params: { id: string }; Querystring: Q }>(PRE + chemin, { exposeHeadRoute: false }, async (req, reply) => {
      try {
        return await fn(req, reply)
      } catch (e) {
        return erreur(reply, e)
      }
    })
  const idDe = (req: Req) => {
    const id = lireId(req.params.id)
    if (!id) throw new Refus('Id invalide.')
    return id
  }
  const page = (q: Q, max: number) => ({ debut: borne(q.debut, 0, 0, 1e6), n: borne(q.n, 100, 1, max), q: (q.q ?? '').trim().slice(0, 200) })
  /** L'élément demandé, ou un 404 clair. */
  async function un(id: string, type: 'MusicAlbum' | 'MusicArtist', fields: string): Promise<Item> {
    const i = (await jf.parIds([id], type, fields))[0]
    if (!i) throw new ErreurJellyfin('Introuvable dans la bibliothèque.', 404)
    return i
  }

  lit('/accueil', () => accueils.lis('', accueil))
  lit('/playlists', () => playlists.liste())

  lit('/artistes', async (req): Promise<Page<Artiste>> => {
    const { debut, n, q } = page(req.query, 500)
    if (q) {
      return { ...(await artistesCherches(q, debut, n)), debut }
    }
    const r = await jf.artistes({ startIndex: debut, limit: n, sortBy: 'SortName', fields: 'ItemCounts' })
    return { items: r.Items.map(versArtiste), total: r.TotalRecordCount, debut }
  })
  const TRIS: Record<string, Record<string, string>> = {
    nom: { sortBy: 'SortName' },
    ajout: { sortBy: 'DateCreated,SortName', sortOrder: 'Descending' },
    annee: { sortBy: 'ProductionYear,SortName', sortOrder: 'Descending' },
  }
  lit('/albums', async (req): Promise<Page<Album>> => {
    const { debut, n, q } = page(req.query, 500)
    if (q) {
      return { ...(await albumsCherches(q, debut, n)), debut }
    }
    const tri = TRIS[req.query.tri ?? ''] ?? TRIS.nom
    const r = await jf.items({ includeItemTypes: 'MusicAlbum', startIndex: debut, limit: n, fields: 'ChildCount', ...tri })
    return { items: r.Items.map(versAlbum), total: r.TotalRecordCount, debut }
  })
  lit('/titres', async (req): Promise<Page<Piste>> => {
    const { debut, n, q } = page(req.query, 300)
    if (q) return { ...(await pistesCherchees(q, debut, n)), debut }
    const r = await jf.items({ includeItemTypes: 'Audio', startIndex: debut, limit: n, sortBy: 'SortName', fields: 'Path' })
    return { items: await enPistes(r.Items), total: r.TotalRecordCount, debut }
  })
  lit('/aimes', async (req): Promise<Page<Piste>> => {
    const { debut, n } = page(req.query, 500)
    const r = await jf.items({ includeItemTypes: 'Audio', filters: 'IsFavorite', startIndex: debut, limit: n, sortBy: 'SortName', fields: 'Path' })
    return { items: await enPistes(r.Items), total: r.TotalRecordCount, debut }
  })
  lit('/artiste/:id', async (req): Promise<PageArtiste> => {
    const id = idDe(req)
    const [a, albums, titres] = await Promise.all([
      un(id, 'MusicArtist', 'ItemCounts'),
      jf.items({ includeItemTypes: 'MusicAlbum', artistIds: id, limit: 500, sortBy: 'ProductionYear,SortName', sortOrder: 'Descending', fields: 'ChildCount' }),
      jf.items({ includeItemTypes: 'Audio', artistIds: id, limit: 50, sortBy: 'PlayCount,SortName', sortOrder: 'Descending', fields: 'Path' }),
    ])
    return { artiste: versArtiste(a), albums: albums.Items.map(versAlbum), titres: sansCopies(await enPistes(titres.Items)) }
  })
  lit('/album/:id', async (req): Promise<PageAlbum> => {
    const id = idDe(req)
    const [a, pistes] = await Promise.all([
      un(id, 'MusicAlbum', 'ChildCount'),
      jf.items({ includeItemTypes: 'Audio', albumIds: id, limit: 1000, sortBy: 'ParentIndexNumber,IndexNumber,SortName', fields: 'Path' }),
    ])
    return { album: { ...versAlbum(a), pistes: pistes.Items.length }, pistes: await enPistes(pistes.Items) }
  })
  lit('/playlist/:id', async (req): Promise<PagePlaylist> => playlists.page(req.params.id))
  ctx.app.post(`${PRE}/playlists/apercu`, async (req, reply) => {
    try {
      return await playlists.apercu(req.body)
    } catch (e) {
      return erreur(reply, e)
    }
  })
  lit('/onde/:id', async (req, reply) => {
    const id = idDe(req)
    const parti = depart(reply)
    const chemin = versHote(await cheminDe(id))
    try {
      const onde = await d.ondes.lis(id, chemin, parti)
      return reply.header('cache-control', 'private, max-age=86400').send(onde)
    } catch (e) {
      if (!parti.aborted) ctx.log(`onde non faite (${id}) : ${e instanceof Error ? e.message : String(e)}`)
      return reply.code(502).send({ error: 'Le spectre de cette chanson ne peut pas être calculé.' })
    }
  })

  /** Le signal coupe quand la page s'en va. */
  function depart(reply: FastifyReply): AbortSignal {
    const c = new AbortController()
    reply.raw.once('close', () => c.abort())
    return c.signal
  }

  lit('/flux/:id', async (req, reply) => {
    const id = idDe(req)
    const parti = depart(reply)
    const chemin = await cheminDe(id)
    if (req.query.q === 'leger' && qualiteDuChemin(chemin) === 'flac') {
      try {
        const f = await d.leger.fais(id, versHote(chemin), parti)
        return await servir(f, 'audio/mp4', req.headers as { range?: string; 'if-range'?: string }, reply)
      } catch (e) {
        if (parti.aborted) return reply
        ctx.log(`version légère non faite (${id}) : ${e instanceof Error ? e.message : String(e)}`) // l'original prend le relais
      }
    }
    const demande: Record<string, string> = {}
    for (const h of ['range', 'if-range'] as const) if (typeof req.headers[h] === 'string') demande[h] = req.headers[h]
    const res = await jf.flux(id, demande, parti)
    if (res.status === 416) {
      void res.body?.cancel()
      return reply.code(416).header('content-range', res.headers.get('content-range') ?? 'bytes */*').send()
    }
    if (res.status === 404) {
      void res.body?.cancel()
      rep.retire(id)
      throw new ErreurJellyfin('Le fichier de cette chanson n’est plus là.', 404)
    }
    const recu = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    const type = mimeDe(chemin) ?? recu
    if ((res.status !== 200 && res.status !== 206) || !res.body || !type.startsWith('audio/')) {
      void res.body?.cancel()
      throw new ErreurJellyfin(`Jellyfin n’a pas envoyé la chanson (${res.status}).`)
    }
    reply.code(res.status).headers({ 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-type': type, 'accept-ranges': 'bytes' })
    for (const h of ['content-length', 'content-range', 'etag', 'last-modified']) {
      const v = res.headers.get(h)
      if (v) reply.header(h, v)
    }
    const flux = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
    flux.on('error', () => {}) // coupure normale quand la page s'en va
    return reply.send(flux)
  })

  lit('/pochette/:id', async (req, reply) => {
    const id = idDe(req)
    const t = Number(req.query.t ?? 300)
    if (!TAILLES.includes(t)) throw new Refus('Taille de pochette invalide (96, 300 ou 800).')
    const chemin = join(pochettes, `${id}-${t}.jpg`)
    const entetes = { 'cache-control': 'private, max-age=604800', 'x-content-type-options': 'nosniff', 'content-type': 'image/jpeg' }
    const s = await stat(chemin).catch(() => null)
    if (s && ctx.now() - s.mtimeMs < GARDE_POCHETTE) {
      void touche(chemin, ctx.now())
      return reply.headers(entetes).send(await readFile(chemin))
    }
    let image
    try {
      image = await passeImages(() => jf.image(id, t))
    } catch (e) {
      if (s && !(e instanceof ErreurJellyfin && e.code === 404)) return reply.headers(entetes).send(await readFile(chemin)) // l'ancienne vaut mieux que rien
      throw e
    }
    if (image.type !== 'image/jpeg') throw new ErreurJellyfin('Jellyfin n’a pas envoyé une image.')
    try {
      await ecrire(chemin, image.octets)
      if (++imagesFaites % 200 === 0) void menage(pochettes, POCHETTES_MAX)
    } catch (e) {
      ctx.log(`pochette non gardée : ${e instanceof Error ? e.message : String(e)}`)
    }
    return reply.headers(entetes).send(image.octets)
  })

  ctx.app.post(`${PRE}/melange`, async (req, reply) => {
    try {
      return await melanger(req.body)
    } catch (e) {
      return erreur(reply, e)
    }
  })

  /* ---------- Actions ---------- */

  ctx.hub.onAction('musique', 'aimer', async (data: { id?: unknown; aime?: unknown } | null) => {
    const id = lireId(data?.id)
    if (!id || typeof data?.aime !== 'boolean') throw new Error('Chanson invalide.')
    if (!rep.fiche(id) && !(await itemPiste(id))) throw new Error('Cette chanson n’est pas dans la bibliothèque.')
    await jf.favori(id, data.aime)
    favoris.oublie()
    bassins.oublie()
    accueils.oublie()
    lot4.vieillis()
    return { id, aime: data.aime }
  })

  ctx.hub.onAction('musique', 'joue', async (data: { id?: unknown; source?: unknown; evenement?: unknown; position?: unknown } | null) => {
    const id = lireId(data?.id)
    const evenement = String(data?.evenement)
    const position = Number(data?.position ?? 0)
    if (!id || !['debut', 'fin', 'saut'].includes(evenement) || !Number.isFinite(position) || position < 0) throw new Error('Écoute invalide.')
    const source = await canon(lireSource(data?.source))
    if (evenement === 'debut') return { compte: false }
    const compter = compte(evenement, position)
    if (compter && source.type !== 'liste' && source.type !== 'radio') await sacs.change(cleSac(source), (s) => ({ sac: noter(s, id), rend: null }))
    const f = rep.fiche(id)
    const ligne = { le: ctx.now(), id, titre: f?.titre, artiste: f?.artiste, source, evenement, position: Math.round(position) }
    await appendFile(join(ctx.dataDir, 'historique.jsonl'), `${JSON.stringify(ligne)}\n`)
    if (compter) {
      try {
        await jf.ecoutee(id, new Date(ctx.now()))
        accueils.oublie()
        lot4.vieillis()
      } catch (e) {
        ctx.log(`écoute non notée dans Jellyfin : ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return { compte: compter }
  })

  /* ---------- Lot 4 : l'IA, la radio, le mix, les paroles, la planète ---------- */

  let acquis: Acquis | null = null
  const lot4 = makeLot4({
    ctx, jf, rep, playlists, rng, lit, erreur, piste, claude: d.claude,
    dePistes: deFiches,
    chemin: async (id) => versHote(await cheminDe(id)),
    catalogue: () => acquis?.catalogue ?? null,
  })

  /* ---------- Outils pour l'acquisition ---------- */

  async function parChemin(chemin: string): Promise<Item | null> {
    const c = chemin.normalize('NFC')
    const f = rep.parChemin(c)
    if (f) return itemPiste(f.id)
    const recents = await jf.items({ includeItemTypes: 'Audio', limit: 200, sortBy: 'DateCreated', sortOrder: 'Descending', fields: 'Path', enableTotalRecordCount: 'false' })
    return recents.Items.find((i) => i.Path?.normalize('NFC') === c) ?? null
  }

  return {
    async chercherIci(q) {
      const [pistes, albums, artistes] = await Promise.all([pistesCherchees(q, 0, 30, true), albumsCherches(q, 0, 12), artistesCherches(q, 0, 12)])
      return { pistes: pistes.items, albums: albums.items, artistes: artistes.items }
    },
    async trouver(artiste, titre, duree) {
      if (!rep.pret()) {
        const mot = titre.replace(/\s*[([].*$/, '').trim() || titre
        const r = await jf.items({ includeItemTypes: 'Audio', searchTerm: mot, limit: 200, fields: 'Path' })
        const f = choisir(r.Items.map(ficheDe), artiste, titre, duree)
        return f ? (await deFiches([f]))[0] : null
      }
      const f = rep.trouver(artiste, titre, duree)
      return f ? (await deFiches([f]))[0] : null
    },
    piste,
    brancher(a) {
      acquis = a
      playlists.brancher(a)
    },
    demandePrete: playlists.demandePrete,
    signalerFichier: async (cheminHote) => jf.nouveauFichier(versJellyfin(cheminHote)),
    async attendreFichier(cheminHote, signal) {
      const chemin = versJellyfin(cheminHote)
      const nom = posix.basename(chemin).replace(/\.[^.]+$/, '')
      const fin = ctx.now() + ATTENTE_FICHIER
      let relueLe = 0
      for (let tour = 0; !signal.aborted && ctx.now() < fin; tour++) {
        let i = await parChemin(chemin).catch(() => null)
        if (!i && tour % 3 === 2) {
          // Un fichier garde parfois sa vieille date : il n'est pas dans les derniers arrivés, on le cherche par son titre.
          const titre = nom.split(' - ').at(-1)!.replace(/^\d+[ .-]+/, '')
          const r = await jf.items({ includeItemTypes: 'Audio', searchTerm: titre, limit: 100, fields: 'Path' }).catch(() => null)
          i = r?.Items.find((x) => x.Path?.normalize('NFC') === chemin.normalize('NFC')) ?? null
        }
        if (i && !i.RunTimeTicks && !relueLe) {
          relueLe = ctx.now()
          await jf.relire(i.Id).catch(() => {})
        }
        if (i && (i.RunTimeTicks || ctx.now() - relueLe > ATTENTE_ETIQUETTES)) {
          rep.ajouteItem(i)
          bassins.oublie()
          accueils.oublie()
          return (await enPistes([i]))[0]
        }
        await pause(d.sondage ?? 3000, undefined, { signal }).catch(() => {})
      }
      return null
    },
  }
}

function borne(x: unknown, def: number, min: number, max: number): number {
  const n = Math.floor(Number(x ?? def))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}
