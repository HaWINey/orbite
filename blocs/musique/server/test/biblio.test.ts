import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Run } from '../../../../server/src/types.ts'
import { lireSource } from '../biblio.ts'
import type { Outils } from '../jellyfin.ts'
import { register } from '../index.ts'
import { ficheDe } from '../repertoire.ts'

/* L'acquisition a ses propres tests : ici on attrape seulement les outils qu'elle reçoit. */
let outils: Outils
vi.mock('../acquisition.ts', () => ({ acquisition: (_: unknown, o: Outils) => void (outils = o) }))

const CLE = 'cle-tres-secrete'
const ID = (n: number) => n.toString(16).padStart(32, '0')
const MOI = ID(0xabc)

type Faux = Record<string, any>
const MP3 = [{ Bitrate: 200_000, MediaStreams: [{ Type: 'Audio', Codec: 'mp3', BitRate: 192_000 }] }]
/** Une piste comme Jellyfin la rend. */
const chanson = (n: number, artiste: string, album: number, extra: Faux = {}): Faux => ({
  Id: ID(n), Name: `Titre ${n}`, Type: 'Audio', RunTimeTicks: 200e7, ProductionYear: 1, IndexNumber: n,
  Path: `/media/music/${artiste}/Album ${album}/${artiste} - Titre ${n}.flac`,
  Artists: [artiste], ArtistItems: [{ Name: artiste, Id: ID(900 + artiste.charCodeAt(0)) }], AlbumArtist: artiste,
  Album: `Album ${album}`, AlbumId: ID(500 + album), AlbumPrimaryImageTag: 'x', ImageTags: { Primary: 'y' }, UserData: { IsFavorite: false }, ...extra,
})

/** Un faux Jellyfin : jamais le vrai dans les tests. */
function jellyfin(pistes: Faux[], o: { flux?: (h: Headers, signal?: AbortSignal) => Response; panne?: boolean } = {}) {
  const appels: { methode: string; url: URL; corps?: any }[] = []
  const favoris = new Set<string>()
  const autres: Faux[] = [
    { Id: ID(501), Name: 'Album 1', Type: 'MusicAlbum', AlbumArtist: 'Alpha', ImageTags: { Primary: 'z' }, ChildCount: 3, ProductionYear: 1999 },
    { Id: ID(700), Name: 'Québec', Type: 'Playlist', ChildCount: 1, RunTimeTicks: 200e7, ImageTags: {}, Path: '/media/music/Playlists/Québec.m3u8' },
    { Id: ID(701), Name: 'Jazz', Type: 'Playlist', ChildCount: 3, RunTimeTicks: 600e7, ImageTags: {}, Path: '/config/data/playlists/Jazz' },
    { Id: ID(965), Name: 'Alpha', Type: 'MusicArtist', AlbumCount: 2, ImageTags: {} },
  ]
  const fetch = async (u: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(u))
    const h = new Headers(init.headers)
    appels.push({ methode: init.method ?? 'GET', url, corps: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
    if (o.panne) throw new Error(`ECONNREFUSED ${h.get('authorization')}`)
    if (h.get('authorization') !== `MediaBrowser Token="${CLE}"` || url.search.includes(CLE)) return new Response('', { status: 401 })
    const q = url.searchParams
    const p = url.pathname
    if (p === '/Users') return Response.json([{ Id: MOI, Name: 'Alex' }, { Id: ID(1), Name: 'Sam' }])
    let m
    if ((m = /^\/UserFavoriteItems\/(\w+)$/.exec(p))) {
      if (init.method === 'POST') favoris.add(m[1])
      else favoris.delete(m[1])
      return Response.json({})
    }
    if (/^\/UserPlayedItems\/\w+$/.test(p)) return Response.json({})
    if (p === '/Library/Media/Updated') return new Response(null, { status: 204 })
    if (/^\/Audio\/\w+\/stream$/.test(p)) return o.flux ? o.flux(h, init.signal ?? undefined) : new Response('', { status: 404 })
    if (/^\/Items\/\w+\/Images\/Primary$/.test(p))
      return p.includes(ID(1)) ? new Response(new Uint8Array([0xff, 0xd8, 1]), { headers: { 'content-type': 'image/jpeg' } }) : new Response('', { status: 404 })
    if (p === `/Playlists/${ID(701)}/Items`) return Response.json({ Items: pistes.slice(0, 3), TotalRecordCount: 3 })
    if (p.startsWith('/Artists')) return Response.json({ Items: autres.filter((i) => i.Type === 'MusicArtist'), TotalRecordCount: 1 })
    if (p === '/Items') {
      let l = [...pistes, ...autres].filter((i) => i.Type === q.get('includeItemTypes'))
      if (q.get('ids')) l = l.filter((i) => q.get('ids')!.split(',').includes(i.Id)).reverse() // Jellyfin ne garde pas l'ordre
      if (q.get('albumIds')) l = l.filter((i) => i.AlbumId === q.get('albumIds'))
      if (q.get('filters') === 'IsFavorite') l = l.filter((i) => favoris.has(i.Id))
      if (q.get('searchTerm')) l = l.filter((i) => i.Name.toLowerCase().includes(q.get('searchTerm')!.toLowerCase()))
      const total = l.length
      const debut = Number(q.get('startIndex') ?? 0)
      l = l.slice(debut, debut + Number(q.get('limit') ?? 1e9))
      if (!q.get('fields')?.includes('MediaSources')) l = l.map(({ MediaSources: _, ...i }) => i)
      return Response.json({ Items: l, TotalRecordCount: total })
    }
    return new Response('', { status: 404 })
  }
  return { fetch: fetch as typeof globalThis.fetch, appels, favoris, ecritures: () => appels.filter((a) => a.methode !== 'GET') }
}

const PISTES = [
  chanson(1, 'Alpha', 1),
  chanson(2, 'Alpha', 1, { Path: '/media/music/Alpha/Album 1/2.mp3', MediaSources: MP3 }),
  chanson(3, 'Béta, Gamma', 2, { Name: 'Été (feat. Gamma)' }),
  chanson(4, 'Beta', 9, { Name: 'Ete', Path: '/media/music/Beta/Singles (YouTube)/Beta - Ete.m4a' }),
  ...Array.from({ length: 40 }, (_, i) => chanson(10 + i, `Z${i % 10}`, 20 + (i % 10))),
]

let t: TestContext
afterEach(async () => t?.close())

async function monte(jf: ReturnType<typeof jellyfin>, o: { run?: Run; repertoire?: boolean; cle?: string | null; config?: Faux } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'orbite-test-biblio-'))
  const cle = join(tmp, '.env')
  if (o.cle !== null) writeFileSync(cle, `# notes\nJELLYFIN_API_KEY="${o.cle ?? CLE}"\n`)
  mkdirSync(join(tmp, 'manifestes'))
  mkdirSync(join(tmp, 'musique', 'Playlists'), { recursive: true })
  writeFileSync(
    join(tmp, 'manifestes', 'q.json'),
    JSON.stringify({ name: 'Québec', tracks: [{ artist: 'Alpha', title: 'Titre 1' }, { artist: 'Absent', title: 'Perdu' }, { title: 'Sans artiste' }] }),
  )
  writeFileSync(join(tmp, 'musique', 'Playlists', 'Québec.m3u8'), '#EXTM3U\n#PLAYLIST:Q\n#EXTINF:-1,Alpha - Titre 1\n../Alpha/Album 1/Alpha - Titre 1.flac\n')
  t = makeTestContext('musique', {
    fetch: jf.fetch,
    run: o.run,
    blocConfig: { fichierCle: cle, racineHote: join(tmp, 'musique'), manifestes: join(tmp, 'manifestes'), rebatir: '', ...o.config },
  })
  if (o.repertoire !== false) writeFileSync(join(t.ctx.dataDir, 'repertoire.json'), JSON.stringify({ v: 1, le: Date.now(), pistes: PISTES.map((i) => ficheDe(i as any)) }))
  await register(t.ctx)
  await tick(30)
  return { tmp, lit: async (p: string, headers = {}) => t.app.inject({ url: `/api/b/musique${p}`, headers }) }
}

describe('sans clé ou sans Jellyfin', () => {
  it('sans clé : une erreur claire partout, et le bloc ne plante pas', async () => {
    const jf = jellyfin([])
    const { lit } = await monte(jf, { cle: null })
    for (const p of ['/accueil', `/album/${ID(1)}`, `/flux/${ID(1)}`]) {
      const r = await lit(p)
      expect([r.statusCode, r.json().error]).toEqual([503, expect.stringContaining('clé de Jellyfin manque')])
    }
    await expect(t.client().act('musique', 'aimer', { id: ID(1), aime: true })).rejects.toThrow('clé de Jellyfin')
    await expect(outils.chercherIci('x')).rejects.toThrow('clé de Jellyfin')
    expect(jf.appels).toEqual([])
  })

  it('Jellyfin en panne ou clé refusée : 502, et la clé ne sort jamais', async () => {
    let r = await (await monte(jellyfin([], { panne: true }))).lit('/albums')
    expect([r.statusCode, r.json().error]).toEqual([502, 'Jellyfin ne répond pas.'])
    await t.close()
    r = await (await monte(jellyfin([]), { cle: 'mauvaise' })).lit('/albums')
    expect(r.statusCode).toBe(502)
    expect(r.body).toContain('refuse la clé')
    expect(r.body).not.toContain('mauvaise')
  })
})

describe('les pages', () => {
  it('accueil, album, artiste, playlist avec ses manquants', async () => {
    const { lit } = await monte(jellyfin(PISTES))
    const a = (await lit('/accueil')).json()
    expect(a.total).toEqual({ pistes: 44, albums: 1, artistes: 1 })
    expect(a.playlists).toEqual([
      { id: ID(701), nom: 'Jazz', pistes: 3, duree: 600, sorte: 'jellyfin' },
      { id: expect.stringMatching(/^m[0-9a-f]{24}$/), nom: 'Québec', pistes: 1, duree: 200, manifeste: true, sorte: 'manifeste', manquants: 2 },
    ])
    expect(a.recents.map((x: Faux) => x.titre)).toEqual(['Album 1'])

    const al = (await lit(`/album/${ID(501)}`)).json()
    expect(al.album).toEqual({ id: ID(501), titre: 'Album 1', artiste: 'Alpha', annee: 1999, image: ID(501), pistes: 2 })
    expect(al.pistes[0]).toEqual({
      id: ID(1), titre: 'Titre 1', artiste: 'Alpha', artisteId: ID(965), album: 'Album 1', albumId: ID(501), duree: 200, no: 1, image: ID(501), qualite: 'flac',
    })
    expect(al.pistes[1].qualite).toBe('bas') // lu dans MediaSources

    const ar = (await lit(`/artiste/${ID(965)}`)).json()
    expect([ar.artiste.nom, ar.artiste.albums]).toEqual(['Alpha', 2])

    const p = (await lit(`/playlist/${ID(700)}`)).json()
    expect(p.pistes.map((x: Faux) => x.id)).toEqual([ID(1)])
    expect(p.manquants).toEqual([{ artiste: 'Absent', titre: 'Perdu', rang: 2 }, { artiste: '', titre: 'Sans artiste', rang: 3 }])
  })

  it('cherche par mots, sans accents, titre et artiste ensemble ; pages bornées', async () => {
    const { lit } = await monte(jellyfin(PISTES))
    const r = (await lit(`/titres?q=${encodeURIComponent('beta ÉTÉ')}`)).json()
    expect(r.items.map((x: Faux) => [x.id, x.qualite])).toEqual([[ID(3), 'flac'], [ID(4), 'youtube']])
    expect((await lit('/titres?debut=40&n=9999')).json()).toMatchObject({ total: 44, debut: 40, items: { length: 4 } })
    expect((await lit('/titres?debut=-5&n=abc')).json().debut).toBe(0)
  })

  it('refuse les ids bizarres ; 404 pour un inconnu', async () => {
    const { lit } = await monte(jellyfin(PISTES))
    for (const p of ['/album/x', '/flux/..%2F..%2Fetc', '/onde/12', '/pochette/zz', `/pochette/${ID(1)}?t=301`]) expect((await lit(p)).statusCode, p).toBe(400)
    for (const p of [`/album/${ID(99)}`, `/onde/${ID(99)}`, `/flux/${ID(99)}`, `/playlist/${ID(1)}`]) expect((await lit(p)).statusCode, p).toBe(404)
  })

  it('pochette : gardée sur disque après la première demande', async () => {
    const jf = jellyfin(PISTES)
    const { lit } = await monte(jf)
    const un = await lit(`/pochette/${ID(1)}?t=300`)
    expect([un.statusCode, un.headers['content-type'], un.rawPayload.length]).toEqual([200, 'image/jpeg', 3])
    const n = jf.appels.length
    expect((await lit(`/pochette/${ID(1)}?t=300`)).rawPayload).toEqual(un.rawPayload)
    expect(jf.appels.length).toBe(n)
    expect((await lit(`/pochette/${ID(2)}`)).statusCode).toBe(404)
  })
})

describe('/flux', () => {
  const son = Buffer.from('0123456789')
  const flux = (h: Headers) => {
    const m = /^bytes=(\d+)-(\d*)$/.exec(h.get('range') ?? '')
    const base = { 'content-type': 'application/octet-stream', 'last-modified': 'Mon, 21 Dec 2026 00:00:00 GMT' }
    if (!m) return new Response(son, { headers: { ...base, 'content-length': '10' } })
    if (Number(m[1]) >= 10) return new Response('', { status: 416, headers: { 'content-range': 'bytes */10' } })
    const fin = m[2] ? Number(m[2]) : 9
    return new Response(son.subarray(Number(m[1]), fin + 1), { status: 206, headers: { ...base, 'content-range': `bytes ${m[1]}-${fin}/10`, 'content-length': String(fin + 1 - Number(m[1])) } })
  }

  it('relaie les plages, avec le bon type pour Safari et sans la clé', async () => {
    const { lit } = await monte(jellyfin(PISTES, { flux }))
    const tout = await lit(`/flux/${ID(1)}`)
    expect([tout.statusCode, tout.body, tout.headers['content-type'], tout.headers['accept-ranges']]).toEqual([200, '0123456789', 'audio/flac', 'bytes'])
    const bout = await lit(`/flux/${ID(2)}`, { range: 'bytes=2-4' })
    expect([bout.statusCode, bout.body, bout.headers['content-range'], bout.headers['content-type']]).toEqual([206, '234', 'bytes 2-4/10', 'audio/mpeg'])
    expect((await lit(`/flux/${ID(4)}`)).headers['content-type']).toBe('audio/mp4')
    const trop = await lit(`/flux/${ID(1)}`, { range: 'bytes=50-' })
    expect([trop.statusCode, trop.headers['content-range']]).toEqual([416, 'bytes */10'])
    expect(JSON.stringify([tout.headers, bout.headers, trop.headers])).not.toContain(CLE)
  })

  it('transmet If-Range', async () => {
    let vu: string | null = null
    const { lit } = await monte(jellyfin(PISTES, { flux: (h) => ((vu = h.get('if-range')), flux(h)) }))
    await lit(`/flux/${ID(1)}`, { range: 'bytes=0-1', 'if-range': 'Mon, 21 Dec 2026 00:00:00 GMT' })
    expect(vu).toBe('Mon, 21 Dec 2026 00:00:00 GMT')
  })

  it('arrête Jellyfin quand la page s’en va', async () => {
    let coupe = false
    const sansFin = (_: Headers, signal?: AbortSignal) => {
      signal?.addEventListener('abort', () => (coupe = true))
      return new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1024)) }), { headers: { 'content-type': 'audio/flac' } })
    }
    await monte(jellyfin(PISTES, { flux: sansFin }))
    const adresse = await t.app.listen({ port: 0, host: '127.0.0.1' })
    await new Promise<void>((ok) => {
      const page = get(`${adresse}/api/b/musique/flux/${ID(1)}`, (res) =>
        res.once('data', () => {
          expect(coupe).toBe(false)
          page.destroy()
          ok()
        }),
      )
      page.on('error', () => {})
    })
    for (let i = 0; i < 100 && !coupe; i++) await tick(10)
    expect(coupe).toBe(true)
  })

  it('q=leger : une copie AAC faite une fois, servie par plages ; un MP3 reste tel quel ; un échec rend l’original', async () => {
    let n = 0
    let casse = false
    const run: Run = async (_c, args) => {
      n++
      if (casse) return { stdout: '', stderr: 'non', code: 1 }
      writeFileSync(args.at(-1)!.replace(/^file:/, ''), 'leger-leger')
      return { stdout: '', stderr: '', code: 0 }
    }
    const { lit } = await monte(jellyfin(PISTES, { flux }), { run })
    const l = await Promise.all([lit(`/flux/${ID(1)}?q=leger`, { range: 'bytes=0-4' }), lit(`/flux/${ID(1)}?q=leger`, { range: 'bytes=-5' })])
    expect(l.map((r) => [r.statusCode, r.body, r.headers['content-type']])).toEqual([[206, 'leger', 'audio/mp4'], [206, 'leger', 'audio/mp4']])
    expect((await lit(`/flux/${ID(1)}?q=leger`, { range: 'bytes=99-' })).statusCode).toBe(416)
    expect((await lit(`/flux/${ID(1)}?q=leger`, { range: 'bytes=0-1', 'if-range': 'hier' })).statusCode).toBe(200)
    expect((await lit(`/flux/${ID(2)}?q=leger`)).body).toBe('0123456789')
    expect(n).toBe(1)
    casse = true
    expect((await lit(`/flux/${ID(3)}?q=leger`)).body).toBe('0123456789')
  })
})

describe('/melange et les actions', () => {
  const melange = async (payload: Faux) => {
    const r = await t.app.inject({ method: 'POST', url: '/api/b/musique/melange', payload })
    return { code: r.statusCode, ...r.json() }
  }

  it('« tout » : la copie YouTube d’une chanson qu’on a en FLAC ne sort pas ; jouer sort du sac', async () => {
    const jf = jellyfin(PISTES)
    await monte(jf)
    const c = t.client()
    const un = await melange({ source: { type: 'tout' }, n: 20, exclure: [] })
    expect([un.code, un.pistes.length, un.reste]).toEqual([200, 20, 23])
    const deux = await melange({ source: { type: 'tout' }, n: 50, exclure: un.pistes.map((p: Faux) => p.id) })
    const ids = [...un.pistes, ...deux.pistes].map((p: Faux) => p.id)
    expect(new Set(ids).size).toBe(43)
    expect(ids).not.toContain(ID(4))

    const source = { type: 'tout' }
    expect(await c.act('musique', 'joue', { id: ids[0], source, evenement: 'debut', position: 0 })).toEqual({ compte: false })
    expect(await c.act('musique', 'joue', { id: ids[0], source, evenement: 'saut', position: 12 })).toEqual({ compte: false })
    expect(jf.ecritures()).toEqual([])
    expect(await c.act('musique', 'joue', { id: ids[0], source, evenement: 'saut', position: 95.4 })).toEqual({ compte: true })
    expect(await c.act('musique', 'joue', { id: ids[1], source, evenement: 'fin', position: 200 })).toEqual({ compte: true })
    expect(jf.ecritures().map((a) => [a.methode, a.url.pathname, a.url.searchParams.get('userId')])).toEqual([
      ['POST', `/UserPlayedItems/${ids[0]}`, MOI],
      ['POST', `/UserPlayedItems/${ids[1]}`, MOI],
    ])
    expect(jf.ecritures()[0].url.searchParams.get('datePlayed')).toMatch(/^\d{4}-.*Z$/)
    const trois = await melange({ source, n: 50, exclure: [] })
    expect(trois.pistes).toHaveLength(41)
    const h = readFileSync(join(t.ctx.dataDir, 'historique.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(h.map((x) => [x.evenement, x.position])).toEqual([['saut', 12], ['saut', 95], ['fin', 200]])
  })

  it('une playlist a son propre sac ; Jellyfin en panne à l’écriture ne perd pas le sac', async () => {
    const jf = jellyfin(PISTES)
    await monte(jf)
    const source = { type: 'playlist', id: ID(701), nom: 'Jazz' }
    expect(new Set((await melange({ source, n: 50 })).pistes.map((p: Faux) => p.id))).toEqual(new Set([ID(1), ID(2), ID(3)]))
    await t.client().act('musique', 'joue', { id: ID(2), source, evenement: 'fin', position: 200 })
    expect((await melange({ source, n: 50 })).pistes).toHaveLength(2)
    expect((await melange({ source: { type: 'tout' }, n: 50 })).pistes).toHaveLength(43)
  })

  it('avant que le répertoire soit prêt, « tout » donne quand même de la musique', async () => {
    await monte(jellyfin(PISTES), { repertoire: false })
    const r = await melange({ source: { type: 'tout' }, n: 10 })
    expect([r.code, r.pistes.length]).toEqual([200, 10])
  })

  it('refuse une source ou une écoute invalide', async () => {
    const jf = jellyfin(PISTES)
    await monte(jf)
    for (const source of [null, { type: 'album' }, { type: 'album', id: '../x' }, { type: 'liste' }]) expect((await melange({ source })).code).toBe(400)
    const c = t.client()
    await expect(c.act('musique', 'joue', { id: 'x', source: { type: 'tout' }, evenement: 'fin' })).rejects.toThrow('Écoute invalide')
    await expect(c.act('musique', 'joue', { id: ID(1), source: { type: 'tout' }, evenement: 'autre' })).rejects.toThrow('Écoute invalide')
    await expect(c.act('musique', 'aimer', { id: ID(1) })).rejects.toThrow('Chanson invalide')
    await expect(c.act('musique', 'aimer', { id: ID(99), aime: true })).rejects.toThrow('pas dans la bibliothèque')
    expect(jf.ecritures()).toEqual([])
    expect(lireSource({ type: 'tout', id: 'x' })).toEqual({ type: 'tout' })
  })

  it('aimer : écrit le favori, et les pages le voient tout de suite', async () => {
    const jf = jellyfin(PISTES)
    const { lit } = await monte(jf)
    expect((await lit('/aimes')).json().total).toBe(0)
    await t.client().act('musique', 'aimer', { id: ID(1), aime: true })
    expect((await lit('/aimes')).json().items.map((p: Faux) => p.id)).toEqual([ID(1)])
    expect((await lit('/titres?q=titre+1')).json().items.find((p: Faux) => p.id === ID(1)).aime).toBe(true)
    await t.client().act('musique', 'aimer', { id: ID(1), aime: false })
    expect(jf.ecritures().map((a) => a.methode)).toEqual(['POST', 'DELETE'])
    expect((await lit('/accueil')).json().aimes).toBe(0)
  })
})

describe('outils de l’acquisition', () => {
  it('chercherIci et trouver (FLAC avant YouTube, jamais une autre version)', async () => {
    await monte(jellyfin(PISTES))
    const r = await outils.chercherIci('ete')
    expect(r.pistes.map((p) => p.id)).toEqual([ID(3)]) // la copie YouTube est la même chanson
    expect((await outils.trouver('Beta', 'Été'))?.id).toBe(ID(3))
    expect((await outils.trouver('Beta', 'Été', 203))?.id).toBe(ID(3))
    expect(await outils.trouver('Beta', 'Été', 300)).toBeNull()
    expect(await outils.trouver('Beta', 'Été (Live)')).toBeNull()
    expect(await outils.trouver('Un autre', 'Été')).toBeNull()
    expect((await outils.piste(ID(1)))?.titre).toBe('Titre 1')
    expect(await outils.piste('../x')).toBeNull()
  })

  it('trouver marche aussi avant que le répertoire soit prêt', async () => {
    await monte(jellyfin(PISTES), { repertoire: false })
    expect((await outils.trouver('Alpha', 'Titre 1'))?.id).toBe(ID(1))
  })

  it('signale un fichier puis attend que Jellyfin le connaisse ; refuse hors du dossier', async () => {
    const pistes = [...PISTES]
    const jf = jellyfin(pistes)
    const { tmp } = await monte(jf)
    const chemin = join(tmp, 'musique', 'Neuf', 'Neuf - Chanson.flac')
    await outils.signalerFichier(chemin)
    expect(jf.ecritures()[0].corps).toEqual({ Updates: [{ Path: '/media/music/Neuf/Neuf - Chanson.flac', UpdateType: 'Created' }] })
    await expect(outils.signalerFichier(join(tmp, 'musique', '..', '..', 'etc', 'passwd'))).rejects.toThrow('hors du dossier')
    pistes.unshift(chanson(80, 'Neuf', 3, { Name: 'Chanson', Path: '/media/music/Neuf/Neuf - Chanson.flac' }))
    expect((await outils.attendreFichier(chemin, new AbortController().signal))?.id).toBe(ID(80))
    expect((await outils.trouver('Neuf', 'Chanson'))?.id).toBe(ID(80)) // déjà dans le répertoire
  })

  it('attendreFichier fait relire une piste ajoutée sans ses étiquettes, et attend qu’elles soient là', async () => {
    const pistes = [...PISTES]
    const jf = jellyfin(pistes)
    const { tmp } = await monte(jf)
    const brute = chanson(81, 'Artiste inconnu', 3, { Name: 'Neuf - 01 - Vraie', Path: '/media/music/Neuf/Neuf - 01 - Vraie.flac', RunTimeTicks: undefined })
    pistes.unshift(brute)
    const attente = outils.attendreFichier(join(tmp, 'musique', 'Neuf', 'Neuf - 01 - Vraie.flac'), new AbortController().signal)
    await vi.waitFor(() => expect(jf.ecritures()).toHaveLength(1))
    pistes[0] = { ...brute, Name: 'Vraie', RunTimeTicks: 1_250_000_000 }
    expect((await attente)?.titre).toBe('Vraie')
    expect(jf.ecritures()).toHaveLength(1)
  })

  it('attendreFichier s’arrête au signal', async () => {
    const { tmp } = await monte(jellyfin(PISTES))
    const c = new AbortController()
    setTimeout(() => c.abort(), 30)
    expect(await outils.attendreFichier(join(tmp, 'musique', 'jamais.flac'), c.signal)).toBeNull()
  })
})
