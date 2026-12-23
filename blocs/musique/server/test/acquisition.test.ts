import { mkdirSync, mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Run } from '../../../../server/src/types.ts'
import type { Demande, Piste, Qualite } from '../../types.ts'
import { acquisition } from '../acquisition.ts'
import { adresseDeezer } from '../catalogue.ts'
import type { Outils } from '../jellyfin.ts'
import { cleSlskd } from '../soulseek.ts'

/* ---------- Un faux monde : Deezer, slskd, Lidarr, ffmpeg et docker. Jamais les vrais. ---------- */

const MD5 = '5718f7c81c27e0b2417e2a4c45224f8a'
const YML = '# web:\n#   authentication:\n#     api_keys:\n#       soularr:\n#         key: fausse\nweb:\n  authentication:\n    api_keys:\n      soularr:\n        key: cle-slskd\n        role: readwrite\n'

type Partage = { user: string; nom: string; size?: number; length?: number; bitRate?: number; libre?: boolean; sort?: 'ok' | 'refuse' | 'traine' | 'bloque' }

function monde() {
  const racine = mkdtempSync(join(tmpdir(), 'orbite-acq-'))
  const dl = join(racine, 'slskd'), yt = join(racine, 'yt'), nas = join(racine, 'nas'), lib = join(nas, 'media', 'music')
  for (const x of [dl, yt, lib]) mkdirSync(x, { recursive: true })
  writeFileSync(join(racine, 'slskd.yml'), YML)
  writeFileSync(join(racine, 'config.xml'), '<Config><ApiKey>cle-lidarr</ApiKey></Config>')

  const m = {
    racine, lib, t: 1_800_000_000_000,
    appels: [] as { methode: string; url: string; corps?: any; h: Record<string, string> }[],
    runs: [] as string[][],
    partages: [] as Partage[],
    coince: false,
    deezerMort: false,
    youtube: true,
    lidarrA: false,
    dureeReelle: 200,
    transferts: new Map<string, { p: Partage; tours: number }>(),
    evenements: [] as unknown[],
    biblio: new Map<string, Piste>(),
    fini: [] as string[],
  }
  const piste = (n: number, titre = `Titre ${['zéro', 'un', 'deux', 'trois'][n] ?? n}`, album = 10) => ({
    id: n, title: titre, duration: 200, isrc: 'X', preview: `https://cdnt-preview.dzcdn.net/api/${n}.mp3?exp=1`, track_position: n, disk_number: 1,
    artist: { id: 7, name: 'Testeur' }, contributors: [{ id: 7, name: 'Testeur' }],
    album: { id: album, title: `Album ${album}`, md5_image: MD5, release_date: '2020-01-01' },
  })
  const deezer = (u: URL) => {
    const p = u.pathname
    let r: RegExpExecArray | null
    if (p === '/search') return { data: [piste(1), piste(2)] }
    if (p === '/search/album') return { data: [{ id: 10, title: 'Album 10', md5_image: MD5, nb_tracks: 2, record_type: 'album', artist: { id: 7, name: 'Testeur' } }] }
    if (p === '/search/artist') return { data: [{ id: 7, name: 'Testeur', nb_album: 2 }] }
    if ((r = /^\/track\/(\d+)$/.exec(p))) return Number(r[1]) < 100 ? piste(Number(r[1])) : { error: { code: 800 } }
    if ((r = /^\/album\/(\d+)$/.exec(p))) return { id: Number(r[1]), title: `Album ${r[1]}`, md5_image: MD5, nb_tracks: 2, release_date: '2020-01-01', artist: { id: 7, name: 'Testeur' } }
    if ((r = /^\/album\/(\d+)\/tracks$/.exec(p))) return { data: (r[1] === '10' ? [1, 2] : [3, 4]).map((n) => ({ ...piste(n === 4 ? 40 : n, n === 4 ? 'Titre un' : undefined), album: undefined })) }
    if (p === '/artist/7') return { id: 7, name: 'Testeur' }
    if (p === '/artist/7/albums') return { data: [{ id: 11, title: 'Single', record_type: 'single' }, { id: 10, title: 'Album 10', record_type: 'album' }, { id: 12, title: 'Best of', record_type: 'compile' }] }
    if (p === '/artist/7/top') return { data: [piste(1)] }
    return { error: { code: 800 } }
  }
  const slskd = (methode: string, p: string, corps: any) => {
    let r: RegExpExecArray | null
    if (p === '/application') return Response.json({ server: { isLoggedIn: true } })
    if (p === '/searches') return m.coince ? new Response('non', { status: 409 }) : Response.json({ id: corps.id })
    if (/^\/searches\/[^/]+$/.test(p)) return methode === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ isComplete: true, responseCount: m.partages.length })
    if (/\/responses$/.test(p))
      return Response.json(m.partages.map((x) => ({
        username: x.user, hasFreeUploadSlot: x.libre ?? true, queueLength: 0, uploadSpeed: 1e6, fileCount: 1, lockedFileCount: 0, lockedFiles: [],
        files: [{ filename: x.nom, size: x.size ?? 25_000_000, length: x.length ?? 200, bitRate: x.bitRate, code: 1, extension: '', isLocked: false }],
      })))
    if (p === '/events') return Response.json(m.evenements)
    if ((r = /^\/transfers\/downloads\/([^/]+)$/.exec(p)) && methode === 'POST') {
      const x = m.partages.find((y) => y.user === decodeURIComponent(r![1]) && y.nom === corps[0].filename)!
      const id = `t-${m.transferts.size + 1}`
      m.transferts.set(id, { p: x, tours: 0 })
      return Response.json({ enqueued: [{ id }], failed: [] }, { status: 201 })
    }
    if ((r = /^\/transfers\/downloads\/[^/]+\/([^/]+)$/.exec(p))) {
      if (methode === 'DELETE') return new Response(null, { status: 204 })
      const t = m.transferts.get(r[1])!
      const size = t.p.size ?? 25_000_000
      t.tours++
      if (t.p.sort === 'refuse') return Response.json({ id: r[1], state: 'Completed, Rejected', size, bytesTransferred: 0 })
      if (t.p.sort === 'traine') return Response.json({ id: r[1], state: 'Queued, Remotely', size, bytesTransferred: 0, placeInQueue: 12 })
      if (t.p.sort === 'bloque') return Response.json({ id: r[1], state: 'InProgress', size, bytesTransferred: 1000 })
      if (t.tours < 3) return Response.json({ id: r[1], state: 'InProgress', size, bytesTransferred: (size * t.tours) / 3 })
      const [nom, dossier] = t.p.nom.split('\\').reverse()
      const f = join(dl, dossier, nom)
      mkdirSync(dirname(f), { recursive: true })
      writeFileSync(f, '')
      truncateSync(f, size)
      m.evenements.unshift({ type: 'DownloadFileComplete', data: JSON.stringify({ localFilename: `/downloads/${dossier}/${nom}`, transfer: { id: r[1] } }) })
      return Response.json({ id: r[1], state: 'Completed, Succeeded', size, bytesTransferred: size })
    }
    return new Response('?', { status: 404 })
  }
  let ajoute = false
  const lidarr = (methode: string, u: URL) => {
    const p = u.pathname.slice('/api/v1'.length)
    const artiste = { artistName: 'Testeur', foreignArtistId: 'mb-7' }
    const album = { id: 5, title: 'Album 10', foreignAlbumId: 'al-10', albumType: 'Album', monitored: false }
    if (p === '/album/lookup') return Response.json(m.lidarrA ? [{ ...album, id: undefined, artist: artiste }, { ...album, artist: { artistName: 'Autre', foreignArtistId: 'x' } }] : [])
    if (p === '/artist' && methode === 'POST') return (ajoute = true), Response.json({ ...artiste, id: 3 })
    if (p === '/artist') return Response.json(ajoute ? [{ ...artiste, id: 3 }] : [])
    if (p === '/artist/lookup') return Response.json([artiste])
    if (p === '/qualityprofile') return Response.json([{ id: 1, name: 'Any' }, { id: 2, name: 'Lossless' }])
    if (p === '/metadataprofile') return Response.json([{ id: 1, name: 'Standard' }, { id: 3, name: 'Tout' }])
    if (p === '/rootfolder') return Response.json([{ path: '/data/media/music' }])
    if (p === '/command') return Response.json(methode === 'POST' ? { id: 99 } : [{ id: 99, name: 'AlbumSearch', status: 'completed' }])
    if (p === '/album/monitor') return Response.json({})
    if (p === '/album') return Response.json([album])
    if (p === '/queue') return Response.json({ records: [] })
    const cherche = m.appels.some((a) => a.corps?.name === 'AlbumSearch')
    if (p === '/track') return Response.json([{ title: 'Titre un', duration: 200_000, hasFile: cherche, trackFileId: 8 }])
    if (p === '/trackfile/8') return Response.json({ path: '/data/media/music/Testeur/Album 10/un.flac' })
    return new Response('?', { status: 404 })
  }
  const fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const u = new URL(String(input))
    const corps = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    m.appels.push({ methode: init.method ?? 'GET', url: u.href, corps, h: Object.fromEntries(new Headers(init.headers).entries()) })
    init.signal?.throwIfAborted()
    if (u.hostname === 'api.deezer.com') {
      if (m.deezerMort) throw new Error('panne')
      return Response.json(deezer(u))
    }
    if (u.hostname === 'cdn-images.dzcdn.net') return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { 'content-type': 'image/jpeg' } })
    if (u.hostname.endsWith('dzcdn.net')) return new Response('son', { status: 206, headers: { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-2/900', 'content-length': '3' } })
    if (u.port === '5030') return slskd(init.method ?? 'GET', u.pathname.slice('/api/v0'.length), corps)
    if (u.port === '8686') return lidarr(init.method ?? 'GET', u)
    throw new Error(`appel imprévu : ${u.href}`)
  }) as typeof globalThis.fetch

  const run: Run = async (cmd, args) => {
    m.runs.push([cmd, ...args])
    const ok = (stdout = '') => ({ stdout, stderr: '', code: 0 })
    if (cmd === 'ffprobe') {
      const f = args.at(-1)!
      const codec = /\.mp3|mp3/.test(f) ? 'mp3' : /m4a|yt\//.test(f) ? 'aac' : 'flac'
      return ok(JSON.stringify({ streams: [{ codec_type: 'audio', codec_name: codec, bit_rate: '320000' }], format: { duration: String(m.dureeReelle) } }))
    }
    if (cmd === 'nice') return ok(`out_time_us=${m.dureeReelle * 1e6}\n`)
    if (cmd === 'ffmpeg') return writeFileSync(args.at(-1)!, 'son'), ok()
    if (cmd === 'docker') {
      if (!m.youtube) return { stdout: '', stderr: '', code: 1 }
      const o = args[args.indexOf('-o') + 1].replace('%(id)s', 'abcdefghijk').replace('%(ext)s', 'm4a')
      mkdirSync(join(yt, 'orbite'), { recursive: true })
      writeFileSync(o.replace('/music', yt), 'son')
      return { ...ok(`abcdefghijk|${o}\n`), code: 101 }
    }
    throw new Error(`run imprévu : ${cmd}`)
  }

  const outils: Outils = {
    chercherIci: async () => ({ pistes: [], albums: [], artistes: [] }),
    trouver: async (_a, titre) => m.biblio.get(titre) ?? null,
    piste: async (id) => [...m.biblio.values()].find((p) => p.id === id) ?? null,
    signalerFichier: async () => {},
    attendreFichier: async (f) => {
      m.fini.push(f)
      return { id: `id-${m.fini.length}`, titre: 'x', artiste: 'Testeur', duree: 200, qualite: (/YouTube/.test(f) ? 'youtube' : /mp3$/.test(f) ? '320' : 'flac') as Qualite }
    },
  }
  return { m, fetch, run, outils }
}

const FLAC: Partage = { user: 'Bon Gars/1', nom: '@@x\\Testeur\\Album 10\\01 - Titre un.flac' }
const MP3: Partage = { user: 'mp3', nom: '@@y\\Testeur\\Album 10\\01 - Titre un.mp3', size: 8_000_000, bitRate: 320 }

describe('acquisition', () => {
  let w: ReturnType<typeof monde>
  let t: TestContext
  const ouvertes: TestContext[] = []
  const ouvre = async (dataDir?: string) => {
    t = makeTestContext('musique', {
      fetch: w.fetch, run: w.run, now: () => w.m.t,
      blocConfig: { racineHote: w.m.lib, slskdCle: join(w.m.racine, 'slskd.yml'), slskdHote: join(w.m.racine, 'slskd'), lidarrCle: join(w.m.racine, 'config.xml'), lidarrHote: join(w.m.racine, 'nas'), youtubeHote: join(w.m.racine, 'yt') },
    })
    ouvertes.push(t)
    if (dataDir) t.ctx.dataDir = dataDir
    // Le temps n'avance que quand le serveur dort.
    await acquisition(t.ctx, w.outils, { rythme: 1, dort: async (ms, s) => { s?.throwIfAborted(); w.m.t += ms; await tick(0); s?.throwIfAborted() } })
    const c = t.client()
    c.sub('musique:telechargements')
    const liste = () => c.value<Demande[]>('musique:telechargements') ?? []
    return { c, liste, attends: async (ok: (l: Demande[]) => boolean) => {
      for (let i = 0; i < 600; i++) {
        if (ok(liste())) return liste()
        await tick(5)
      }
      throw new Error(`jamais arrivé : ${JSON.stringify(liste().map((x) => [x.cat.titre, x.etat, x.detail]))}`)
    } }
  }
  beforeEach(() => void (w = monde()))
  afterEach(async () => {
    for (const x of ouvertes.splice(0)) await x.close()
  })
  const postes = (re: RegExp) => w.m.appels.filter((a) => a.methode !== 'GET' && re.test(a.url))

  it('sans demande, rien ne démarre', async () => {
    const o = await ouvre()
    await tick(30)
    expect(w.m.appels).toEqual([])
    expect(w.m.runs).toEqual([])
    expect(o.liste()).toEqual([])
  })

  it('prend le FLAC sur Soulseek, le range et le rend prêt ; ni Lidarr ni YouTube', async () => {
    w.m.partages = [MP3, FLAC]
    const o = await ouvre()
    const r = await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    expect(r).toMatchObject({ ajoutees: 1, deja: 0 })
    const [d] = await o.attends((l) => l[0]?.etat === 'prete')
    expect(d).toMatchObject({ id: r.ids[0], source: 'soulseek', qualite: 'flac', piste: { id: 'id-1' }, cat: { cat: 1, titre: 'Titre un' } })
    expect(Object.keys(d)).not.toContain('refus')
    expect(w.m.fini[0]).toBe(join(w.m.lib, 'Testeur', 'Album 10 (2020)', 'Testeur - Album 10 - 01 - Titre un.flac'))
    expect(postes(/8686/)).toEqual([])
    expect(w.m.runs.some((x) => x[0] === 'docker')).toBe(false)
    expect(postes(/transfers/)[0].url).toContain('/transfers/downloads/Bon%20Gars%2F1')
    const recherche = postes(/searches$/)[0]
    expect(recherche.h['x-api-key']).toBe('cle-slskd')
    expect(postes(/searches\//).map((x) => [x.methode, x.url.split('/').at(-1)])).toContainEqual(['DELETE', recherche.corps.id])
  })

  it('passe au partageur suivant quand le premier refuse, bloque ou donne un mauvais fichier', async () => {
    const p = (user: string, sort: Partage['sort'], size: number): Partage => ({ ...FLAC, user, sort, size })
    w.m.partages = [p('a', 'refuse', 25e6), p('b', 'bloque', 26e6), p('c', 'ok', 27e6)]
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    await o.attends((l) => l[0]?.etat === 'prete')
    expect(postes(/transfers\/downloads\/\w$/).map((x) => x.url.at(-1))).toEqual(['a', 'b', 'c'])
    // On n'annule que notre propre transfert bloqué.
    expect(postes(/transfers/).filter((x) => x.methode === 'DELETE').map((x) => x.url.split('/').at(-1))).toEqual(['t-2?remove=true'])
  })

  it('sans FLAC : Lidarr d’abord, artiste sans surveiller sa discographie', async () => {
    w.m.partages = [MP3]
    w.m.lidarrA = true
    const f = join(w.m.lib, 'Testeur', 'Album 10', 'un.flac')
    mkdirSync(dirname(f), { recursive: true })
    writeFileSync(f, 'son')
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    const [d] = await o.attends((l) => l[0]?.etat === 'prete')
    expect(d).toMatchObject({ source: 'lidarr', qualite: 'flac' })
    expect(w.m.fini).toEqual([f])
    expect(postes(/artist$/)[0].corps).toMatchObject({ foreignArtistId: 'mb-7', qualityProfileId: 2, metadataProfileId: 3, monitorNewItems: 'none', addOptions: { monitor: 'none', searchForMissingAlbums: false } })
    expect(postes(/album\/monitor/)[0].corps).toEqual({ albumIds: [5], monitored: true })
    expect(postes(/transfers/)).toEqual([])
  })

  it('sans FLAC nulle part : MP3 320, et pas YouTube', async () => {
    w.m.partages = [MP3]
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    const [d] = await o.attends((l) => l[0]?.etat === 'prete')
    expect(d).toMatchObject({ source: 'soulseek', qualite: '320' })
    expect(d.chercheMieux).toBeUndefined()
    expect(w.m.runs.some((x) => x[0] === 'docker')).toBe(false)
  })

  it('YouTube en tout dernier, puis le FLAC remplace la copie dans la demande sans rien effacer', async () => {
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    const [d] = await o.attends((l) => !!l[0]?.chercheMieux)
    expect(d).toMatchObject({ etat: 'prete', source: 'youtube', qualite: 'youtube' })
    expect(w.m.fini[0]).toBe(join(w.m.lib, 'Testeur', 'Singles (YouTube)', 'Testeur - Titre un.m4a'))
    w.m.partages = [FLAC]
    await o.c.act('musique', 'reessayer', { id: d.id })
    const [e] = await o.attends((l) => l[0]?.qualite === 'flac')
    expect(e).toMatchObject({ etat: 'prete', piste: { id: 'id-2' } })
    expect(e.chercheMieux).toBeUndefined()
    expect(readFileSync(w.m.fini[0], 'utf8')).toBe('son')
  })

  it('dit clairement que slskd est coincé (409), continue ailleurs, puis efface l’alerte', async () => {
    w.m.coince = true
    w.m.youtube = false
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    const [d] = await o.attends((l) => l[0]?.etat === 'echec')
    expect(d.detail).toContain('coincé')
    expect(t.atoi()[0]).toMatchObject({ severity: 'caution', title: 'Soulseek ne marche pas' })
    w.m.coince = false
    w.m.partages = [FLAC]
    await o.c.act('musique', 'reessayer', { id: d.id })
    await o.attends((l) => l[0]?.etat === 'prete')
    expect(t.atoi()).toEqual([])
  })

  it('déjà dans la bibliothèque en FLAC : prête tout de suite ; un doublon rejoint la demande', async () => {
    w.m.biblio.set('Titre un', { id: 'ici', titre: 'Titre un', artiste: 'Testeur', duree: 200, qualite: 'flac' })
    const o = await ouvre()
    const a = await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    expect((await o.attends((l) => l.length === 1))[0]).toMatchObject({ etat: 'prete', qualite: 'flac', piste: { id: 'ici' } })
    const b = await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    expect(b.ids).toEqual(a.ids)
    expect(postes(/./)).toEqual([])
  })

  it('« mauvaise version » refuse ce fichier et en prend un autre', async () => {
    w.m.partages = [{ ...FLAC, user: 'a', size: 25e6 }, { ...FLAC, user: 'b', size: 25e6 }, { ...FLAC, user: 'c', size: 26e6, libre: false }]
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    const [d] = await o.attends((l) => l[0]?.etat === 'prete')
    await o.c.act('musique', 'mauvaise', { id: d.id })
    const [e] = await o.attends((l) => l[0]?.etat === 'prete' && l[0].piste?.id === 'id-2')
    expect(e.id).toBe(d.id)
    // « b » offre la même copie (même taille) : c'est « c » qui est choisi. Le premier fichier reste.
    expect(postes(/transfers\/downloads\/\w$/).map((x) => x.url.at(-1))).toEqual(['a', 'c'])
    expect(w.m.fini[1]).toMatch(/Titre un \(2\)\.flac$/)
    expect(readFileSync(w.m.fini[0], 'utf8')).toBe('son')
  })

  it('annuler coupe notre transfert et la file continue', async () => {
    w.m.partages = [{ ...FLAC, sort: 'traine' }]
    const o = await ouvre()
    const { ids } = await o.c.act('musique', 'telecharger', { type: 'piste', cat: 1 })
    await o.attends((l) => l[0]?.etat === 'telecharge')
    await o.c.act('musique', 'annuler', { id: ids[0] })
    await o.attends((l) => l[0]?.etat === 'annulee')
    await tick(30)
    expect(o.liste()[0].etat).toBe('annulee')
    expect(postes(/transfers/).at(-1)).toMatchObject({ methode: 'DELETE', url: expect.stringContaining('/t-1?remove=true') })
  })

  it('discographie : album par album, sans doublon ni compilation, sans les titres déjà là', async () => {
    w.m.biblio.set('Titre deux', { id: 'ici', titre: 'Titre deux', artiste: 'Testeur', duree: 200, qualite: 'flac' })
    w.m.youtube = false
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'artiste', cat: 7 })
    const l = await o.attends((x) => x.length === 2 && x.every((d) => d.etat === 'echec'))
    expect(l.map((d) => d.cat.cat).sort()).toEqual([1, 3]) // 40 = « Titre un » en single
    expect(w.m.appels.some((a) => a.url.includes('/album/12'))).toBe(false)
  })

  it('la file survit à un redémarrage et annule le transfert resté en route', async () => {
    w.m.partages = [{ ...FLAC, sort: 'traine' }]
    const o = await ouvre()
    await o.c.act('musique', 'telecharger', { type: 'album', cat: 10 })
    await o.attends((l) => l.some((d) => d.etat === 'telecharge'))
    const dir = t.ctx.dataDir
    await t.close()
    ouvertes.length = 0
    expect(JSON.parse(readFileSync(join(dir, 'telechargements.json'), 'utf8')).demandes).toHaveLength(2)
    w.m.partages = [FLAC, { ...FLAC, user: 'z', nom: 'Testeur\\Album 10\\02 - Titre deux.flac' }]
    const p = await ouvre(dir)
    const l = await p.attends((x) => x.length === 2 && x.every((d) => d.etat === 'prete'))
    expect(l.map((d) => d.cat.titre)).toEqual(['Titre un', 'Titre deux'])
  })

  it('un fichier de file abîmé est mis de côté', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-abime-'))
    writeFileSync(join(dir, 'telechargements.json'), '{oups')
    await ouvre(dir)
    expect(readFileSync(join(dir, 'telechargements.json.abime'), 'utf8')).toBe('{oups')
  })

  it('refuse une demande invalide avec un message clair', async () => {
    const o = await ouvre()
    await expect(o.c.act('musique', 'telecharger', { type: 'piste', cat: '../1' })).rejects.toThrow('reconnais')
    await expect(o.c.act('musique', 'telecharger', { type: 'piste', cat: 999 })).rejects.toThrow('Deezer')
    await expect(o.c.act('musique', 'annuler', { id: 'x' })).rejects.toThrow('existe plus')
  })

  it('/chercher : bibliothèque et Deezer ensemble, avec les pistes locales ; Deezer en panne = null', async () => {
    w.m.biblio.set('Titre deux', { id: 'ici', titre: 'Titre deux', artiste: 'Testeur', duree: 200, qualite: 'flac' })
    await ouvre()
    const r = (await t.app.inject({ url: '/api/b/musique/chercher?q=titre' })).json()
    expect(r.catalogue.pistes.map((p: any) => p.locale?.id)).toEqual([undefined, 'ici'])
    expect(r.catalogue.pistes[0]).toMatchObject({ cat: 1, artisteCat: 7, albumCat: 10, extrait: true, image: `/api/b/musique/catalogue/image/cover/${MD5}` })
    expect(JSON.stringify(r)).not.toContain('dzcdn')
    w.m.deezerMort = true
    expect((await t.app.inject({ url: '/api/b/musique/chercher?q=autre' })).json()).toMatchObject({ q: 'autre', catalogue: null, ici: { pistes: [] } })
    expect((await t.app.inject({ url: '/api/b/musique/chercher?q=' })).json().q).toBe('')
  })

  it('album, extrait et images : seulement par Orbite, seulement depuis Deezer', async () => {
    await ouvre()
    const al = (await t.app.inject({ url: '/api/b/musique/catalogue/album/10' })).json()
    expect(al.album).toMatchObject({ cat: 10, annee: 2020 })
    expect(al.pistes[0]).toMatchObject({ album: 'Album 10', albumCat: 10, no: 1 })
    expect((await t.app.inject({ url: '/api/b/musique/catalogue/album/x' })).statusCode).toBe(400)
    const ex = await t.app.inject({ url: '/api/b/musique/catalogue/extrait/1', headers: { range: 'bytes=0-2' } })
    expect([ex.statusCode, ex.headers['content-range'], ex.body]).toEqual([206, 'bytes 0-2/900', 'son'])
    expect((await t.app.inject({ url: '/api/b/musique/catalogue/extrait/999' })).statusCode).toBe(404)
    expect((await t.app.inject({ url: `/api/b/musique/catalogue/image/cover/${MD5}?t=300` })).headers['content-type']).toBe('image/jpeg')
    expect((await t.app.inject({ url: '/api/b/musique/catalogue/image/cover/..%2F..%2Fx' })).statusCode).toBe(404)
    expect(adresseDeezer('https://cdnt-preview.dzcdn.net/a.mp3')).toBeTruthy()
    for (const u of ['http://cdnt-preview.dzcdn.net/a', 'https://dzcdn.net.mechant.com/a', 'https://127.0.0.1/a', 'https://xdzcdn.net/a', undefined]) expect(adresseDeezer(u)).toBeNull()
  })
})

it('lit la clé de soularr dans slskd.yml, pas l’exemple commenté', () => {
  expect(cleSlskd(YML)).toBe('cle-slskd')
  expect(cleSlskd('web:\n  port: 5030\n')).toBeNull()
})
