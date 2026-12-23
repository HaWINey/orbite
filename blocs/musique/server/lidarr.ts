import { readFile } from 'node:fs/promises'
import { artistePrincipal, decoupe, dureeOk, norm, type Cible } from './appariement.ts'
import { ErreurService, type Dort } from './soulseek.ts'

/**
 * Lidarr et ses autres sources. Leçons de lidarr_playlist_albums.py : l'artiste entre SANS surveiller d'album
 * (monitor=none), puis on surveille seulement l'album voulu. L'album reste surveillé : soularr continue de le chercher.
 */

type Artiste = { id?: number; artistName: string; foreignArtistId: string }
type Album = { id?: number; title: string; foreignAlbumId: string; albumType?: string; monitored?: boolean; releaseDate?: string; artist?: Artiste }
type Titre = { title: string; duration: number; hasFile: boolean; trackFileId: number }
type EnFile = { albumId?: number; status?: string; trackedDownloadState?: string; size?: number; sizeleft?: number }

export type Deps = {
  base: string
  /** config.xml, où vit la clé. */
  fichierCle: string
  racineConteneur: string
  racineHote: string
  fetch: typeof fetch
  dort: Dort
  now: () => number
}
type Opts = { signal: AbortSignal; dit?: (detail: string, progres?: number) => void }

const ACTIF = /^(?:downloading|importpending|importing)$/i

/** L'album voulu parmi ceux de Lidarr : même artiste, même titre (l'exact d'abord, puis un vrai album, puis le plus ancien). */
export function choisitAlbum(l: Album[], artiste: string | null, album: string): Album | null {
  const veut = norm(album), base = decoupe(album).base
  const a = artiste === null ? null : norm(artiste)
  const rang = (x: Album) => [norm(x.title) === veut ? 0 : 1, x.albumType === 'Album' ? 0 : 1, x.releaseDate ?? '9999'].join('|')
  return (
    l.filter((x) => (a === null || norm(x.artist?.artistName) === a) && (norm(x.title) === veut || (decoupe(x.title).base === base && !decoupe(x.title).versions.size)))
      .sort((x, y) => (rang(x) < rang(y) ? -1 : 1))[0] ?? null
  )
}

export function makeLidarr(d: Deps) {
  let cle: string | null = null

  async function api<T>(chemin: string, o: { methode?: string; corps?: unknown; signal: AbortSignal; essais?: number }): Promise<T> {
    cle ??= /<ApiKey>([^<]+)<\/ApiKey>/.exec(await readFile(d.fichierCle, 'utf8').catch(() => ''))?.[1] ?? null
    if (!cle) throw new ErreurService('Je ne trouve pas la clé de Lidarr sur le serveur.')
    const k = cle
    for (let i = 1; ; i++) {
      let res: Response
      try {
        res = await d.fetch(`${d.base}/api/v1${chemin}`, {
          method: o.methode ?? 'GET',
          headers: { 'x-api-key': k, ...(o.corps === undefined ? {} : { 'content-type': 'application/json' }) },
          body: o.corps === undefined ? undefined : JSON.stringify(o.corps),
          signal: AbortSignal.any([o.signal, AbortSignal.timeout(60_000)]),
        })
      } catch {
        o.signal.throwIfAborted()
        throw new ErreurService('Lidarr ne répond pas.')
      }
      if (res.ok) {
        const t = await res.text()
        return (t ? JSON.parse(t) : null) as T
      }
      void res.body?.cancel()
      if (res.status === 401) cle = null
      // Son serveur de métadonnées renvoie souvent 503 par moments.
      if (res.status < 500 || i >= (o.essais ?? 3)) throw new ErreurService(`Lidarr répond mal (${res.status}).`)
      await d.dort(4_000 * i, o.signal)
    }
  }

  const hote = (p: string) => (p.startsWith(`${d.racineConteneur}/`) ? d.racineHote + p.slice(d.racineConteneur.length) : null)

  /** Attend la fin d'une commande de Lidarr. */
  async function attendsCommande(fini: (l: { id: number; name: string; status: string }[]) => boolean, signal: AbortSignal, max: number) {
    const debut = d.now()
    while (d.now() - debut < max) {
      await d.dort(3_000, signal)
      if (fini(await api('/command', { signal }))) return
    }
  }

  async function fichier(albumId: number, c: Cible, signal: AbortSignal): Promise<{ connu: boolean; chemin: string | null }> {
    const base = decoupe(c.titre).base
    const t = (await api<Titre[]>(`/track?albumId=${albumId}`, { signal })).filter((x) => decoupe(x.title).base === base && (!x.duration || dureeOk(x.duration / 1000, c.duree)))
    const f = t.find((x) => x.hasFile)
    if (!f) return { connu: t.length > 0, chemin: null }
    return { connu: true, chemin: hote((await api<{ path: string }>(`/trackfile/${f.trackFileId}`, { signal })).path) }
  }

  /**
   * Demande l'album à Lidarr et attend sa réponse. Rend le fichier (déjà rangé par Lidarr) ou null.
   * `deja` : l'album vient d'être cherché pour une autre chanson, on regarde seulement s'il est arrivé.
   */
  return async function lidarr(c: Cible, o: Opts & { deja?: boolean }): Promise<string | null> {
    const { signal } = o
    if (!c.album) return null
    const nom = artistePrincipal(c.artiste)
    // Chercher l'album (et non l'artiste) évite les homonymes : il y a quatre « Loud » dans MusicBrainz.
    const vu = choisitAlbum(await api<Album[]>(`/album/lookup?term=${encodeURIComponent(`${nom} ${c.album}`)}`, { signal }), nom, c.album)
    if (!vu?.artist) return null
    const mb = vu.artist.foreignArtistId
    let artiste = (await api<Artiste[]>(`/artist?mbId=${encodeURIComponent(mb)}`, { signal })).find((a) => a.foreignArtistId === mb)
    if (!artiste && o.deja) return null
    if (!artiste) {
      const fiche = (await api<Artiste[]>(`/artist/lookup?term=${encodeURIComponent(`lidarr:${mb}`)}`, { signal })).find((a) => a.foreignArtistId === mb)
      if (!fiche) return null
      const [qualites, fiches, racines] = await Promise.all([
        api<{ id: number; name: string }[]>('/qualityprofile', { signal }),
        api<{ id: number; name: string }[]>('/metadataprofile', { signal }),
        api<{ path: string }[]>('/rootfolder', { signal }),
      ])
      if (!racines[0] || !qualites[0] || !fiches[0]) return null
      o.dit?.('Lidarr ajoute l’artiste…')
      artiste = await api<Artiste>('/artist', {
        methode: 'POST', signal, essais: 1,
        corps: {
          ...fiche,
          qualityProfileId: (qualites.find((q) => q.name === 'Lossless') ?? qualites[0]).id,
          metadataProfileId: (fiches.find((q) => q.name === 'Tout') ?? fiches[0]).id,
          rootFolderPath: racines[0].path,
          monitored: true, monitorNewItems: 'none', addOptions: { monitor: 'none', searchForMissingAlbums: false },
        },
      })
      await attendsCommande((l) => !l.some((x) => /^(?:RefreshArtist|AddArtist)$/.test(x.name) && /^(?:queued|started)$/.test(x.status)), signal, 4 * 60_000)
    }
    const albums = await api<Album[]>(`/album?artistId=${artiste.id}`, { signal })
    const album = albums.find((x) => x.foreignAlbumId === vu.foreignAlbumId) ?? choisitAlbum(albums, null, c.album)
    if (!album?.id) return null
    const id = album.id

    const avant = await fichier(id, c, signal)
    if (avant.chemin || !avant.connu || o.deja) return avant.chemin
    if (!album.monitored) await api('/album/monitor', { methode: 'PUT', corps: { albumIds: [id], monitored: true }, signal, essais: 1 })
    o.dit?.('Lidarr cherche l’album dans ses autres sources…')
    const cmd = await api<{ id: number }>('/command', { methode: 'POST', corps: { name: 'AlbumSearch', albumIds: [id] }, signal, essais: 1 })
    await attendsCommande((l) => !l.some((x) => x.id === cmd.id && /^(?:queued|started)$/.test(x.status)), signal, 3 * 60_000)

    // Prise : on suit tant que ça avance. Rien de pris : on passe à la source suivante.
    const debut = d.now()
    let reste = Infinity, bouge = debut
    while (d.now() - debut < 40 * 60_000) {
      const file = (await api<{ records: EnFile[] }>('/queue?page=1&pageSize=1000', { signal })).records.filter((x) => x.albumId === id && ACTIF.test(x.trackedDownloadState ?? ''))
      const f = await fichier(id, c, signal)
      if (f.chemin) return f.chemin
      if (!file.length) {
        if (d.now() - debut > 20_000) return null
      } else {
        const r = Math.min(...file.map((x) => x.sizeleft ?? 0)), total = file[0].size ?? 0
        if (r < reste) (reste = r), (bouge = d.now())
        if (d.now() - bouge > 5 * 60_000) return null // une source morte : Lidarr continue de son côté
        o.dit?.('Lidarr télécharge l’album…', total ? Math.max(0, 1 - r / total) : undefined)
      }
      await d.dort(5_000, signal)
    }
    return null
  }
}
export type Lidarr = ReturnType<typeof makeLidarr>
