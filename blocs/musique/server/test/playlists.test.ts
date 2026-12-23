import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Demande, PagePlaylist, PisteCat, Playlist } from '../../types.ts'
import { idSpotify, lireTexte } from '../importe.ts'
import { register } from '../index.ts'
import { makeJellyfin, refusDEffacer, type Outils } from '../jellyfin.ts'
import { lireM3u8, makeCopies, makeManifestes, makeVerrou, nomValide, pourMajordome } from '../manifestes.ts'
import { planifie } from '../playlists.ts'
import { ficheDe } from '../repertoire.ts'

/* L'acquisition a ses propres tests : ici on attrape les outils et on branche un faux catalogue. */
let outils: Outils
vi.mock('../acquisition.ts', () => ({ acquisition: (_: unknown, o: Outils) => void (outils = o) }))

type Faux = Record<string, any>
const ID = (n: number) => n.toString(16).padStart(32, '0')
const MOI = ID(0xabc)
const JAZZ = ID(701), MIXE = ID(700)
const chanson = (n: number, artiste = 'Alpha', titre = `Titre ${n}`): Faux => ({
  Id: ID(n), Name: titre, Type: 'Audio', RunTimeTicks: 200e7, Path: `/media/music/${artiste}/Disque/${artiste} - Disque - 01 - ${titre}.flac`,
  Artists: [artiste], ArtistItems: [{ Name: artiste, Id: ID(900) }], AlbumArtist: artiste, Album: 'Disque', AlbumId: ID(500), ImageTags: {},
})
const CHANSONS = [1, 2, 3, 4, 5, 6].map((n) => chanson(n))

/** Un faux Jellyfin 12.4 avec une clé d'API : il refuse ce que le vrai refuse, et retire toutes les copies d'un id. */
function jellyfin() {
  const pistes = [...CHANSONS]
  const listes = new Map<string, { nom: string; chemin: string; ids: string[] }>([
    [MIXE, { nom: 'Mixe', chemin: '/media/music/Playlists/Mixe.m3u8', ids: [ID(1), ID(2)] }],
    [JAZZ, { nom: 'Jazz', chemin: '/config/data/playlists/Jazz', ids: [ID(1), ID(2), ID(3), ID(4)] }],
  ])
  const ecritures: { m: string; p: string; q: URLSearchParams; corps?: any }[] = []
  const o = { panne: null as null | ((m: string, p: string) => boolean) }
  const dto = (id: string): Faux => {
    const l = listes.get(id)!
    return { Id: id, Name: l.nom, Type: 'Playlist', Path: l.chemin, ChildCount: l.ids.length, RunTimeTicks: 0, ImageTags: {}, Overview: 'à garder' }
  }
  const fetch = async (u: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(u)), q = url.searchParams, p = url.pathname, m = init.method ?? 'GET'
    if (o.panne?.(m, p)) return new Response('', { status: 500 })
    const corps = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    if (m !== 'GET') ecritures.push({ m, p, q, corps })
    const ok = () => new Response(null, { status: 204 })
    if (p === '/Users') return Response.json([{ Id: MOI, Name: 'Alex' }])
    let x: RegExpExecArray | null
    if ((x = /^\/Playlists\/(\w{32})\/Items$/.exec(p))) {
      const l = listes.get(x[1])
      if (!l) return new Response('', { status: 404 })
      if (m === 'GET') return Response.json({ Items: l.ids.flatMap((id) => pistes.find((y) => y.Id === id) ?? []) })
      if (m === 'DELETE') l.ids = l.ids.filter((id) => !q.get('entryIds')!.split(',').includes(id))
      else l.ids.splice(q.has('position') ? Number(q.get('position')) : l.ids.length, 0, ...q.get('ids')!.split(','))
      return ok()
    }
    if (/^\/Playlists\/\w{32}(\/Items\/\w+\/Move\/\d+)?$/.test(p)) return new Response('', { status: 400 })
    if (p === '/Playlists' && m === 'POST') {
      const id = ID(7000 + listes.size)
      listes.set(id, { nom: corps.Name, chemin: `/config/data/playlists/${corps.Name}`, ids: corps.Ids })
      return Response.json({ Id: id })
    }
    if ((x = /^\/Items\/(\w{32})$/.exec(p))) {
      const id = x[1]
      if (m === 'GET') return Response.json(listes.has(id) ? dto(id) : (pistes.find((y) => y.Id === id) ?? {}))
      if (m === 'DELETE') return listes.delete(id) ? ok() : new Response('', { status: 404 })
      listes.get(id)!.nom = corps.Name
      return ok()
    }
    if (/^\/Items\/\w{32}\/Refresh$/.test(p) || p === '/Library/Media/Updated') return ok()
    if (p === '/Items') {
      if (q.get('includeItemTypes') === 'Playlist') return Response.json({ Items: [...listes.keys()].map(dto) })
      let l = q.get('includeItemTypes') === 'Audio' ? pistes : []
      if (q.get('ids')) l = l.filter((i) => q.get('ids')!.split(',').includes(i.Id))
      if (q.get('filters')) l = []
      return Response.json({ Items: l, TotalRecordCount: l.length })
    }
    return new Response('', { status: 404 })
  }
  return { fetch: fetch as typeof globalThis.fetch, pistes, listes, ecritures, o }
}

const cat = (n: number, titre: string, artiste = 'Omega'): PisteCat => ({ cat: n, titre, artiste, artisteCat: 1, album: 'X', albumCat: 2, duree: 200, extrait: true })

let t: TestContext
afterEach(async () => t?.close())

const LIGNES = [
  { artist: 'Alpha', title: 'Titre 1', note: 'inconnu' }, { artist: 'Absent', title: 'Perdu' }, { artist: 'Alpha', title: 'Titre 2' }, { artist: 'Alpha', title: 'Titre 2' }, { artist: 'Alpha', title: 'Titre 3' },
]
async function monte(o: { rebatir?: string; run?: (cmd: string, args: string[]) => Promise<{ stdout: string; stderr: string; code: number }> } = {}) {
  const jf = jellyfin()
  const tmp = mkdtempSync(join(tmpdir(), 'orbite-test-playlists-'))
  const man = join(tmp, 'manifestes'), m3u8 = join(tmp, 'm3u8')
  mkdirSync(man)
  mkdirSync(m3u8)
  writeFileSync(join(tmp, '.env'), 'JELLYFIN_API_KEY=secret\n')
  writeFileSync(join(man, 'Mixe.json'), JSON.stringify({ name: 'Mixe', title: 'Mixe 🔥', source: 'test', created: '2026-08-26', updated: '2026-10-21', tracks: LIGNES }, null, 2))
  writeFileSync(join(man, 'Mixe.json.bak-2026'), 'vieux')
  const rel = (n: number) => `#EXTINF:-1,Alpha - Titre ${n}\n../Alpha/Disque/Alpha - Disque - 01 - Titre ${n}.flac\n`
  writeFileSync(join(m3u8, 'Mixe.m3u8'), `#EXTM3U\n#PLAYLIST:Mixe\n${rel(1)}${rel(2)}${rel(2)}${rel(3)}`)
  t = makeTestContext('musique', {
    fetch: jf.fetch, run: o.run as any,
    blocConfig: { fichierCle: join(tmp, '.env'), racineHote: join(tmp, 'musique'), manifestes: man, playlists: m3u8, rebatir: o.rebatir ?? '', spotify: '/faux/spotify_playlist.py' },
  })
  writeFileSync(join(t.ctx.dataDir, 'repertoire.json'), JSON.stringify({ v: 1, le: Date.now(), pistes: CHANSONS.map((i) => ficheDe(i as any)) }))
  await register(t.ctx)
  await tick(30)
  const demandes: PisteCat[][] = []
  outils.brancher!({
    catalogue: {
      piste: async (n) => ({ piste: cat(n, `Cat ${n}`), artistes: ['Omega'] }),
      titre: async (artiste, titre) => (artiste === 'Introuvable' ? null : cat(titre.length * 1000, titre, artiste)),
    },
    demander: async (l) => (demandes.push(l), { ids: [], ajoutees: l.length, deja: 0 }),
  })
  const c = t.client()
  c.sub('musique:playlists')
  const lit = async <T = PagePlaylist>(p: string): Promise<T> => (await t.app.inject({ url: `/api/b/musique${p}` })).json()
  const ID_MIXE = (await lit<Playlist[]>('/playlists')).find((p) => p.nom === 'Mixe')!.id
  const noms = (p: PagePlaylist) => p.rangees.map((r) => ('piste' in r ? r.piste.titre : `(${r.manque.titre})`))
  return { jf, man, m3u8, demandes, c, lit, ID_MIXE, noms, agit: (a: string, x: Faux) => c.act('musique', a, x), json: (n = 'Mixe') => JSON.parse(readFileSync(join(man, `${n}.json`), 'utf8')) }
}

describe('playlists de manifeste', () => {
  it('lit le JSON et le .m3u8, dans l’ordre, manquants compris ; ignore les .bak ; accepte l’id Jellyfin', async () => {
    const { lit, ID_MIXE, noms } = await monte()
    expect((await lit<Playlist[]>('/playlists')).map((p) => [p.nom, p.sorte, p.pistes, p.manquants])).toEqual([['Jazz', 'jellyfin', 4, undefined], ['Mixe', 'manifeste', 4, 1]])
    const p = await lit(`/playlist/${ID_MIXE}`)
    expect(noms(p)).toEqual(['Titre 1', '(Perdu)', 'Titre 2', 'Titre 2', 'Titre 3'])
    expect(p.manquants).toEqual([{ artiste: 'Absent', titre: 'Perdu', rang: 2 }])
    expect(new Set(p.rangees.map((r) => r.cle)).size).toBe(5)
    expect((await lit(`/playlist/${MIXE}`)).playlist.id).toBe(ID_MIXE)
  })

  it('déplace et retire : tout de suite visible, champs inconnus gardés, clés stables, version vérifiée', async () => {
    const { lit, ID_MIXE, noms, agit, json, c } = await monte()
    const p = await lit(`/playlist/${ID_MIXE}`)
    const v0 = c.value('musique:playlists').v
    const r = await agit('playlistDeplacer', { id: ID_MIXE, version: p.version, cle: p.rangees[4].cle, avant: p.rangees[1].cle })
    const q = await lit(`/playlist/${ID_MIXE}`)
    expect(noms(q)).toEqual(['Titre 1', 'Titre 3', '(Perdu)', 'Titre 2', 'Titre 2'])
    expect(q.version).toBe(r.version)
    expect(q.rangees[1].cle).toBe(p.rangees[4].cle)
    expect(c.value('musique:playlists').v).toBeGreaterThan(v0)
    expect(json()).toMatchObject({ id: ID_MIXE, title: 'Mixe 🔥', updated: '2026-10-21', tracks: [LIGNES[0], LIGNES[4], LIGNES[1], LIGNES[2], LIGNES[3]] })
    await expect(agit('playlistRetirer', { id: ID_MIXE, version: p.version, cles: [p.rangees[0].cle] })).rejects.toThrow('Cette playlist a changé ailleurs.')
    await agit('playlistRetirer', { id: ID_MIXE, version: q.version, cles: [q.rangees[4].cle, q.rangees[2].cle] })
    expect(noms(await lit(`/playlist/${ID_MIXE}`))).toEqual(['Titre 1', 'Titre 3', 'Titre 2'])
    const z = await lit(`/playlist/${ID_MIXE}`)
    await agit('playlistDeplacer', { id: ID_MIXE, version: z.version, cle: z.rangees[0].cle, avant: null })
    expect(noms(await lit(`/playlist/${ID_MIXE}`))).toEqual(['Titre 3', 'Titre 2', 'Titre 1'])
  })

  it('ajoute une piste, un titre du catalogue et un texte ; refuse les doublons en douceur ; télécharge si demandé', async () => {
    const { lit, ID_MIXE, noms, agit, json, demandes } = await monte()
    const r = await agit('playlistAjouter', { id: ID_MIXE, titres: [{ piste: ID(5) }, { piste: ID(1) }, { cat: 42 }, { artiste: 'Sigma', titre: 'Neuf\n#EXTINF:0,x' }, { artiste: 'absent', titre: 'PERDU' }], telecharger: true })
    expect([r.ajoutes, r.deja]).toEqual([3, 2])
    expect(noms(await lit(`/playlist/${ID_MIXE}`)).slice(5)).toEqual(['Titre 5', '(Cat 42)', '(Neuf #EXTINF:0,x)'])
    expect(json().tracks.slice(5)).toEqual([{ artist: 'Alpha', title: 'Titre 5', piste: ID(5) }, { artist: 'Omega', title: 'Cat 42', cat: 42 }, { artist: 'Sigma', title: 'Neuf #EXTINF:0,x' }])
    await tick(20)
    expect(demandes.map((l) => l.map((x) => x.titre))).toEqual([['Cat 42', 'Neuf #EXTINF:0,x']])
    expect((await agit('playlistAjouter', { id: ID_MIXE, titres: [{ cat: 42 }] })).ajoutes).toBe(0)
  })

  it('renomme : fichiers déplacés, ancien .m3u8 copié puis retiré, même id, vieil id Jellyfin encore bon, puis annule', async () => {
    const { lit, ID_MIXE, noms, agit, json, man, m3u8, jf } = await monte()
    const avant = readFileSync(join(man, 'Mixe.json'), 'utf8')
    expect((await agit('playlistRenommer', { id: ID_MIXE, nom: 'Été  2026' })).id).toBe(ID_MIXE)
    expect(json('Été 2026')).toMatchObject({ name: 'Été 2026', title: 'Été 2026 🔥', id: ID_MIXE })
    expect(readdirSync(man).sort()).toEqual(['Mixe.json.bak-2026', 'Été 2026.json'])
    expect(readdirSync(m3u8)).toEqual(['Été 2026.m3u8'])
    expect(readdirSync(join(t.ctx.dataDir, 'playlists', 'm3u8'))).toHaveLength(1)
    jf.listes.delete(MIXE) // Jellyfin a oublié l'ancienne
    expect(noms(await lit(`/playlist/${MIXE}`))[0]).toBe('Titre 1')
    expect((await lit<Playlist[]>('/playlists')).map((p) => p.nom)).toEqual(['Été 2026', 'Jazz'])
    await agit('playlistAnnuler', { id: ID_MIXE })
    expect(readFileSync(join(man, 'Mixe.json'), 'utf8')).toBe(avant)
    expect(readdirSync(m3u8)).toEqual(['Mixe.m3u8'])
    expect((await lit(`/playlist/${ID_MIXE}`)).playlist.nom).toBe('Mixe')
    await expect(agit('playlistAnnuler', { id: ID_MIXE })).rejects.toThrow('rien à annuler')
  })

  it('refuse les noms dangereux ou déjà pris', async () => {
    const { ID_MIXE, agit, man } = await monte()
    for (const nom of ['', '../x', 'a/b', 'a\\b', '.cache', 'x'.repeat(81), null]) await expect(agit('playlistRenommer', { id: ID_MIXE, nom }), String(nom)).rejects.toThrow()
    for (const nom of ['mïxe', 'JAZZ']) await expect(agit('playlistCreer', { nom })).rejects.toThrow('déjà une playlist')
    expect(readdirSync(man).sort()).toEqual(['Mixe.json', 'Mixe.json.bak-2026'])
    expect(nomValide('  AC DC\u0000 ')).toBe('AC DC')
  })

  it('crée, supprime vers la corbeille, restaure avec le même id', async () => {
    const { lit, agit, json, noms, man, m3u8 } = await monte()
    const a = await agit('playlistCreer', { nom: 'Route', titres: [{ piste: ID(2) }, { artiste: 'Zeta', titre: 'Loin' }], source: 'https://open.spotify.com/playlist/x' })
    expect(json('Route')).toMatchObject({ id: a.id, name: 'Route', title: 'Route', source: 'https://open.spotify.com/playlist/x', created: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })
    expect(noms(await lit(`/playlist/${a.id}`))).toEqual(['Titre 2', '(Loin)'])
    writeFileSync(join(m3u8, 'Route.m3u8'), '#EXTM3U\n')
    const { corbeille } = await agit('playlistSupprimer', { id: a.id })
    expect([existsSync(join(man, 'Route.json')), existsSync(join(m3u8, 'Route.m3u8'))]).toEqual([false, false])
    expect((await t.app.inject({ url: `/api/b/musique/playlist/${a.id}` })).statusCode).toBe(404)
    for (const c of ['../x', '1-m', null]) await expect(agit('playlistRestaurer', { corbeille: c })).rejects.toThrow()
    expect((await agit('playlistRestaurer', { corbeille })).id).toBe(a.id)
    expect(noms(await lit(`/playlist/${a.id}`))).toEqual(['Titre 2', '(Loin)'])
    await agit('playlistSupprimer', { id: a.id })
    expect((await agit('playlistCreer', { nom: 'Route' })).id).not.toBe(a.id) // l'id de la corbeille reste réservé
  })

  it('le majordome écrit au même moment : on recommence sur son fichier, ou on refuse si l’écran a une version', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-test-man-'))
    const f = join(dir, 'a.json')
    const ecris = (titres: string[]) => writeFileSync(f, JSON.stringify({ name: 'a', tracks: titres.map((title) => ({ artist: 'x', title })) }))
    ecris(['un'])
    let coup: (() => void) | null = () => ecris(['un', 'du majordome'])
    const man = makeManifestes({ dir, copies: makeCopies(join(dir, 'c'), Date.now), verrou: makeVerrou(), log: () => {}, avantEcriture: async () => (coup?.(), void (coup = null)) })
    const ajoute = (title: string) => (json: Record<string, unknown>) => (json.tracks = [...(json.tracks as unknown[]), { artist: 'x', title }], true)
    const [m] = await man.lireTout()
    await man.modifie(m.id, undefined, ajoute('de l’utilisateur'))
    const titres = () => JSON.parse(readFileSync(f, 'utf8')).tracks.map((x: Faux) => x.title)
    expect(titres()).toEqual(['un', 'du majordome', 'de l’utilisateur'])
    coup = () => ecris(['autre'])
    await expect(man.modifie(m.id, (await man.trouve(m.id)).version, ajoute('non'))).rejects.toThrow('changé ailleurs')
    expect(titres()).toEqual(['autre'])
    ecris(['base'])
    await Promise.all(Array.from({ length: 40 }, (_, i) => man.modifie(m.id, undefined, ajoute(`p${i}`)).catch(() => man.modifie(m.id, undefined, ajoute(`p${i}`)))))
    expect(titres()).toHaveLength(41) // aucune perdue
    expect(readdirSync(join(dir, 'c', readdirSync(join(dir, 'c'))[0]))).toHaveLength(30)
    expect(readdirSync(dir).filter((x) => x.endsWith('.part'))).toEqual([])
  })

  it('rebâtit une seule fois pour plusieurs modifications, jamais deux à la fois, sans faire attendre l’écran', async () => {
    let enCours = 0, max = 0
    const passages: string[][] = []
    const { ID_MIXE, agit, jf } = await monte({
      rebatir: 'python3 /faux/rebuild.py',
      run: async (cmd, args) => {
        passages.push([cmd, ...args])
        max = Math.max(max, ++enCours)
        await tick(2200)
        enCours--
        return { stdout: '', stderr: '', code: 0 }
      },
    })
    const debut = Date.now()
    for (const n of [4, 5, 6]) await agit('playlistAjouter', { id: ID_MIXE, titres: [{ piste: ID(n) }] })
    expect(Date.now() - debut).toBeLessThan(1000)
    await tick(1700)
    expect(passages).toEqual([['python3', '/faux/rebuild.py']])
    await agit('playlistAjouter', { id: ID_MIXE, titres: [{ artiste: 'Q', titre: 'R' }] })
    await tick(6500)
    expect([passages.length, max]).toEqual([2, 1])
    expect(jf.ecritures.filter((e) => e.p.endsWith('/Refresh')).map((e) => [e.p, e.q.get('metadataRefreshMode'), e.q.has('replaceAllMetadata')])).toEqual([[`/Items/${MIXE}/Refresh`, 'Default', false], [`/Items/${MIXE}/Refresh`, 'Default', false]])
  }, 20_000)

  it('télécharge les manquants, et une demande prête relance le majordome', async () => {
    const run = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }))
    const { ID_MIXE, agit, demandes, lit, c } = await monte({ rebatir: 'rebatir', run })
    await agit('playlistAjouter', { id: ID_MIXE, titres: [{ artiste: 'Introuvable', titre: 'Rien' }] })
    expect(await agit('playlistTelecharger', { id: ID_MIXE })).toMatchObject({ id: ID_MIXE, ajoutees: 1, introuvables: 1 })
    expect(demandes[0][0].titre).toBe('Perdu')
    expect((await lit(`/playlist/${ID_MIXE}`)).rangees[1]).toMatchObject({ manque: { titre: 'Perdu', cat: 5000 } })
    await tick(1700)
    run.mockClear()
    const v = c.value('musique:playlists').v
    outils.demandePrete!({ id: 'd', cat: cat(5000, 'Perdu', 'Absent'), etat: 'prete', le: 1, piste: { id: ID(6), titre: 'Perdu', artiste: 'Absent', duree: 200, qualite: 'flac' } })
    await tick(1700)
    expect(run).toHaveBeenCalledTimes(1)
    expect(c.value('musique:playlists').v).toBeGreaterThan(v)
  }, 10_000)
})

describe('playlists natives de Jellyfin', () => {
  it('déplace, retire, renomme et annule, sans les routes refusées à une clé d’API', async () => {
    const { lit, agit, jf } = await monte()
    const ids = () => jf.listes.get(JAZZ)!.ids.map((x) => parseInt(x, 16))
    let r = await agit('playlistDeplacer', { id: JAZZ, version: (await lit(`/playlist/${JAZZ}`)).version, cle: ID(4), avant: ID(2) })
    expect(ids()).toEqual([1, 4, 2, 3])
    r = await agit('playlistDeplacer', { id: JAZZ, version: r.version, cle: ID(1), avant: null })
    expect(ids()).toEqual([4, 2, 3, 1])
    r = await agit('playlistRetirer', { id: JAZZ, version: r.version, cles: [ID(2), ID(1)] })
    expect(ids()).toEqual([4, 3])
    await expect(agit('playlistRetirer', { id: JAZZ, version: 'vieille', cles: [ID(3)] })).rejects.toThrow('changé ailleurs')
    await agit('playlistRenommer', { id: JAZZ, nom: 'Jazz doux' })
    expect(jf.ecritures.at(-1)).toMatchObject({ m: 'POST', p: `/Items/${JAZZ}`, corps: { Name: 'Jazz doux', Overview: 'à garder' } })
    await agit('playlistAnnuler', { id: JAZZ })
    expect(jf.listes.get(JAZZ)!.nom).toBe('Jazz')
    await agit('playlistAnnuler', { id: JAZZ })
    expect(ids()).toEqual([4, 2, 3, 1])
    jf.listes.get(JAZZ)!.ids.push(ID(5)) // L’utilisateur, dans Finamp
    await expect(agit('playlistAnnuler', { id: JAZZ })).rejects.toThrow('changé ailleurs')
    expect(jf.ecritures.some((e) => e.m === 'DELETE' && e.p.startsWith('/Items/'))).toBe(false)
  })

  it('un titre à télécharger attend, entre quand il est prêt, et le FLAC remplace la copie YouTube à sa place', async () => {
    const { lit, agit, jf, demandes, noms } = await monte()
    const r = await agit('playlistAjouter', { id: JAZZ, titres: [{ cat: 42 }, { piste: ID(1) }, { artiste: 'Introuvable', titre: 'x' }], telecharger: true })
    expect([r.ajoutes, r.deja, r.introuvables]).toEqual([1, 1, 1])
    await tick(20)
    expect(demandes[0].map((x) => x.cat)).toEqual([42])
    expect(noms(await lit(`/playlist/${JAZZ}`)).at(-1)).toBe('(Cat 42)')
    expect(jf.listes.get(JAZZ)!.ids).toHaveLength(4)
    const prete = (n: number, chercheMieux: boolean): Demande => ({ id: 'd', cat: cat(42, 'Cat 42'), etat: 'prete', le: 1, chercheMieux, piste: { id: ID(n), titre: 'Cat 42', artiste: 'Omega', duree: 200, qualite: chercheMieux ? 'youtube' : 'flac' } })
    outils.demandePrete!(prete(5, true))
    await tick(50)
    await agit('playlistAjouter', { id: JAZZ, titres: [{ piste: ID(6) }] })
    expect(jf.listes.get(JAZZ)!.ids).toEqual([ID(1), ID(2), ID(3), ID(4), ID(5), ID(6)])
    jf.pistes.push(chanson(7, 'Omega', 'Cat 42'))
    outils.demandePrete!(prete(7, false))
    await tick(50)
    expect(jf.listes.get(JAZZ)!.ids).toEqual([ID(1), ID(2), ID(3), ID(4), ID(7), ID(6)])
    await agit('playlistAnnuler', { id: JAZZ }) // l'arrivée du FLAC n'a pas bloqué « annuler »
  })

  it('supprime la playlist, la restaure ; une panne au milieu se rattrape avec « annuler »', async () => {
    const { lit, agit, jf, noms } = await monte()
    const { corbeille } = await agit('playlistSupprimer', { id: JAZZ })
    expect(jf.listes.has(JAZZ)).toBe(false)
    const { id } = await agit('playlistRestaurer', { corbeille })
    expect(noms(await lit(`/playlist/${id}`))).toEqual(['Titre 1', 'Titre 2', 'Titre 3', 'Titre 4'])
    const p = await lit(`/playlist/${id}`)
    jf.o.panne = (m, c) => m === 'POST' && c.endsWith('/Items')
    await expect(agit('playlistDeplacer', { id, version: p.version, cle: ID(4), avant: ID(1) })).rejects.toThrow('Jellyfin')
    expect(jf.listes.get(id)!.ids).toHaveLength(3)
    jf.o.panne = null
    await agit('playlistAnnuler', { id })
    expect(jf.listes.get(id)!.ids).toEqual([ID(1), ID(2), ID(3), ID(4)])
  })

  it('le client Jellyfin refuse d’effacer autre chose qu’une playlist à lui', async () => {
    const cas: [Faux | null, boolean][] = [
      [{ Type: 'Playlist', Path: '/config/data/playlists/Jazz' }, true],
      [{ Type: 'Audio', Path: '/config/data/playlists/Jazz' }, false],
      [{ Type: 'MusicAlbum', Path: '/media/music/A' }, false],
      [{ Type: 'Playlist', Path: '/media/music/Playlists/Mixe.m3u8' }, false],
      [{ Type: 'Playlist', Path: '/config/../media/music/A/x.flac' }, false],
      [{ Type: 'Playlist', Path: '/MEDIA/Music/x' }, false],
      [{ Type: 'Playlist', Path: '/media/music' }, false],
      [{ Type: 'Playlist', Path: '/media' }, false],
      [{ Type: 'Playlist', Path: '/' }, false],
      [{ Type: 'Playlist' }, false],
      [null, false],
    ]
    for (const [i, ok] of cas) {
      expect(refusDEffacer(i as any, '/media/music') === null, JSON.stringify(i)).toBe(ok)
      const effaces: string[] = []
      const jf = makeJellyfin({
        base: 'http://faux', cle: 'x', utilisateur: 'Alex',
        fetch: (async (u: string, init: RequestInit = {}) => {
          if (init.method === 'DELETE') effaces.push(u)
          return String(u).endsWith('/Users') ? Response.json([{ Id: MOI, Name: 'Alex' }]) : Response.json({ Id: ID(9), ...i })
        }) as any,
      })
      const p = jf.supprimerPlaylist(ID(9), '/media/music')
      if (ok) await p
      else await expect(p).rejects.toThrow('je n’y touche pas')
      expect(effaces).toHaveLength(ok ? 1 : 0)
      await expect(jf.supprimerPlaylist(ID(8), '/media/music')).rejects.toThrow('autre élément')
    }
  })
})

describe('import', () => {
  it('aperçu d’un texte : rien n’est créé ni demandé', async () => {
    const { man, demandes, jf } = await monte()
    const r = await t.app.inject({ method: 'POST', url: '/api/b/musique/playlists/apercu', payload: { texte: '1. Alpha - Titre 1\n\nOmega – Nouvelle\nIntrouvable - Rien\nSans tiret' } })
    const a = r.json()
    expect(a.titres.map((x: Faux) => [x.artiste, x.titre, x.ici?.id, x.cat?.titre])).toEqual([['Alpha', 'Titre 1', ID(1), undefined], ['Omega', 'Nouvelle', undefined, 'Nouvelle'], ['Introuvable', 'Rien', undefined, undefined], ['', 'Sans tiret', undefined, undefined]])
    expect(a.tronque).toBeUndefined()
    expect([readdirSync(man).length, demandes.length, jf.ecritures.length]).toEqual([2, 0, 0])
    const long = await t.app.inject({ method: 'POST', url: '/api/b/musique/playlists/apercu', payload: { texte: Array(501).fill('Alpha - Titre 1').join('\n') } })
    expect([long.json().titres.length, long.json().tronque]).toEqual([500, true])
  })

  it('Spotify : le lien est vérifié et passé en argument ; une erreur ne répète pas la sortie du script', async () => {
    const appels: string[][] = []
    let sortie = { stdout: JSON.stringify({ nom: 'Été', titres: [{ artist: 'Alpha', title: 'Titre 2' }], tronque: true }), stderr: '', code: 0 }
    await monte({ run: async (cmd, args) => (appels.push([cmd, ...args]), sortie) })
    const demande = (lien: string) => t.app.inject({ method: 'POST', url: '/api/b/musique/playlists/apercu', payload: { lien } })
    const id = '5KsgfcObmBLeRTkm1a8Ars'
    expect((await demande(`https://open.spotify.com/intl-fr/playlist/${id}?si=$(touch x)`)).statusCode).toBe(400)
    const r = (await demande(`https://open.spotify.com/playlist/${id}?si=abc`)).json()
    expect([r.nom, r.tronque, r.titres[0].ici.id]).toEqual(['Été', true, ID(2)])
    expect(appels).toHaveLength(1)
    expect(appels[0].slice(-2)).toEqual(['/faux/spotify_playlist.py', `https://open.spotify.com/playlist/${id}`])
    for (const l of ['https://open.spotify.com/album/5KsgfcObmBLeRTkm1a8Ars', `https://evil.com/playlist/${id}`, `http://open.spotify.com/playlist/${id}`, '--help']) expect((await demande(l)).statusCode, l).toBe(400)
    sortie = { stdout: '', stderr: 'APIFY_TOKEN=secret', code: 1 }
    const e = await demande('https://open.spotify.com/playlist/0000000000000000000000')
    expect([e.statusCode, e.body.includes('secret')]).toEqual([400, false])
    expect(idSpotify(`spotify:playlist:${id}`)).toBe(id)
    expect(lireTexte('A\tB\n99 Luftballons - Nena')).toEqual([{ artiste: 'A', titre: 'B' }, { artiste: '99 Luftballons', titre: 'Nena' }])
  })
})

describe('petites fonctions', () => {
  it('planifie : retirer puis insérer donne toujours la liste voulue, même avec des doublons', () => {
    let g = 7
    const rng = (n: number) => (g = (g * 48271) % 2147483647) % n
    for (let k = 0; k < 400; k++) {
      const l = () => Array.from({ length: rng(9) }, () => 'abcdef'[rng(6)])
      const a = l(), b = l()
      const { retirer, inserer } = planifie(a, b)
      const r = a.filter((x) => !retirer.includes(x))
      for (const x of inserer) r.splice(x.rang, 0, ...x.ids)
      expect(r, `${a} → ${b}`).toEqual(b)
    }
    expect(planifie([...'abcd'], [...'adbc'])).toEqual({ retirer: ['d'], inserer: [{ rang: 1, ids: ['d'] }] })
  })
  it('pourMajordome : écrit ce que le majordome retrouvera par le chemin', () => {
    expect(pourMajordome({ artiste: 'Koba LaD, Niska', titre: 'RR 9.1' }, 'Koba LaD/L’Affranchi (2019)/Koba LaD - L’Affranchi - 14 - RR 9.1.flac')).toEqual({ artiste: 'Koba LaD, Niska', titre: 'RR 9.1' })
    expect(pourMajordome({ artiste: 'Nina Simone', titre: 'Feeling Good' }, 'Various Artists/Jazz/Various Artists - Jazz - 03 - Feeling Good.flac').artiste).toBe('Various Artists')
  })
  it('lireM3u8 : plusieurs fois le même titre, fins de ligne Windows', () => {
    expect([...lireM3u8('#EXTM3U\r\n#EXTINF:-1,A, B - x\r\n../a.flac\r\n#EXTINF:-1,A, B - x\r\n../b.flac\r\n')]).toEqual([['A, B - x', ['../a.flac', '../b.flac']]])
  })
})
