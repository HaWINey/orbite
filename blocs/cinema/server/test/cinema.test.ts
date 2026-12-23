import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { attrait, gout, hasard, piger } from '../gouts.ts'
import { momentDe, register } from '../index.ts'
import { convient, genresDe, genresTmdb, themeDe } from '../themes.ts'
import { nomme, trier } from '../choisir.ts'
import { juger } from '../verifier.ts'
import { age, trierCouples } from '../personnes.ts'
import type { Episode, FichePersonne, Accueil, Fiche, PageCategorie, Suivi, Titre } from '../types.ts'

/* Faux Plex, Seerr, Radarr, Sonarr et Roku : jamais les vrais dans les tests. */
const MIDI = Date.parse('2026-12-21T17:00:00Z')
const GENRES = [['Action', 'Comedy'], ['Comedy'], ['Drama', 'Crime'], ['Science Fiction', 'Action'], ['Horror', 'Thriller'], ['Comedy', 'Romance']]
const films = Array.from({ length: 180 }, (_, i) => ({ id: i + 1, tmdbId: 1000 + i, title: `Film ${i}`, year: 1985 + (i % 40), genres: GENRES[i % 6], keywords: i % 6 === 0 ? ['heist'] : [], runtime: 100, ratings: { tmdb: { value: 7 } }, hasFile: true, monitored: true, isAvailable: true }))

const couple = (q: string, nom: string, o: { marie?: boolean; debut?: string; fin?: string } = {}) => ({ prop: { value: `http://www.wikidata.org/prop/${o.marie ? 'P26' : 'P451'}` }, p: { value: q }, pLabel: { value: nom }, ...(o.debut ? { debut: { value: `${o.debut}-01-01T00:00:00Z` } } : {}), ...(o.fin ? { fin: { value: `${o.fin}-01-01T00:00:00Z` } } : {}) })
type Roku = 'ok' | 'sans-companion' | 'ferme' | 'plex-bloque'
type Appel = { url: URL; method: string; body?: any; headers: Record<string, string> }
function monde(o: { roku?: Roku } = {}) {
  const appels: Appel[] = []
  const etat = { versions: [] as any[], pris: [] as string[], arrive: {} as Record<string, any>, noire: [] as string[], sonarr: [] as any[], manuel: {} as Record<string, any[]>, file: [] as any[], films: [...films] as any[], joue: false, demandes500: 0, tmdb500: 0 }
  const mc = (x: object) => Response.json({ MediaContainer: x })
  const fetch = (async (input: any, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const p = url.pathname
    appels.push({ url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined, headers: Object.fromEntries(new Headers(init.headers)) })
    if (url.port === '32400') {
      if (p === '/library/sections') return mc({ Directory: [{ key: '1', type: 'movie' }, { key: '3', type: 'artist' }] })
      if (p === '/library/sections/1/all') return mc({ Metadata: films.map((f, i) => ({ ratingKey: String(i + 1), type: 'movie', title: f.title, year: f.year, thumb: `/library/metadata/${i + 1}/thumb/99`, Genre: f.genres.slice(0, 1).map((tag) => ({ tag })), Guid: [{ id: `tmdb://${f.tmdbId}` }], addedAt: 1.7e9, ...(i < 6 ? { viewCount: 1 } : {}) })) })
      if (p === '/status/sessions/history/all') return mc({ Metadata: [{ ratingKey: '1', type: 'movie', viewedAt: MIDI / 1000 - 3600, accountID: 1 }, { ratingKey: '5', type: 'movie', viewedAt: MIDI / 1000 - 60, accountID: 2 }] })
      if (p === '/library/onDeck') return mc({ Metadata: [{ ratingKey: '9', type: 'movie', viewOffset: 25, duration: 100 }] })
      if (p === '/identity') return mc({ machineIdentifier: 'serveur' })
      if (p === '/security/token') return mc({ token: 'passager' })
      if (p === '/playQueues') return mc({ playQueueID: 44 })
      if (p === '/status/sessions') return mc({ Metadata: etat.joue ? [{ ratingKey: '7', title: 'Film 6', User: { id: '1' }, Player: { machineIdentifier: 'roku-plex', title: 'Alex' } }] : [{ ratingKey: '8', title: 'Secret', User: { id: '2' }, Player: {} }] })
      return mc({ Metadata: [{ ratingKey: '7' }] })
    }
    if (url.port === '5055') {
      if (p.endsWith('/request')) return Response.json({ id: 1 }, { status: 201 })
      if (p.includes('/discover/') || p.endsWith('/recommendations')) {
        if (etat.demandes500-- > 0) return Response.json({ message: 'TMDB' }, { status: 500 })
        const base = Number(p.match(/(\d+)\/recommendations/)?.[1] ?? url.searchParams.get('genre')!.split(',')[0]) * 100 + 50_000
        return Response.json({ totalPages: 1, results: [{ id: 1003, title: 'Film 3' }, ...Array.from({ length: 12 }, (_, i) => ({ id: base + i, title: `Neuf ${base + i}`, name: `Neuf ${base + i}`, voteAverage: 7, posterPath: '/abcdefgh12.jpg', genreIds: [] }))] })
      }
      if (p.includes('/person/') && etat.tmdb500-- > 0) return Response.json({ message: 'Unable to retrieve person.' }, { status: 500 })
      if (p.endsWith('/combined_credits')) return Response.json({ cast: [
        { id: 50, mediaType: 'movie', title: 'Peu connu', character: 'X', voteCount: 5 }, { id: 1003, mediaType: 'movie', title: 'Film 3', character: 'Y', voteCount: 900 },
        { id: 51, mediaType: 'movie', title: 'Docu', character: 'Self', voteCount: 999 }, { id: 52, mediaType: 'movie', title: 'Archives', character: '(archive footage)', voteCount: 999 },
      ], crew: [{ id: 1003, mediaType: 'movie', title: 'Film 3', job: 'Director', voteCount: 900 }, { id: 53, mediaType: 'movie', title: 'Produit', job: 'Producer' }] })
      if (p.includes('/person/')) return Response.json({ id: 6193, name: 'L', birthday: '1974-12-22', deathday: null, gender: 2, imdbId: 'nm0000138', placeOfBirth: 'Los Angeles', biography: url.searchParams.get('language') === 'en' ? 'Bio' : '' })
      if (p.endsWith('/search')) return Response.json({ results: [{ id: 1003, mediaType: 'movie', title: 'Film 3' }, { id: 77, mediaType: 'movie', title: 'Ailleurs' }, { id: 5, mediaType: 'person', name: 'X' }] })
      const langue = url.searchParams.get('language')
      if (p.includes('/season/')) return Response.json({ episodes: langue === 'fr'
        ? [{ episodeNumber: 1, name: 'Chute libre', overview: 'Un prof.', airDate: '2008-01-20', voteAverage: 8.46, stillPath: 'https://image.tmdb.org/t/p/original//episode_0001.jpg' }, { episodeNumber: 2, name: 'Épisode 2', overview: '', airDate: '2027-01-01' }]
        : [{ episodeNumber: 2, name: 'The Cat', overview: 'A cat.' }] })
      const bandes = (l: string[][]) => l.map(([key, name]) => ({ site: 'YouTube', type: 'Trailer', key, name }))
      if (p.endsWith('/2001') || p.endsWith('/2002')) return Response.json({ id: 2001, title: 'T', originalLanguage: p.endsWith('1') ? 'fr' : 'ko', relatedVideos: bandes([langue === 'fr' ? ['francais001', 'Bande-annonce'] : langue === 'ko' ? ['coreen00001', '예고편'] : ['anglais0001', 'Official Trailer [Dubbed]']]) })
      return Response.json({ id: 1003, originalLanguage: 'en', title: 'Le film trois', overview: 'Résumé', genres: [{ name: 'Action' }], credits: { crew: [{ job: 'Director', id: 525, name: 'D' }], cast: [{ id: 6193, name: 'L', character: 'Cobb', profilePath: '/photo_12345.jpg' }] }, relatedVideos: bandes([langue === 'fr' ? ['francais001', 'Bande-annonce VF'] : ['anglais0001', 'Official Trailer']]) })
    }
    if (url.hostname === 'query.wikidata.org') return Response.json({ results: { bindings: [couple('Q1', 'V', { debut: '2023' })] } })
    if (init.method === 'DELETE') { const { ids } = JSON.parse(String(init.body)); etat.sonarr = etat.sonarr.filter((x) => !ids.includes(x.id)); return new Response('') }
    if (p.endsWith('/blocklist')) return Response.json({ records: etat.noire.map((sourceTitle) => ({ sourceTitle })) })
    if (p.endsWith('/episode')) return Response.json([])
    if (p.endsWith('/release')) {
      if (init.method !== 'POST') return Response.json(etat.versions)
      const { guid } = JSON.parse(String(init.body))
      etat.pris.push(guid)
      if (etat.arrive[guid]) etat.sonarr.push(etat.arrive[guid])
      return Response.json({})
    }
    if (p.endsWith('/command')) return Response.json({ id: 1 }, { status: 201 })
    if (p.endsWith('/manualimport')) return Response.json(etat.manuel[url.searchParams.get('downloadId')!] ?? [])
    if (url.port === '7878') return Response.json(p.endsWith('/queue') ? { records: etat.file } : etat.films)
    if (url.port === '8989') return Response.json(p.endsWith('/queue') ? { records: etat.sonarr } : [{ id: 7, tmdbId: 70, title: 'Série sept' }, { id: 8, tmdbId: 80, title: 'Série huit' }])
    if (url.hostname === '192.168.9.20' && o.roku) {
      if (url.port === '8324') {
        if (o.roku === 'sans-companion') throw new Error('refusé')
        if (o.roku === 'plex-bloque') return new Response('<Response code="404" status="Remote control is disabled for this device" />', { status: 404 })
        if (p === '/resources') return new Response('<MediaContainer><Player title="Alex" machineIdentifier="roku-plex"/></MediaContainer>')
        etat.joue = true
        return new Response('')
      }
      if (p === '/query/device-info') return new Response('<device-info><serial-number>S1</serial-number><user-device-name>Alex</user-device-name><model-name>Roku</model-name><power-mode>Ready</power-mode></device-info>')
      return new Response('', { status: o.roku === 'ferme' && p.startsWith('/launch') ? 403 : 200 })
    }
    throw new Error('introuvable')
  }) as typeof globalThis.fetch
  return { fetch, appels, etat }
}

const CLES = { plex: 'jeton-plex', seerr: 'cle-seerr', radarr: 'r', sonarr: 's', jamais: ['serie:12345'] }
let t: TestContext
let maintenant = MIDI
afterEach(() => t?.close())
async function ouvre(m = monde(), blocConfig: object = CLES) {
  maintenant = MIDI
  t = makeTestContext('cinema', { blocConfig: blocConfig as any, fetch: m.fetch, now: () => maintenant })
  await register(t.ctx, { annonce: async () => ['192.168.9.20'], reseaux: () => ['192.168.9.2'], pas: 1, attente: 1, pauses: [1, 1, 1] })
  return { m, c: t.client() }
}
const titres = (a: any) => a.rayons.flatMap((r: any) => r.titres.map((x: Titre) => x.cle)) as string[]

describe('catégories', () => {
  const q = { mois: 12, annee: 2026, maintenant: MIDI }
  const s = (genres: string[]) => ({ genres: genresDe(genres), mots: [], sorte: 'film' as const })
  it('une comédie d’action est les deux à la fois ; un drame n’est pas une comédie dramatique', () => {
    expect(convient(themeDe('comedie-action')!, s(['Action', 'Comedy']), q)).toBe(true)
    expect(convient(themeDe('comedie-action')!, s(['Comedy']), q)).toBe(false)
    expect(convient(themeDe('drame')!, s(['Drama', 'Comedy']), q)).toBe(false)
    expect(genresTmdb(themeDe('comedie-action')!, 'film')).toEqual([35, 28])
  })
  it('l’Halloween ne sort qu’en octobre', () => {
    expect(convient(themeDe('halloween')!, s(['Horror']), q)).toBe(false)
    expect(convient(themeDe('halloween')!, s(['Horror']), { ...q, mois: 10 })).toBe(true)
  })
})

describe('goût et hasard', () => {
  it('préfère ce qui est regardé, baisse ce qui est refusé, et le même tirage redonne la même chose', () => {
    const c = { genres: ['comedie'], mots: [], sorte: 'film' as const }
    const h = { genres: ['horreur'], mots: [], sorte: 'film' as const }
    const g = gout([{ sujet: c, quand: MIDI, fois: 3 }, { sujet: h, quand: MIDI, fois: 1, contre: true }], [c, h], MIDI)
    expect(attrait(c, g)).toBeGreaterThan(attrait(h, g))
    const l = Array.from({ length: 30 }, (_, i) => i)
    expect(piger(l, () => 1, 10, hasard('a'))).toEqual(piger(l, () => 1, 10, hasard('a')))
    expect(piger(l, () => 1, 10, hasard('a'))).not.toEqual(piger(l, () => 1, 10, hasard('b')))
  })
  it('la journée commence à 5 h, heure du Québec', () => {
    expect(momentDe(Date.parse('2026-12-22T04:30:00Z')).cle).toBe('2026-12-21-soir')
    expect(momentDe(Date.parse('2026-12-22T11:00:00Z')).cle).toBe('2026-12-22-matin')
  })
})

describe('la page', () => {
  it('sans clés : le dit, et n’appelle personne', async () => {
    const { m, c } = await ouvre(monde(), {})
    c.sub('cinema:accueil:tout')
    await tick(20)
    expect(c.value('cinema:accueil:tout')).toEqual({ etat: 'sans-cle' })
    expect(m.appels).toEqual([])
  })
  it('propose des jamais vus, sans doublon, avec des rayons à découvrir', async () => {
    const { c, m } = await ouvre()
    c.sub('cinema:accueil:tout')
    await tick(80)
    const a = c.value<Accueil & { etat: 'ok' }>('cinema:accueil:tout')!
    expect(a.etat).toBe('ok')
    expect(a.cherche).toBe(false)
    expect(a.reprendre.map((x) => [x.cle, x.avance])).toEqual([['film:1008', 0.25]])
    expect(a.categories.map((x) => x.id)).toEqual(expect.arrayContaining(['action', 'comedie', 'comedie-action', 'drame']))
    const l = titres(a)
    expect(new Set(l).size).toBe(l.length)
    for (const vu of ['film:1000', 'film:1005', 'film:1008']) expect(l).not.toContain(vu)
    expect(a.rayons.some((r) => r.nom === 'Parce que tu as regardé Film 0')).toBe(true)
    // Le compte 2 a regardé Film 4 : ça ne paraît nulle part.
    expect(JSON.stringify(a)).not.toContain('regardé Film 4')
    const net = a.rayons.filter((r) => r.ou === 'decouvrir')
    expect(net.length).toBeGreaterThan(0)
    expect(net.flatMap((r) => r.titres).every((x) => !x.chezToi)).toBe(true)
    // Les clés ne sont jamais dans une adresse ni envoyées à l'écran.
    expect(m.appels.some((x) => /jeton-plex|cle-seerr/.test(x.url.href))).toBe(false)
    expect(JSON.stringify(a)).not.toMatch(/jeton-plex|cle-seerr/)
  })
  it('change quand on rebrasse, et quand la journée avance', async () => {
    const { c } = await ouvre()
    c.sub('cinema:accueil:film')
    await tick(80)
    const un = c.value<any>('cinema:accueil:film')
    await c.act('cinema', 'rebrasser')
    await tick(80)
    const deux = c.value<any>('cinema:accueil:film')
    expect(deux.rayons.map((r: any) => r.nom)).not.toEqual(un.rayons.map((r: any) => r.nom))
    const communs = titres(deux).filter((x) => titres(un).includes(x)).length
    expect(communs).toBeLessThan(titres(deux).length * 0.75)
    maintenant += 8 * 3_600_000
    const d = t.client()
    d.sub('cinema:accueil:film')
    await tick(80)
    expect(d.value<any>('cinema:accueil:film').tirage).toBe(deux.tirage + 1)
  })
  it('« Pas pour moi » retire le titre tout de suite et pour de bon', async () => {
    const { c } = await ouvre()
    c.sub('cinema:accueil:tout')
    await tick(80)
    const cle = titres(c.value('cinema:accueil:tout'))[0]
    await c.act('cinema', 'cacher', { cle, raison: 'pas-pour-moi' })
    expect(titres(c.value('cinema:accueil:tout'))).not.toContain(cle)
    await c.act('cinema', 'rebrasser')
    await tick(80)
    expect(titres(c.value('cinema:accueil:tout'))).not.toContain(cle)
  })
  it('une catégorie : tout ce qui y va chez toi, et du neuf ; un raté passager de TMDB est repris', async () => {
    const { c, m } = await ouvre()
    m.etat.demandes500 = 1
    const p = await c.act<PageCategorie>('cinema', 'categorie', { id: 'comedie-action', filtre: 'film' })
    expect(p.chezToi).toHaveLength(30)
    expect(p.decouvrir.length).toBe(12)
    await expect(c.act('cinema', 'categorie', { id: '../x' })).rejects.toThrow('Catégorie inconnue')
  })
  it('recherche : chez toi d’abord, sans doublon ni personne', async () => {
    const { c } = await ouvre()
    const l = await c.act<Titre[]>('cinema', 'chercher', { q: 'film 3' })
    expect(l[0]).toMatchObject({ titre: 'Film 3', chezToi: true })
    expect(l.filter((x) => x.cle === 'film:1003')).toHaveLength(1)
    expect(l.at(-1)).toMatchObject({ titre: 'Ailleurs', chezToi: false })
  })
  it('fiche en français, bande-annonce dans la langue du film', async () => {
    const { c } = await ouvre()
    const f = await c.act<Fiche>('cinema', 'fiche', { cle: 'film:1003' })
    expect(f).toMatchObject({ titre: 'Le film trois', chezToi: true, de: [{ id: 525, nom: 'D' }], avec: [{ id: 6193, nom: 'L', role: 'Cobb', photo: '/api/b/cinema/affiche/tmdb/photo_12345.jpg' }], bande: { cle: 'anglais0001' } })
    const bande = async (n: number) => (await c.act<Fiche>('cinema', 'fiche', { cle: `film:${n}` })).bande?.cle
    expect(await bande(2001)).toBe('francais001') // tourné en français
    expect(await bande(2002)).toBe('coreen00001') // l'anglaise est doublée : celle d'origine
    await expect(c.act('cinema', 'fiche', { cle: 'film:1/../../user' })).rejects.toThrow('Titre inconnu')
  })
})

describe('épisodes', () => {
  it('titre, description, date ; l’anglais quand rien n’est traduit', async () => {
    const { c } = await ouvre()
    const l = await c.act<Episode[]>('cinema', 'episodes', { cle: 'serie:1396', saison: 1 })
    expect(l).toMatchObject([{ numero: 1, titre: 'Chute libre', resume: 'Un prof.', date: '2008-01-20', note: 8.5, ici: false, image: '/api/b/cinema/affiche/tmdb/episode_0001.jpg' }, { numero: 2, titre: 'The Cat', resume: 'A cat.', aVenir: true }])
    await expect(c.act('cinema', 'episodes', { cle: 'serie:1396', saison: '1/..' })).rejects.toThrow('Saison inconnue')
    await expect(c.act('cinema', 'episodes', { cle: 'film:1003', saison: 1 })).rejects.toThrow('Saison inconnue')
  })
})

describe('acteurs', () => {
  it('bio, âge, sexe et vrais rôles, les plus connus d’abord', async () => {
    const { c } = await ouvre()
    const f = await c.act<FichePersonne>('cinema', 'personne', { id: 6193 })
    // Le 21 décembre, la veille de sa fête.
    expect(f).toMatchObject({ nom: 'L', age: 51, sexe: 'homme', naissance: '1974-12-22', lieu: 'Los Angeles', bio: 'Bio', bioAnglaise: true })
    expect(f.titres.map((x) => [x.cle, x.chezToi])).toEqual([['film:1003', true], ['film:50', false]])
    for (const id of ['1/../../user', 0, 1.5]) await expect(c.act('cinema', 'personne', { id })).rejects.toThrow('Personne inconnue')
  })
  it('TMDB perdu quelques secondes : on insiste ; plus longtemps : un message clair', async () => {
    const { c, m } = await ouvre()
    m.etat.tmdb500 = 4
    expect((await c.act<FichePersonne>('cinema', 'personne', { id: 6193 })).nom).toBe('L')
    m.etat.tmdb500 = 99
    await expect(c.act('cinema', 'personne', { id: 6193 })).rejects.toThrow('La base de données des films ne répond pas')
  })
  it('le couple vient de Wikidata, une seule fois par jour', async () => {
    const { c, m } = await ouvre()
    const wiki = () => m.appels.filter((x) => x.url.hostname === 'query.wikidata.org')
    expect(await c.act('cinema', 'partenaires', { id: 6193 })).toEqual({ actuel: { nom: 'V', marie: false, debut: 2023 }, autres: [] })
    await c.act('cinema', 'partenaires', { id: 6193 })
    expect(wiki()).toHaveLength(1)
    expect(wiki()[0].url.searchParams.get('query')).toContain('"nm0000138"')
  })
  it('n’annonce pas un couple que la suite contredit', () => {
    const l = [couple('a', 'Vieille', { debut: '1997' }), couple('b', 'Finie', { debut: '2005', fin: '2011' })]
    expect(trierCouples(l, false).actuel).toBeUndefined()
    expect(trierCouples([...l, couple('c', 'Mariée', { marie: true, debut: '2020' }), couple('c', 'Mariée', { debut: '2017', fin: '2020' })], false)).toMatchObject({ actuel: { nom: 'Mariée', marie: true, debut: 2020 }, autres: [{ nom: 'Finie' }, { nom: 'Vieille' }] })
    expect(trierCouples([couple('a', 'Sans date')], false).actuel).toBeUndefined()
    expect(trierCouples([couple('a', 'X', { marie: true, debut: '1980' })], true).actuel).toBeUndefined()
    expect(age('1950-06-10', '2000-06-10', MIDI)).toBe(50)
  })
})

describe('télécharger', () => {
  it('demande à Seerr, suit, puis avise une seule fois quand c’est prêt', async () => {
    const { c, m } = await ouvre()
    m.etat.films = [...films, { id: 900, tmdbId: 77, title: 'Ailleurs', hasFile: false, isAvailable: true }]
    m.etat.file = [{ movieId: 900, size: 100, sizeleft: 25 }]
    await c.act('cinema', 'ajouter', { cle: 'film:77', titre: 'Ailleurs' })
    const post = m.appels.filter((x) => x.method === 'POST')
    expect(post.map((x) => x.body)).toEqual([{ mediaType: 'movie', mediaId: 77 }])
    c.sub('cinema:suivi')
    await tick(30)
    expect(c.value<Suivi[]>('cinema:suivi')).toEqual([{ cle: 'film:77', titre: 'Ailleurs', mien: true, etat: 'telecharge', part: 0.75 }])
    m.etat.file = []
    m.etat.films = m.etat.films.map((f) => (f.tmdbId === 77 ? { ...f, hasFile: true } : f))
    for (let i = 0; i < 2; i++) { t.client().sub('cinema:suivi'); await tick(40) }
    expect(t.notices).toHaveLength(1)
    expect(t.notices[0]).toMatchObject({ title: 'Prêt à regarder', body: 'Ailleurs', href: '#/s/cinema/film/77' })
  })
  it('une série veut au moins une saison ; la liste « jamais » est respectée', async () => {
    const { c, m } = await ouvre()
    await expect(c.act('cinema', 'ajouter', { cle: 'serie:12' })).rejects.toThrow('au moins une saison')
    await expect(c.act('cinema', 'ajouter', { cle: 'serie:12345', saisons: [1] })).rejects.toThrow('jamais')
    await c.act('cinema', 'ajouter', { cle: 'serie:12', saisons: [2, 2, -1, 'x', 1] })
    expect(m.appels.filter((x) => x.method === 'POST').map((x) => x.body)).toEqual([{ mediaType: 'tv', mediaId: 12, seasons: [2, 1] }])
  })
})

describe('vérifier ce qui est bloqué', () => {
  const x = (id: number, o: object = {}, msg?: string) => ({ id, seriesId: 7, downloadId: `d${id}`, title: `T${id}`, status: 'completed', trackedDownloadStatus: 'warning', trackedDownloadState: 'importPending', added: '2026-12-01T00:00:00Z', episodeHasFile: false, ...(msg ? { statusMessages: [{ messages: [msg] }] } : {}), ...o })
  const EXE = 'No files found are eligible for import in /data/x/Épisode S01E01.exe'
  const ecrits = (m: ReturnType<typeof monde>) => m.appels.filter((a) => a.method !== 'GET').map((a) => [a.method, a.url.pathname.split('/').slice(3).join('/'), a.url.searchParams.get('blocklist'), a.url.searchParams.get('skipRedownload'), a.body?.ids])

  it('juge sans jeter dans le doute', () => {
    expect(juger(x(1, {}, EXE), MIDI)).toBe('faux')
    expect(juger(x(1, {}, 'Sample'), MIDI)).toBe('faux')
    expect(juger(x(1, {}, 'No files found are eligible for import in /data/x/dossier'), MIDI)).toBe('examiner')
    expect(juger(x(1, {}, 'Not an upgrade for existing episode file(s)'), MIDI)).toBe('inutile')
    const lent = { status: 'warning', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', errorMessage: 'The download is stalled with no connections' }
    expect(juger(x(1, lent), MIDI)).toBe('mort')
    expect(juger(x(1, { ...lent, added: '2026-12-21T10:00:00Z' }), MIDI)).toBe('attendre')
    expect(juger(x(1, { trackedDownloadStatus: 'ok', trackedDownloadState: 'importing' }), MIDI)).toBe('attendre')
  })
  it('faux et morts : jetés, bloqués, recherchés ; déjà chez toi : jeté sans recherche ; bon fichier : rangé', async () => {
    const { c, m } = await ouvre()
    m.etat.sonarr = [
      x(1, {}, EXE), x(2, { episodeHasFile: true }, EXE), x(3, {}, 'Matched by ID'), x(4, {}, 'Étrange'), x(5, { trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading' }),
    ]
    m.etat.manuel = {
      d3: [{ path: '/v.mkv', series: { id: 7 }, episodes: [{ id: 33 }], quality: {}, rejections: [] }, { path: '/w.mkv', series: { id: 9 }, episodes: [{ id: 1 }], quality: {}, rejections: [] }],
      d4: [{ path: '/z.mkv', series: { id: 7 }, episodes: [], quality: {}, rejections: [{ reason: 'Unknown episode' }] }],
    }
    expect(await c.act('cinema', 'verifier', {})).toEqual({ remplaces: 1, relances: 0, pasSortis: 0, importes: 1, retires: 1, restes: [{ titre: 'T4', raison: 'Unknown episode' }] })
    expect(ecrits(m)).toEqual([['POST', 'command', null, null, undefined], ['DELETE', 'queue/bulk', 'true', 'true', [1, 2]]])
    expect(m.appels.find((a) => a.url.pathname.endsWith('/command'))!.body.files).toEqual([expect.objectContaining({ path: '/v.mkv', seriesId: 7, episodeIds: [33], downloadId: 'd3' })])
    expect(m.etat.sonarr.map((r) => r.id)).toEqual([3, 4, 5])
  })
  const V = (guid: string, o: object = {}) => ({ guid, indexerId: 1, title: `Serie S01E01 1080p WEB-${guid}`, size: 9e8, seeders: 5, approved: true, downloadAllowed: true, rejections: [], ...o })
  const EP = { episodeId: 50, episode: { seasonNumber: 1, episodeNumber: 1, runtime: 40, airDateUtc: '2026-12-01T00:00:00Z' } }
  const jusqua = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); expect(f()).toBe(true) }

  it('écarte les faux connus, les pièges, les trop petits et les refusés ; les trop hâtifs en dernier', () => {
    expect(nomme('-    Silo S03E09 WEB H264-HiggsBoson  exe')).toBe(nomme('Silo.S03E09.WEB.H264 HiggsBoson'))
    const m = { appli: 'sonarr' as const, id: 1, cible: 1, quoi: '', minutes: 40, sortie: MIDI - 10 * 3_600_000 }
    const l = [
      V('hatif', { ageHours: 500 }), V('nom'), V('noir'), V('hash', { infoHash: 'abc' }), V('petit', { size: 5e7 }), V('mort', { seeders: 0 }), V('exe', { title: 'X S01E01 1080p exe' }),
      V('refus', { approved: false, rejections: ['Trop gros'] }), V('file', { approved: false, rejections: ['Release in queue already meets cutoff'], releaseWeight: 2 }), V('bon', { releaseWeight: 1, ageHours: 5 }),
    ]
    expect(trier(l, m, { ids: ['ABC'], noms: [nomme(V('nom').title)] }, new Set([nomme(V('noir').title)]), MIDI).map((v) => v.guid)).toEqual(['bon', 'file', 'hatif'])
  })
  it('le même faux revient sous un autre nom : jeté, puis la version suivante est prise', async () => {
    const { c, m } = await ouvre()
    m.etat.sonarr = [x(1, { ...EP, downloadId: 'FAUX' }, EXE)]
    m.etat.versions = [V('piege'), V('bon')]
    m.etat.arrive = { piege: x(11, { ...EP, downloadId: 'FAUX', trackedDownloadState: 'downloading' }), bon: x(12, { ...EP, downloadId: 'VRAI', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading' }) }
    expect(await c.act('cinema', 'verifier', {})).toMatchObject({ remplaces: 1 })
    await jusqua(() => m.etat.pris.length === 2 && m.etat.sonarr.length === 1)
    expect(m.etat.pris).toEqual(['piege', 'bon'])
    expect(m.etat.sonarr.map((r) => r.downloadId)).toEqual(['VRAI'])
  })
  it('rien de bon : dit pourquoi, et « Vérifier » cherche encore ; pas encore sorti : jeté sans chercher', async () => {
    const { c, m } = await ouvre()
    m.etat.sonarr = [x(1, EP, EXE), x(2, { episodeId: 51, episode: { ...EP.episode, airDateUtc: '2027-01-21T01:30:00Z' } }, EXE)]
    expect(await c.act('cinema', 'verifier', {})).toMatchObject({ remplaces: 1, pasSortis: 1 })
    c.sub('cinema:suivi')
    await jusqua(() => c.value<Suivi[]>('cinema:suivi')?.[0]?.etat === 'bloque')
    expect(c.value('cinema:suivi')).toEqual([{ cle: 'serie:70', titre: 'Série sept', etat: 'bloque', detail: 'S01E01 : pas de bonne version pour l’instant.' }])
    m.etat.versions = [V('bon')]
    expect(await c.act('cinema', 'verifier', { cle: 'serie:70' })).toMatchObject({ remplaces: 0, relances: 1 })
    await jusqua(() => m.etat.pris.length === 1)
  })
  it('un seul titre à la fois si on le demande', async () => {
    const { c, m } = await ouvre()
    m.etat.sonarr = [x(1, {}, EXE), x(2, { seriesId: 8 }, EXE)]
    await c.act('cinema', 'verifier', { cle: 'serie:80' })
    expect(ecrits(m).map((e) => e[4])).toEqual([[2]])
    await expect(c.act('cinema', 'verifier', { cle: 'serie:999' })).rejects.toThrow('plus dans la file')
  })
})

describe('la télé', () => {
  const lance = async (roku: Roku) => {
    const x = await ouvre(monde({ roku }))
    const v = await x.c.act<any>('cinema', 'teles')
    return { ...x, v }
  }
  it('trouve le Roku, l’allume, ouvre Plex et lance le film ; le jeton permanent ne sort jamais', async () => {
    const { c, m, v } = await lance('ok')
    expect(v).toMatchObject({ choisie: 'S1', liste: [{ nom: 'Alex', repond: true }] })
    expect(JSON.stringify(v)).not.toContain('192.168')
    await expect(c.act('cinema', 'ouvrir', { cle: 'film:1006' })).resolves.toEqual({ joue: true, message: 'C’est parti sur Alex.' })
    const roku = m.appels.filter((x) => x.url.hostname === '192.168.9.20')
    expect(roku.map((x) => x.url.pathname)).toEqual(expect.arrayContaining(['/keypress/PowerOn', '/launch/13535', '/player/playback/playMedia']))
    const joue = roku.find((x) => x.url.pathname.endsWith('playMedia'))!
    expect(Object.fromEntries(joue.url.searchParams)).toMatchObject({ key: '/library/metadata/7', token: 'passager', address: '192.168.9.2', containerKey: '/playQueues/44?window=100&own=1' })
    expect(JSON.stringify(roku.map((x) => [x.url.href, x.headers]))).not.toContain('jeton-plex')
  })
  it('dit la vérité quand Plex s’ouvre sans prendre le film', async () => {
    const { c } = await lance('sans-companion')
    const r = await c.act<any>('cinema', 'ouvrir', { cle: 'film:1006' })
    expect(r.joue).toBe(false)
    expect(r.message).toContain('n’a pas accepté le titre')
  })
  it('reconnaît le contrôle à distance désactivé dans Plex, sans insister', async () => {
    const { c, m } = await lance('plex-bloque')
    const r = await c.act<any>('cinema', 'ouvrir', { cle: 'film:1006' })
    expect(r.message).toContain('contrôle à distance est désactivé')
    expect(m.appels.filter((x) => x.url.port === '8324')).toHaveLength(1)
  })
  it('explique quoi activer si le Roku refuse, et n’accepte que les touches connues', async () => {
    const { c } = await lance('ferme')
    await expect(c.act('cinema', 'ouvrir', { cle: 'film:1006' })).rejects.toThrow('Contrôle par applis mobiles')
    await expect(c.act('cinema', 'touche', { touche: 'constructor' })).rejects.toThrow('Touche inconnue')
    await expect(c.act('cinema', 'ouvrir', { cle: 'film:424242' })).rejects.toThrow('pas encore dans Plex')
  })
  it('ne montre pas ce que les autres comptes regardent', async () => {
    const { c } = await ouvre()
    c.sub('cinema:joue')
    await tick(20)
    expect(c.value('cinema:joue')).toBeNull()
  })
})

describe('affiches', () => {
  it('n’accepte que de vrais noms d’affiche', async () => {
    const { m } = await ouvre()
    await t.app.ready()
    for (const u of ['plex/abc', 'plex/1%2F..', 'tmdb/..%2Fetc.jpg', 'tmdb/x.svg']) expect((await t.app.inject(`/api/b/cinema/affiche/${u}`)).statusCode).toBe(404)
    expect(m.appels).toEqual([])
  })
})
