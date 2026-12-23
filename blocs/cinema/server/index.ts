import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import { attrait, choisirThemes, gout, hasard, piger, ressemble, type Ecoute, type Gout } from './gouts.ts'
import { makeSources, type Lecture, type Oeuvre } from './sources.ts'
import { estTouche, makeTele, type TeleConnue, type TeleDeps } from './tele.ts'
import { THEMES, convient, exclu, genresTmdb, themeDe, type Quand, type Theme } from './themes.ts'
import { remplacer, type Faux, type Manque } from './choisir.ts'
import { DETAILS, juger, makeVerifier } from './verifier.ts'
import { age, dateDe, lirePartenaires, sexeDe, vraiRole } from './personnes.ts'
import type { Accueil, Episode, Fiche, FichePersonne, Filtre, Joue, PageCategorie, Partenaires, Personne, Rayon, Sorte, Suivi, Teles, Titre } from './types.ts'

/**
 * Bloc Cinéma : choisir un film ou une série, l'ouvrir sur la télé, en faire venir d'autres. Rien ne joue dans Orbite.
 *
 * - sujet 'cinema:accueil:<tout|film|serie>' (Accueil) : les rayons du moment ; nouveaux matin, après-midi, soir, et avec « Rebrasser »
 * - sujets 'cinema:suivi' (Suivi[]), 'cinema:teles' (Teles), 'cinema:joue' (Joue)
 * - actions 'cinema' : rebrasser, categorie, fiche, episodes, personne, partenaires, chercher, surprise, ajouter, verifier, cacher, remettre, teles, choisir-tele, ouvrir, touche
 * - GET /api/b/cinema/affiche/plex/:id et /affiche/tmdb/:fichier : les affiches, gardées 30 jours
 *
 * Réglages (config.blocs.cinema, hors du dépôt) : plex, seerr, radarr, sonarr (clés) ; plexUrl, seerrUrl, radarrUrl, sonarrUrl ;
 * jamais : titres à ne jamais proposer, ex. ["serie:12345"].
 */
const TTL = 15 * 60_000
const GARDE_AFFICHES = 30 * 86_400_000
const FILTRES: Filtre[] = ['tout', 'film', 'serie']
const CLE = /^(film|serie):(\d{1,9})$/
const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const url = (v: unknown, def: string) => (str(v) ?? def).replace(/\/+$/, '')

type Raison = 'pas-pour-moi' | 'deja-vu'
type Demande = { cle: string; titre: string; quand: number; pret?: number }
type Garde = {
  tirage: number
  moment: string
  vus: Record<string, number>
  themes: Record<string, number>
  caches: Record<string, { raison: Raison; quand: number }>
  demandes: Demande[]
  teles: TeleConnue[]
  tele?: string
  faux: Faux
  /** Jetés, pas encore remplacés : gardés ici pour survivre à un redémarrage. */
  manques: Manque[]
}

const horloge = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
/** Le jour (il commence à 5 h) et la partie du jour, heure du Québec. */
export function momentDe(ms: number): { cle: string; mois: number; annee: number } {
  const p = Object.fromEntries(horloge.formatToParts(new Date(ms - 5 * 3_600_000)).map((x) => [x.type, x.value]))
  const h = Number(p.hour)
  return { cle: `${p.year}-${p.month}-${p.day}-${h < 7 ? 'matin' : h < 12 ? 'aprem' : 'soir'}`, mois: Number(p.month), annee: Number(p.year) }
}

export function register(ctx: BlocContext, deps: Partial<Pick<TeleDeps, 'annonce' | 'reseaux' | 'pas'>> & { attente?: number; pauses?: number[] } = {}) {
  const c = ctx.blocConfig
  const reglages = {
    plex: str(c.plex) ?? '', seerr: str(c.seerr) ?? '', radarr: str(c.radarr) ?? '', sonarr: str(c.sonarr) ?? '',
    plexUrl: url(c.plexUrl, 'http://127.0.0.1:32400'), seerrUrl: url(c.seerrUrl, 'http://127.0.0.1:5055'),
    radarrUrl: url(c.radarrUrl, 'http://127.0.0.1:7878'), sonarrUrl: url(c.sonarrUrl, 'http://127.0.0.1:8989'),
  }
  const pret = !!(reglages.plex && reglages.seerr)
  const jamais = new Set(Array.isArray(c.jamais) ? c.jamais.map(String) : [])
  const src = makeSources(reglages, ctx.fetch, deps.pauses)
  const tele = makeTele({ fetch: ctx.fetch, sources: src, ...deps })
  const affiches = join(ctx.dataDir, 'affiches')
  mkdirSync(affiches, { recursive: true })

  /* ---------- Ce qu'on retient ---------- */
  const fichier = join(ctx.dataDir, 'etat.json')
  const garde: Garde = { tirage: 0, moment: '', vus: {}, themes: {}, caches: {}, demandes: [], teles: [], faux: { ids: [], noms: [] }, manques: [] }
  try {
    Object.assign(garde, JSON.parse(readFileSync(fichier, 'utf8')))
  } catch { /* premier démarrage */ }
  const sauver = () => {
    writeFileSync(`${fichier}.part`, JSON.stringify(garde), { mode: 0o600 })
    renameSync(`${fichier}.part`, fichier)
  }

  /* ---------- La bibliothèque et le goût ---------- */
  type Biblio = { at: number; oeuvres: Map<string, Oeuvre>; parPlex: Map<string, Oeuvre>; lectures: Lecture[]; go: Gout; rarete: (m: string) => number; notes: string[] }
  let biblio: Biblio | null = null
  let enCours: Promise<Biblio> | null = null

  function calculer(oeuvres: Oeuvre[], lectures: Lecture[], notes: string[]): Biblio {
    const parPlex = new Map(oeuvres.filter((o) => o.plex).map((o) => [o.plex!, o]))
    const parCle = new Map(oeuvres.map((o) => [o.cle, o]))
    const ecoutes = new Map<string, Ecoute>()
    for (const l of lectures) {
      const o = parPlex.get(l.plex)
      if (!o) continue
      const e = ecoutes.get(o.cle)
      if (e) { e.fois++; e.quand = Math.max(e.quand, l.quand) } else ecoutes.set(o.cle, { sujet: o, quand: l.quand, fois: 1 })
    }
    for (const [cle, x] of Object.entries(garde.caches)) {
      const o = parCle.get(cle)
      if (o && x.raison === 'pas-pour-moi') ecoutes.set(`non:${cle}`, { sujet: o, quand: x.quand, fois: 1, contre: true })
    }
    const freq = new Map<string, number>()
    for (const o of oeuvres) for (const m of o.mots) freq.set(m, (freq.get(m) ?? 0) + 1)
    return {
      at: ctx.now(), oeuvres: parCle, parPlex, lectures, notes,
      go: gout([...ecoutes.values()], oeuvres.filter((o) => o.plex), ctx.now()),
      rarete: (m) => Math.min(3, Math.log(1 + oeuvres.length / ((freq.get(m) ?? 0) + 1)) / 2),
    }
  }
  function charger(force = false): Promise<Biblio> {
    if (!force && biblio && ctx.now() - biblio.at < TTL) return Promise.resolve(biblio)
    enCours ??= Promise.all([src.bibliotheque(), src.historique()])
      .then(([b, h]) => (biblio = calculer(b.oeuvres, h, b.notes)))
      .finally(() => { enCours = null })
    return enCours
  }

  const permis = (cle: string) => !jamais.has(cle) && !garde.caches[cle]
  const quand = (): Quand => ({ ...momentDe(ctx.now()), maintenant: ctx.now() })
  const demandee = (cle: string) => garde.demandes.some((d) => d.cle === cle && !d.pret)

  function titreDe(o: Oeuvre): Titre {
    return {
      cle: o.cle, sorte: o.sorte, tmdb: o.tmdb, titre: o.titre, annee: o.annee, note: o.note, duree: o.duree, chezToi: !!o.plex,
      affiche: o.plex ? `/api/b/cinema/affiche/plex/${o.plex}?v=${o.vignette ?? 0}` : o.tmdbAffiche ? `/api/b/cinema/affiche/tmdb/${o.tmdbAffiche}` : undefined,
      ...(!o.plex && (o.suivi || demandee(o.cle)) ? { demande: true } : {}),
      ...(o.avance ? { avance: o.avance } : {}),
    }
  }
  /** Un résultat de Seerr. S'il est déjà dans Plex, c'est la version de la maison qu'on montre. */
  function titreTmdb(x: any, b: Biblio, defaut?: Sorte): Titre | null {
    const type = x?.mediaType ?? (defaut === 'serie' ? 'tv' : defaut === 'film' ? 'movie' : undefined)
    if (!x?.id || x.adult || (type !== 'movie' && type !== 'tv')) return null
    const sorte: Sorte = type === 'tv' ? 'serie' : 'film'
    const cle = `${sorte}:${x.id}`
    const o = b.oeuvres.get(cle)
    if (o?.plex) return titreDe(o)
    const image = String(x.posterPath ?? '').replace(/^\//, '')
    const statut = x.mediaInfo?.status
    return {
      cle, sorte, tmdb: x.id, titre: x.title ?? x.name, annee: Number(String(x.releaseDate ?? x.firstAirDate ?? '').slice(0, 4)) || undefined,
      note: x.voteAverage ? Math.round(x.voteAverage * 10) / 10 : undefined, chezToi: false,
      ...(image ? { affiche: `/api/b/cinema/affiche/tmdb/${image}` } : {}),
      ...(o?.suivi || demandee(cle) || statut === 2 || statut === 3 ? { demande: true } : {}),
    }
  }

  /* ---------- Les rayons ---------- */
  /** Plus un titre a été montré récemment, moins il a de chances de revenir. */
  const usure = (table: Record<string, number>) => (id: string) => {
    const t = table[id]
    if (t === undefined || t >= garde.tirage) return 1
    return [0.05, 0.2, 0.45, 0.7][garde.tirage - t - 1] ?? 1
  }
  function tourner(force = false) {
    const m = momentDe(ctx.now()).cle
    if (!force && garde.moment === m && garde.tirage) return
    garde.moment = m
    garde.tirage++
    for (const t of [garde.vus, garde.themes]) for (const [k, v] of Object.entries(t)) if (v < garde.tirage - 6) delete t[k]
    pages.clear()
    sauver()
  }

  async function decouvrir(t: Theme, sorte: Sorte, b: Biblio, r: () => number): Promise<Titre[]> {
    const ids = genresTmdb(t, sorte)
    if (!ids) return []
    const chemin = (page: number) => `/discover/${sorte === 'film' ? 'movies' : 'tv'}?${new URLSearchParams({ genre: ids.join(','), voteCountGte: sorte === 'film' ? '400' : '150', voteCountLte: '1000000', voteAverageGte: '6.3', voteAverageLte: '10', page: String(page) })}`
    const un = await src.seerr(chemin(1))
    const pages = Math.min(un.totalPages ?? 1, 12)
    const page = 1 + Math.floor(r() * pages)
    const l = page === 1 ? un.results : [...((await src.seerr(chemin(page))).results ?? []), ...(un.results ?? []).slice(0, 6)]
    return (l ?? [])
      .filter((x: any) => !exclu(t, sorte, x.genreIds ?? []))
      .map((x: any) => titreTmdb({ ...x, mediaType: sorte === 'film' ? 'movie' : 'tv' }, b))
      .filter((x: Titre | null): x is Titre => !!x && !x.chezToi && !x.demande && permis(x.cle))
  }

  type Page = { tirage: number; at: number; valeur: Accueil }
  const pages = new Map<Filtre, Page>()

  async function accueil(filtre: Filtre): Promise<Accueil> {
    if (!pret) return { etat: 'sans-cle' }
    let b: Biblio
    try {
      b = await charger()
    } catch (e) {
      return { etat: 'erreur', message: e instanceof Error ? e.message : String(e) }
    }
    tourner()
    const deja = pages.get(filtre)
    if (deja && deja.at === b.at) return deja.valeur

    const r = hasard(`${garde.moment}-${garde.tirage}-${filtre}`)
    const q = quand()
    const bon = (o: Oeuvre) => filtre === 'tout' || o.sorte === filtre
    const chez = [...b.oeuvres.values()].filter((o) => o.plex && bon(o))
    const neufs = chez.filter((o) => !o.vu && !o.avance && permis(o.cle))
    const poids = (o: Oeuvre) => attrait(o, b.go) ** 2 * usure(garde.vus)(o.cle)
    const pris = new Set<string>()
    const prendre = (l: Titre[], n: number) => l.filter((t) => !pris.has(t.cle)).slice(0, n).map((t) => (pris.add(t.cle), t))
    const rayons: Rayon[] = []

    const reprendre = await src.plex('/library/onDeck').then((d) =>
      (d.Metadata ?? []).flatMap((x: any) => {
        const o = b.parPlex.get(String(x.type === 'episode' ? (x.grandparentKey ?? '').split('/').pop() : x.ratingKey))
        if (!o || !bon(o)) return []
        return [{ ...titreDe(o), avance: x.viewOffset && x.duration ? x.viewOffset / x.duration : undefined, ...(x.type === 'episode' ? { episode: `S${x.parentIndex} É${x.index}` } : {}) }]
      }), () => []) as Titre[]
    reprendre.forEach((t) => pris.add(t.cle))

    // « Parce que tu as regardé… » : un titre récent au hasard, pas toujours le dernier.
    const recents = [...new Set(b.lectures.map((l) => b.parPlex.get(l.plex)).filter((o): o is Oeuvre => !!o && bon(o) && !garde.caches[o.cle]))].slice(0, 14)
    const modeles = piger(recents, (o) => 1 / (2 + recents.indexOf(o)), 3, r)
    if (modeles[0]) {
      const a = modeles[0]
      const proches = neufs.map((o) => ({ o, s: ressemble(a, o, b.rarete) })).filter((x) => x.s > 1.2).sort((x, y) => y.s - x.s).slice(0, 40)
      const l = prendre(piger(proches, (x) => x.s ** 2 * usure(garde.vus)(x.o.cle), 16, r).map((x) => titreDe(x.o)), 16)
      if (l.length >= 5) rayons.push({ id: 'proche', nom: `Parce que tu as regardé ${a.titre}`, ou: 'chez-toi', titres: l })
    }
    const themes = choisirThemes(neufs, b.go, q, 7, r, usure(garde.themes))
    for (const t of themes) {
      const l = prendre(piger(neufs.filter((o) => convient(t, o, q)), poids, 60, r).map(titreDe), 16)
      if (l.length >= 4) rayons.push({ id: t.id, nom: t.nom, ou: 'chez-toi', theme: t.id, titres: l })
    }

    const offertes = THEMES.map((t) => ({ t, l: chez.filter((o) => convient(t, o, q)) })).filter((x) => x.l.length >= (x.t.fixe ? 1 : 6))
    const fixes = offertes.filter((x) => x.t.fixe)
    const autres = piger(offertes.filter((x) => !x.t.fixe), (x) => usure(garde.themes)(x.t.id) * (x.t.mois ? 6 : 1), 8, r)
    const categories = [...fixes, ...autres].map(({ t, l }) => ({ id: t.id, nom: t.nom, nb: l.length }))

    for (const t of [...rayons.flatMap((x) => x.titres)]) garde.vus[t.cle] = garde.tirage
    for (const t of [...themes, ...autres.map((x) => x.t)]) garde.themes[t.id] = garde.tirage
    sauver()

    const base: Accueil & { etat: 'ok' } = { etat: 'ok', tirage: garde.tirage, reprendre, rayons, categories, cherche: true, ...(b.notes.length ? { note: `${b.notes.join(', ')} : il en manque peut-être.` } : {}) }
    const page: Page = { tirage: garde.tirage, at: b.at, valeur: base }
    pages.set(filtre, page)
    void completer(filtre, page, base, b, modeles, themes, r, pris).catch((e) => ctx.log(`découvertes : ${e instanceof Error ? e.message : e}`))
    return base
  }

  /** Les rayons « à découvrir » viennent d'Internet : ils se glissent dans la page dès qu'ils arrivent. */
  async function completer(filtre: Filtre, page: Page, base: Accueil & { etat: 'ok' }, b: Biblio, modeles: Oeuvre[], themes: Theme[], r: () => number, pris: Set<string>) {
    const graines = modeles.slice(-2)
    const parGenre = piger(THEMES.filter((t) => t.genres && !t.mois && !themes.includes(t)), (t) => usure(garde.themes)(t.id) * Math.max(0.1, 0.5 + t.genres!.reduce((a, g) => a + (b.go.genres.get(g) ?? 0), 0) / t.genres!.length), 3, r)
    const sorteDe = (i: number): Sorte => (filtre === 'tout' ? (i % 3 === 2 ? 'serie' : 'film') : filtre)
    const tirs = parGenre.map((t, i) => ({ t, sorte: sorteDe(i), r: hasard(`${garde.tirage}-${t.id}-${filtre}`) }))
    const vide = () => [] as Titre[]
    const [reco, genres] = await Promise.all([
      Promise.all(graines.map((o) => src.seerr(`/${o.sorte === 'film' ? 'movie' : 'tv'}/${o.tmdb}/recommendations?language=fr&page=1`)
        .then((j) => ((j.results ?? []) as any[]).map((x) => titreTmdb(x, b, o.sorte)).filter((x): x is Titre => !!x && !x.chezToi && !x.demande && permis(x.cle)), vide))),
      Promise.all(tirs.map((x) => decouvrir(x.t, x.sorte, b, x.r).catch(vide))),
    ])
    if (pages.get(filtre) !== page) return
    const finir = (l: Titre[]) => {
      const out = piger(l.filter((t) => !pris.has(t.cle)), (t) => (t.note ?? 5) * usure(garde.vus)(t.cle), 16, r)
      out.forEach((t) => { pris.add(t.cle); garde.vus[t.cle] = garde.tirage })
      return out
    }
    const neufs: Rayon[] = []
    reco.forEach((l, i) => { const t = finir(l); if (t.length >= 4) neufs.push({ id: `reco-${i}`, nom: `Si tu as aimé ${graines[i].titre}`, ou: 'decouvrir', titres: t }) })
    genres.forEach((l, i) => { const t = finir(l); if (t.length >= 4) neufs.push({ id: `net-${tirs[i].t.id}`, nom: tirs[i].t.nom, raison: tirs[i].sorte === 'serie' ? 'séries' : 'films', ou: 'decouvrir', theme: tirs[i].t.id, titres: t }) })
    // Un rayon à découvrir après chaque deux rayons de la maison.
    const rayons: Rayon[] = []
    base.rayons.forEach((x, i) => { rayons.push(x); if (i % 2 === 1 && neufs.length) rayons.push(neufs.shift()!) })
    page.valeur = { ...base, rayons: [...rayons, ...neufs], cherche: false }
    sauver()
    ctx.hub.publish(`cinema:accueil:${filtre}`, page.valeur)
  }

  ctx.hub.provide('cinema:accueil', (topic) => {
    const f = topic.split(':')[2] as Filtre
    return FILTRES.includes(f) ? accueil(f) : null
  })
  const republier = () => { for (const f of FILTRES) if (ctx.hub.watched(`cinema:accueil:${f}`)) void accueil(f).then((v) => ctx.hub.publish(`cinema:accueil:${f}`, v)) }

  const exige = (data: any): { cle: string; sorte: Sorte; tmdb: number } => {
    const m = CLE.exec(String(data?.cle ?? ''))
    if (!m) throw new Error('Titre inconnu.')
    return { cle: m[0], sorte: m[1] as Sorte, tmdb: Number(m[2]) }
  }
  const action = (nom: string, fn: (data: any) => unknown) => ctx.hub.onAction('cinema', nom, (data) => {
    if (!pret) throw new Error('Il manque les clés de Plex et de Seerr.')
    return fn(data)
  })

  action('rebrasser', async () => {
    await charger()
    tourner(true)
    republier()
  })

  action('categorie', async (data): Promise<PageCategorie> => {
    const t = themeDe(String(data?.id ?? ''))
    if (!t) throw new Error('Catégorie inconnue.')
    const filtre: Filtre = FILTRES.includes(data?.filtre) ? data.filtre : 'tout'
    const b = await charger()
    const r = hasard(`${t.id}-${filtre}-${garde.tirage}-${Number(data?.tour) || 0}`)
    const q = quand()
    const l = [...b.oeuvres.values()].filter((o) => o.plex && permis(o.cle) && (filtre === 'tout' || o.sorte === filtre) && convient(t, o, q))
    const sortes: Sorte[] = filtre === 'tout' ? ['film', 'serie'] : [filtre]
    const net = (await Promise.all(sortes.map((s) => decouvrir(t, s, b, r).catch(() => [])))).flat()
    return {
      id: t.id, nom: t.nom,
      // Les jamais vus d'abord ; tout y est, l'ordre change à chaque fois.
      chezToi: piger(l, (o) => attrait(o, b.go) ** 2 * (o.vu ? 0.02 : 1), l.length, r).slice(0, 400).map(titreDe),
      decouvrir: piger(net, (x) => x.note ?? 5, 30, r),
    }
  })

  action('surprise', async (data): Promise<Titre> => {
    const b = await charger()
    const filtre: Filtre = FILTRES.includes(data?.filtre) ? data.filtre : 'tout'
    const l = [...b.oeuvres.values()].filter((o) => o.plex && !o.vu && permis(o.cle) && (o.note ?? 7) >= 6 && (filtre === 'tout' || o.sorte === filtre) && o.cle !== data?.sauf)
    const [x] = piger(l, (o) => attrait(o, b.go) ** 2 * usure(garde.vus)(o.cle), 1, Math.random)
    if (!x) throw new Error('Rien de nouveau à proposer.')
    return titreDe(x)
  })

  action('chercher', async (data): Promise<Titre[]> => {
    const mot = String(data?.q ?? '').trim().slice(0, 80)
    if (mot.length < 2) return []
    const b = await charger()
    const plat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    const ici = [...b.oeuvres.values()].filter((o) => o.plex && plat(o.titre).includes(plat(mot))).sort((x, y) => plat(x.titre).indexOf(plat(mot)) - plat(y.titre).indexOf(plat(mot))).slice(0, 20).map(titreDe)
    const net = await src.seerr(`/search?query=${encodeURIComponent(mot)}&language=fr&page=1`).then((j) => (j.results ?? []) as any[], (e) => { if (!ici.length) throw e; return [] })
    const vus = new Set(ici.map((t) => t.cle))
    return [...ici, ...net.map((x) => titreTmdb(x, b)).filter((t): t is Titre => !!t && !vus.has(t.cle) && !jamais.has(t.cle))]
  })

  const image = (p: unknown) => {
    const f = /([A-Za-z0-9_-]{8,60}\.(?:jpg|png|webp))$/.exec(String(p ?? '').split('/').pop()!)?.[1]
    return f ? `/api/b/cinema/affiche/tmdb/${f}` : undefined
  }
  const personneDe = (x: any): Personne | null => {
    if (!x?.id || !x.name) return null
    const photo = image(x.profilePath ?? x.profile_path)
    const role = str(x.character)
    return { id: x.id, nom: x.name, ...(photo ? { photo } : {}), ...(role ? { role } : {}) }
  }
  const bandeDe = (x: any, sansDoublage = false): { key: string; name: string } | undefined => {
    const l = ((x?.relatedVideos ?? []) as any[]).filter((y) => y.site === 'YouTube' && /^[\w-]{6,20}$/.test(y.key) && !(sansDoublage && /\b(dubbed|dub)\b/i.test(y.name)))
    // La bande-annonce officielle ordinaire, avant les montages spéciaux ou d'un autre pays.
    const officielle = (y: any) => (/officiel|official/i.test(y.name) ? 1 : 0) - (/b&w|black (and|&) white|australian|\buk\b|red band|imax|35mm|re-?release|anniversary/i.test(y.name) ? 2 : 0)
    return l.filter((y) => y.type === 'Trailer').sort((a, b) => officielle(b) - officielle(a))[0] ?? l.find((y) => y.type === 'Teaser')
  }
  const exigePersonne = (data: any): number => {
    if (!Number.isInteger(data?.id) || data.id < 1 || data.id > 999_999_999) throw new Error('Personne inconnue.')
    return data.id
  }

  action('personne', async (data): Promise<FichePersonne> => {
    const id = exigePersonne(data)
    const [b, p, c] = await Promise.all([charger(), src.seerr(`/person/${id}?language=fr`), src.seerr(`/person/${id}/combined_credits?language=fr`).catch(() => null)])
    let bio = str(p.biography)
    const anglaise = bio ? undefined : str((await src.seerr(`/person/${id}?language=en`).catch(() => null))?.biography)
    bio ??= anglaise
    const roles = ((c?.cast ?? []) as any[]).filter(vraiRole)
    const derriere = ((c?.crew ?? []) as any[]).filter((x) => x.job === 'Director' || x.job === 'Creator')
    const titres = new Map<string, Titre>()
    for (const x of [...roles, ...derriere].sort((x, y) => (y.voteCount ?? 0) - (x.voteCount ?? 0))) {
      const t = titreTmdb(x, b)
      if (t && !jamais.has(t.cle) && !titres.has(t.cle)) titres.set(t.cle, t)
    }
    const naissance = dateDe(p.birthday)
    const deces = dateDe(p.deathday)
    return {
      id, nom: p.name, photo: image(p.profilePath), bio: bio ?? '', ...(anglaise ? { bioAnglaise: true as const } : {}),
      sexe: sexeDe(p.gender), naissance, deces, lieu: str(p.placeOfBirth),
      ...(naissance ? { age: age(naissance, deces, ctx.now()) } : {}),
      titres: [...titres.values()], ...(c ? {} : { sansTitres: true as const }),
    }
  })

  action('episodes', async (data): Promise<Episode[]> => {
    const { cle, sorte, tmdb } = exige(data)
    const n = data?.saison
    if (sorte !== 'serie' || !Number.isInteger(n) || n < 0 || n > 999) throw new Error('Saison inconnue.')
    const o = (await charger()).oeuvres.get(cle)
    const [fr, plex] = await Promise.all([
      src.seerr(`/tv/${tmdb}/season/${n}?language=fr`).catch((e) => { if (!o?.plex) throw e; return null }),
      o?.plex ? src.plex(`/library/metadata/${o.plex}/allLeaves`).then((c) => ((c.Metadata ?? []) as any[]).filter((x) => x.parentIndex === n), () => []) : [],
    ])
    const banal = (t: unknown) => !t || /^[ée]pisode \d+$/i.test(String(t).trim())
    const net = (fr?.episodes ?? []) as any[]
    // Pas traduit : l'anglais vaut mieux que rien.
    const en = net.some((x) => !x.overview || banal(x.name)) ? (((await src.seerr(`/tv/${tmdb}/season/${n}?language=en`).catch(() => null))?.episodes ?? []) as any[]) : []
    const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date(ctx.now()))
    const numeros = [...new Set<number>([...net.map((x) => x.episodeNumber), ...plex.map((x) => x.index)])].filter(Number.isInteger).sort((a, b) => a - b)
    return numeros.map((numero) => {
      const f = net.find((x) => x.episodeNumber === numero)
      const e = en.find((x) => x.episodeNumber === numero)
      const p = plex.find((x) => x.index === numero)
      const date = dateDe(f?.airDate ?? p?.originallyAvailableAt)
      return {
        numero, titre: [f?.name, e?.name, p?.title].find((x) => !banal(x)) ?? `Épisode ${numero}`, resume: str(f?.overview) ?? str(e?.overview) ?? str(p?.summary) ?? '',
        image: image(f?.stillPath), date, ...(date && date > auj ? { aVenir: true as const } : {}),
        note: f?.voteAverage ? Math.round(f.voteAverage * 10) / 10 : undefined, duree: p?.duration ? Math.round(p.duration / 60_000) : undefined, ici: !!p,
        ...(p?.viewCount ? { vu: true as const } : {}), ...(p?.viewOffset && p.duration ? { avance: p.viewOffset / p.duration } : {}),
      }
    })
  })

  const couples = new Map<number, { at: number; v: Partenaires }>()
  action('partenaires', async (data): Promise<Partenaires> => {
    const id = exigePersonne(data)
    const deja = couples.get(id)
    if (deja && ctx.now() - deja.at < 86_400_000) return deja.v
    const p = await src.seerr(`/person/${id}?language=fr`)
    const v = await lirePartenaires(ctx.fetch, id, p.imdbId, !!p.deathday)
    if (couples.size >= 300) couples.delete(couples.keys().next().value!)
    couples.set(id, { at: ctx.now(), v })
    return v
  })

  action('fiche', async (data): Promise<Fiche> => {
    const { cle, sorte, tmdb } = exige(data)
    const b = await charger()
    const o = b.oeuvres.get(cle)
    const chemin = `/${sorte === 'film' ? 'movie' : 'tv'}/${tmdb}?language=`
    const [d, en] = await Promise.all([src.seerr(`${chemin}fr`).catch((e) => { if (!o) throw e; return null }), src.seerr(`${chemin}en`).catch(() => null)])
    const base: Titre = o?.plex ? titreDe(o) : (titreTmdb({ ...d, id: tmdb }, b, sorte) ?? titreDe(o!))
    // Bande-annonce : en français si le titre est tourné en français ; sinon en anglais (jamais doublée), puis dans sa langue.
    const langue = str(d?.originalLanguage ?? en?.originalLanguage)
    let v = langue === 'fr' ? bandeDe(d) : bandeDe(en, langue !== 'en')
    if (!v && langue && /^[a-z]{2}$/.test(langue) && langue !== 'fr' && langue !== 'en') v = bandeDe(await src.seerr(chemin + langue).catch(() => null), true)
    v ??= bandeDe(en) ?? bandeDe(d)
    const etats = new Map<number, number>((d?.mediaInfo?.seasons ?? []).map((s: any) => [s.seasonNumber, s.status]))
    for (const q of d?.mediaInfo?.requests ?? []) if (q.status !== 3) for (const s of q.seasons ?? []) if (!etats.has(s.seasonNumber)) etats.set(s.seasonNumber, 3)
    // Pour ce qui est déjà là, Plex a le dernier mot.
    const ici = sorte === 'serie' && o?.plex ? await src.plex(`/library/metadata/${o.plex}/children`).catch(() => null) : null
    for (const s of d?.seasons ?? []) {
      const n = (ici?.Metadata ?? []).find((x: any) => x.index === s.seasonNumber)?.leafCount ?? 0
      if (n) etats.set(s.seasonNumber, n >= (s.episodeCount ?? 0) ? 5 : 4)
    }
    const semblables = o ? [...b.oeuvres.values()].filter((x) => x.plex && x.cle !== cle && permis(x.cle)).map((x) => ({ x, s: ressemble(o, x, b.rarete) })).filter((x) => x.s > 1.2).sort((x, y) => y.s - x.s).slice(0, 12).map((x) => titreDe(x.x)) : []
    return {
      ...base,
      titre: d?.title ?? d?.name ?? base.titre,
      duree: d?.runtime || base.duree,
      resume: str(d?.overview) ?? '', slogan: str(d?.tagline),
      genres: (d?.genres ?? []).map((g: any) => g.name),
      avec: (d?.credits?.cast ?? []).slice(0, 20).map(personneDe).filter(Boolean),
      de: (sorte === 'film' ? (d?.credits?.crew ?? []).filter((x: any) => x.job === 'Director') : (d?.createdBy ?? [])).slice(0, 3).map(personneDe).filter(Boolean),
      ...(v ? { bande: { cle: v.key, nom: v.name } } : o?.bande && /^[\w-]{6,20}$/.test(o.bande) ? { bande: { cle: o.bande, nom: 'Bande-annonce' } } : {}),
      ...(sorte === 'serie' && d ? {
        saisons: (d.seasons ?? []).filter((s: any) => s.seasonNumber > 0).map((s: any) => {
          const e = etats.get(s.seasonNumber)
          return { numero: s.seasonNumber, nom: s.name || `Saison ${s.seasonNumber}`, episodes: s.episodeCount ?? 0, etat: e === 5 ? 'ici' : e === 4 ? 'partiel' : e === 2 || e === 3 ? 'demandee' : 'non' }
        }),
      } : {}),
      semblables,
    }
  })

  action('cacher', async (data) => {
    const { cle } = exige(data)
    garde.caches[cle] = { raison: data?.raison === 'deja-vu' ? 'deja-vu' : 'pas-pour-moi', quand: ctx.now() }
    sauver()
    retirer(cle)
  })
  action('remettre', async (data) => {
    delete garde.caches[exige(data).cle]
    sauver()
  })
  /** Retire un titre des pages montrées, sans tout rebrasser. */
  function retirer(cle: string) {
    for (const [f, p] of pages) {
      if (p.valeur.etat !== 'ok') continue
      p.valeur = { ...p.valeur, rayons: p.valeur.rayons.map((x) => ({ ...x, titres: x.titres.filter((t) => t.cle !== cle) })) }
      ctx.hub.publish(`cinema:accueil:${f}`, p.valeur)
    }
  }

  /* ---------- Faire venir ---------- */
  const enTrain = new Set<string>()
  action('ajouter', async (data) => {
    const { cle, sorte, tmdb } = exige(data)
    if (jamais.has(cle)) throw new Error('Ce titre est dans ta liste « jamais ».')
    if (enTrain.has(cle)) throw new Error('Déjà en train de le demander.')
    enTrain.add(cle)
    try {
      const saisons = Array.isArray(data?.saisons) ? [...new Set(data.saisons.map(Number))].filter((n: any) => Number.isInteger(n) && n > 0 && n < 200) : []
      if (sorte === 'serie' && !saisons.length) throw new Error('Choisis au moins une saison.')
      await src.seerr('/request', { method: 'POST', body: JSON.stringify(sorte === 'film' ? { mediaType: 'movie', mediaId: tmdb } : { mediaType: 'tv', mediaId: tmdb, seasons: saisons }) })
      const titre = str(data?.titre)?.slice(0, 120) ?? 'Ce titre'
      garde.demandes = [{ cle, titre, quand: ctx.now() }, ...garde.demandes.filter((d) => d.cle !== cle)].slice(0, 60)
      sauver()
      retirer(cle)
      void suivre()
    } finally {
      enTrain.delete(cle)
    }
  })

  let suivi: Suivi[] = []
  let suit: Promise<void> | null = null
  const suivre = () => (suit ??= lireSuivi().catch((e) => ctx.log(`suivi : ${e instanceof Error ? e.message : e}`)).finally(() => { suit = null }))
  async function lireSuivi() {
    const [qf, qs, films, series] = await Promise.all([
      src.radarr('/queue?pageSize=200'), src.sonarr('/queue?pageSize=500'), src.radarr('/movie'), src.sonarr('/series'),
    ])
    const file = new Map<string, { taille: number; reste: number; bloque?: string; titre: string }>()
    const range = (l: any[], id: string, titres: Map<number, any>, sorte: Sorte) => {
      for (const x of l) {
        const t = titres.get(x[id])
        if (!t?.tmdbId) continue
        const cle = `${sorte}:${t.tmdbId}`
        const e: { taille: number; reste: number; bloque?: string; titre: string } = file.get(cle) ?? { taille: 0, reste: 0, titre: t.title }
        e.taille += x.size ?? 0
        e.reste += x.sizeleft ?? 0
        const j = juger(x, ctx.now(), garde.faux)
        if (j !== 'attendre') e.bloque ??= DETAILS[j]
        file.set(cle, e)
      }
    }
    range(qf.records ?? [], 'movieId', new Map(films.map((x: any) => [x.id, x])), 'film')
    range(qs.records ?? [], 'seriesId', new Map(series.map((x: any) => [x.id, x])), 'serie')
    const film = new Map<string, any>(films.map((x: any) => [`film:${x.tmdbId}`, x]))
    const serie = new Map<string, any>(series.map((x: any) => [`serie:${x.tmdbId}`, x]))

    const out: Suivi[] = []
    let change = false
    let arrive = false
    for (const d of garde.demandes) {
      const x = film.get(d.cle) ?? serie.get(d.cle)
      const f = file.get(d.cle)
      const s = x?.statistics
      // Une série déjà commencée : prête quand il ne manque plus d'épisode sorti.
      const la = d.cle.startsWith('film') ? !!x?.hasFile : !!s && s.episodeCount > 0 && s.episodeFileCount >= s.episodeCount
      if (la && !f && !d.pret) {
        d.pret = ctx.now()
        change = arrive = true
        ctx.notify({ title: 'Prêt à regarder', body: d.titre, href: `#/s/cinema/${d.cle.replace(':', '/')}`, tag: `cinema:${d.cle}` })
      }
      if (d.pret) { if (ctx.now() - d.pret < 3 * 86_400_000) out.push({ cle: d.cle, titre: d.titre, mien: true, etat: 'pret' }); continue }
      if (f) out.push({ cle: d.cle, titre: d.titre, mien: true, etat: f.bloque ? 'bloque' : 'telecharge', ...(f.taille ? { part: 1 - f.reste / f.taille } : {}), ...(f.bloque ? { detail: f.bloque } : {}) })
      else if (x && d.cle.startsWith('film') && !x.isAvailable) out.push({ cle: d.cle, titre: d.titre, mien: true, etat: 'pas-sorti' })
      else out.push({ cle: d.cle, titre: d.titre, mien: true, etat: 'cherche', ...(s?.episodeCount ? { detail: `${s.episodeFileCount} épisodes sur ${s.episodeCount}` } : ctx.now() - d.quand > 86_400_000 ? { detail: 'Rien trouvé encore, ça continue de chercher.' } : {}) })
    }
    for (const [cle, f] of file) if (!garde.demandes.some((d) => d.cle === cle && !d.pret)) out.push({ cle, titre: f.titre, etat: f.bloque ? 'bloque' : 'telecharge', ...(f.taille ? { part: 1 - f.reste / f.taille } : {}), ...(f.bloque ? { detail: f.bloque } : {}) })
    const libres = garde.manques.filter((m) => !recherches.has(m))
    if (libres.length) {
      // Arrivé ou reparti autrement (Sonarr surveille aussi de son côté) : plus rien à chercher.
      const eps = libres.filter((m) => m.appli === 'sonarr')
      const la = new Set<unknown>(eps.length ? ((await src.sonarr(`/episode?${eps.map((m) => `episodeIds=${m.id}`).join('&')}`).catch(() => [])) as any[]).filter((e) => e.hasFile).map((e) => e.id) : [])
      const fini = (m: Manque) => (m.appli === 'radarr'
        ? films.some((x: any) => x.id === m.id && x.hasFile) || (qf.records ?? []).some((x: any) => x.movieId === m.id)
        : la.has(m.id) || (qs.records ?? []).some((x: any) => x.episodeId === m.id))
      const reste = garde.manques.filter((m) => recherches.has(m) || !fini(m))
      if (reste.length !== garde.manques.length) { garde.manques = reste; change = true }
    }
    for (const m of garde.manques) {
      const x = (m.appli === 'radarr' ? films : series).find((y: any) => y.id === m.cible)
      if (!x?.tmdbId) continue
      const cle = `${m.appli === 'radarr' ? 'film' : 'serie'}:${x.tmdbId}`
      let e = out.find((s) => s.cle === cle && s.etat !== 'pret')
      if (!e) out.push(e = { cle, titre: x.title, etat: 'cherche' })
      if (e.etat === 'bloque') continue
      const actif = recherches.has(m)
      if (!actif) e.etat = 'bloque'
      e.detail = `${m.quoi ? `${m.quoi} : ` : ''}${actif ? 'je compare les versions.' : m.raison ?? 'La recherche a été interrompue.'}`
    }
    if (change) sauver()
    suivi = out
    ctx.hub.publish('cinema:suivi', suivi)
    if (arrive) await charger(true).then(republier, () => {})
  }
  const recherches = new Set<Manque>()
  const attente: Manque[] = []
  let ouvriers = 0
  const chercherMieux = (l: Manque[]) => {
    for (const m of l) {
      const deja = garde.manques.find((x) => x.appli === m.appli && x.id === m.id)
      if (deja && recherches.has(deja)) continue
      garde.manques = [...garde.manques.filter((x) => x !== deja), m]
      recherches.add(m)
      attente.push(m)
    }
    sauver()
  }
  // Deux recherches à la fois : chacune interroge déjà tous les sites.
  const avancer = () => { while (ouvriers < 2 && attente.length) { ouvriers++; void ouvrier().finally(() => { ouvriers--; avancer() }) } }
  async function ouvrier() {
    const m = attente.shift()!
    try {
      if (await remplacer(src, m, garde.faux, ctx.now, deps.attente ?? 5000)) garde.manques = garde.manques.filter((x) => x !== m)
      else m.raison = 'pas de bonne version pour l’instant.'
    } catch (e) {
      m.raison = 'la recherche a raté.'
      ctx.log(`remplacer : ${e instanceof Error ? e.message : e}`)
    }
    recherches.delete(m)
    sauver()
    await suit
    await suivre()
  }
  const verifier = makeVerifier(src, ctx.now, garde.faux, chercherMieux)
  let verifie = false
  action('verifier', async (data) => {
    const un = data?.cle === undefined ? null : exige(data)
    if (verifie) throw new Error('Une vérification est déjà en cours.')
    verifie = true
    try {
      let id: number | undefined
      if (un) {
        id = ((await src[un.sorte === 'film' ? 'radarr' : 'sonarr'](un.sorte === 'film' ? '/movie' : '/series')) as any[]).find((x) => x.tmdbId === un.tmdb)?.id
        if (id === undefined) throw new Error('Ce titre n’est plus dans la file.')
      }
      const appliDe = un?.sorte === 'film' ? 'radarr' : 'sonarr'
      const avant = garde.manques.filter((m) => !recherches.has(m) && (!un || (m.appli === appliDe && m.cible === id)))
      const v = await verifier((appli, x) => !un || (appli === appliDe && (un.sorte === 'film' ? x.movieId : x.seriesId) === id))
      const encore = avant.filter((m) => garde.manques.includes(m))
      chercherMieux(encore)
      v.relances = encore.length
      return v
    } finally {
      verifie = false
      sauver()
      avancer()
      // Une lecture déjà partie montrerait l'ancienne file.
      void Promise.resolve(suit).then(suivre)
    }
  })

  ctx.hub.provide('cinema:suivi', () => { if (pret) void suivre(); return suivi })

  /* ---------- La télé ---------- */
  let cherche: Promise<void> | null = null
  let aCherche = false
  const teles = (): Teles => ({ liste: garde.teles.map(({ ip: _, ...t }) => t), choisie: garde.tele, cherche: !!cherche, aCherche })
  const direTeles = () => ctx.hub.publish('cinema:teles', teles())
  const chercherTeles = () => {
    cherche ??= tele.chercher(garde.teles)
      .then((l) => { garde.teles = l; if (!garde.tele && l.length === 1) garde.tele = l[0].id; sauver() })
      .catch((e) => ctx.log(`télés : ${e instanceof Error ? e.message : e}`))
      .finally(() => { cherche = null; aCherche = true; direTeles() })
    direTeles()
    return cherche
  }
  ctx.hub.provide('cinema:teles', () => { if (pret && !aCherche && !cherche) setTimeout(() => void chercherTeles(), 0); return teles() })
  const laTele = (id: unknown) => {
    const t = garde.teles.find((x) => x.id === (id ?? garde.tele))
    if (!t) throw new Error('Choisis d’abord une télé.')
    return t
  }
  action('teles', async () => { await chercherTeles(); return teles() })
  action('choisir-tele', (data) => { garde.tele = laTele(String(data?.id)).id; sauver(); direTeles() })
  action('touche', (data) => {
    if (!estTouche(data?.touche)) throw new Error('Touche inconnue.')
    return tele.appuyer(laTele(data?.tele), data.touche)
  })
  let ouvre = false
  action('ouvrir', async (data) => {
    const { cle, sorte } = exige(data)
    const o = (await charger()).oeuvres.get(cle)
    if (!o?.plex) throw new Error('Ce titre n’est pas encore dans Plex.')
    const t = laTele(data?.tele)
    if (ouvre) throw new Error('Une télé est déjà en train de s’ouvrir.')
    ouvre = true
    try {
      let id = o.plex
      if (sorte === 'serie') {
        const s = (await src.plex(`/library/metadata/${o.plex}?includeOnDeck=1`)).Metadata?.[0]
        const suivant = s?.OnDeck?.Metadata
        const ep = (Array.isArray(suivant) ? suivant[0] : suivant) ?? (await src.plex(`/library/metadata/${o.plex}/allLeaves`)).Metadata?.find((e: any) => e.parentIndex > 0)
        if (!ep?.ratingKey) throw new Error('Aucun épisode trouvé dans Plex.')
        id = String(ep.ratingKey)
      }
      return await tele.ouvrir(t, id, sorte === 'serie')
    } finally {
      ouvre = false
      void lireJoue()
    }
  })

  async function lireJoue() {
    const s = await src.plex('/status/sessions').catch(() => null)
    // Seulement ce que joue le compte de l’utilisateur : les autres personnes ne sont pas montrées.
    const x = (s?.Metadata ?? []).find((m: any) => String(m.User?.id) === '1' && m.type !== 'track')
    const v: Joue = x ? {
      titre: x.grandparentTitle ?? x.title, ...(x.type === 'episode' ? { detail: `S${x.parentIndex} É${x.index} · ${x.title}` } : {}),
      appareil: x.Player?.title ?? 'Plex', pause: x.Player?.state === 'paused', avance: x.duration ? (x.viewOffset ?? 0) / x.duration : 0,
    } : null
    ctx.hub.publish('cinema:joue', v)
    return v
  }
  ctx.hub.provide('cinema:joue', () => (pret ? lireJoue() : null))

  /* ---------- Rondes ---------- */
  let tour = 0
  const ronde = setInterval(() => {
    if (!pret) return
    tour++
    if (ctx.hub.watched('cinema:joue')) void lireJoue()
    // Page ouverte : aux 15 secondes ; sinon aux 5 minutes, seulement si une demande attend.
    if (ctx.hub.watched('cinema:suivi') ? true : tour % 20 === 0 && garde.demandes.some((d) => !d.pret)) void suivre()
    if (tour % 4 === 0 && ctx.hub.watched('cinema:accueil') && (garde.moment !== momentDe(ctx.now()).cle || !biblio || ctx.now() - biblio.at > TTL * 4)) republier()
  }, 15_000)
  ronde.unref()
  const menage = async () => {
    for (const f of await readdir(affiches)) {
      const p = join(affiches, f)
      await stat(p).then((s) => (ctx.now() - s.mtimeMs > GARDE_AFFICHES ? unlink(p) : undefined)).catch(() => {})
    }
  }
  const balai = setInterval(() => void menage().catch(() => {}), 86_400_000)
  balai.unref()
  ctx.app.addHook('onClose', async () => { clearInterval(ronde); clearInterval(balai) })

  /* ---------- Affiches ---------- */
  async function affiche(nom: string, prendre: () => Promise<Response>, reply: any) {
    const tetes = { 'cache-control': 'private, max-age=2592000', 'x-content-type-options': 'nosniff' }
    for (const [type, ext] of Object.entries(TYPES)) {
      const vu = await readFile(join(affiches, `${nom}.${ext}`)).catch(() => null)
      if (vu) return reply.headers({ ...tetes, 'content-type': type }).send(vu)
    }
    const res = await prendre().catch(() => null)
    const type = (res?.headers.get('content-type') ?? '').split(';')[0].trim()
    if (!res?.ok || !TYPES[type]) { void res?.body?.cancel(); return reply.code(404).send({ error: 'Pas d’affiche.' }) }
    const corps = Buffer.from(await res.arrayBuffer())
    const p = join(affiches, `${nom}.${TYPES[type]}`)
    const part = `${p}.${Math.random().toString(36).slice(2)}.part`
    await writeFile(part, corps).then(() => rename(part, p)).catch((e) => ctx.log(`affiche non gardée : ${e.message}`))
    return reply.headers({ ...tetes, 'content-type': type }).send(corps)
  }
  ctx.app.get<{ Params: { id: string }; Querystring: { v?: string } }>('/api/b/cinema/affiche/plex/:id', async (req, reply) => {
    const { id } = req.params
    const v = /^\d{1,12}$/.test(req.query.v ?? '') ? req.query.v : '0'
    if (!pret || !/^\d{1,9}$/.test(id)) return reply.code(404).send({ error: 'Pas d’affiche.' })
    const q = new URLSearchParams({ width: '300', height: '450', minSize: '1', upscale: '1', format: 'webp', url: `/library/metadata/${id}/thumb/${v}` })
    return affiche(`p-${id}-${v}`, () => ctx.fetch(`${reglages.plexUrl}/photo/:/transcode?${q}`, { headers: src.plexTetes, signal: AbortSignal.timeout(15_000) }), reply)
  })
  ctx.app.get<{ Params: { fichier: string } }>('/api/b/cinema/affiche/tmdb/:fichier', async (req, reply) => {
    const m = /^([A-Za-z0-9_-]{8,60})\.(jpg|png|webp)$/.exec(req.params.fichier)
    if (!m) return reply.code(404).send({ error: 'Pas d’affiche.' })
    return affiche(`t-${m[1]}`, () => ctx.fetch(`https://image.tmdb.org/t/p/w342/${m[0]}`, { signal: AbortSignal.timeout(15_000) }), reply)
  })
}
