import { posix } from 'node:path'
import type { Album, Artiste, Demande, Piste, PisteCat, Playlist, Qualite, Recherche } from '../types.ts'
import type { Catalogue } from './catalogue.ts'

/**
 * Ce que la partie bibliothèque offre à la partie acquisition : `acquisition(ctx, outils)` (./acquisition.ts).
 * Aucun de ces outils ne laisse sortir la clé de Jellyfin ; les chemins sont ceux de l'hôte (/mnt/nas/media/music/…).
 */
export type Outils = {
  /** La recherche dans la bibliothèque (Recherche.ici). Lance une erreur si Jellyfin ne répond pas. */
  chercherIci(q: string): Promise<Recherche['ici']>
  /** La meilleure piste locale pour cet artiste et ce titre (FLAC d'abord, YouTube en dernier). `duree` en secondes. */
  trouver(artiste: string, titre: string, duree?: number): Promise<Piste | null>
  piste(id: string): Promise<Piste | null>
  /** Avertit Jellyfin qu'un fichier vient d'arriver dans la bibliothèque. */
  signalerFichier(cheminHote: string): Promise<void>
  /** Attend que Jellyfin connaisse ce fichier. null : le signal a coupé l'attente, ou délai dépassé (10 min). */
  attendreFichier(cheminHote: string, signal: AbortSignal): Promise<Piste | null>
  /** L'acquisition est prête : les playlists peuvent chercher au catalogue et demander des chansons. */
  brancher?(a: Acquis): void
  /** Une chanson demandée est arrivée : les playlists qui l'attendent se mettent à jour. */
  demandePrete?(d: Demande): void
}
export type Acquis = {
  catalogue: Pick<Catalogue, 'titre' | 'piste'> & Partial<Pick<Catalogue, 'proches'>>
  demander(pistes: PisteCat[]): Promise<{ ids: string[]; ajoutees: number; deja: number }>
}

export const ID = /^[0-9a-f]{32}$/
/** Un id Jellyfin propre (avec ou sans tirets), ou null. */
export function lireId(x: unknown): string | null {
  if (typeof x !== 'string') return null
  const id = x.replace(/-/g, '').toLowerCase()
  return ID.test(id) ? id : null
}

/** Une erreur de Jellyfin, avec un message pour l’utilisateur (jamais la clé). `code` : le statut HTTP à renvoyer à la page. */
export class ErreurJellyfin extends Error {
  constructor(
    message: string,
    readonly code = 502,
  ) {
    super(message)
  }
}

/** Un élément de Jellyfin, tel que le bloc en a besoin (BaseItemDto, partiel). */
export type Item = {
  Id: string
  Name?: string
  Type?: string
  Path?: string
  Container?: string
  RunTimeTicks?: number
  ProductionYear?: number
  IndexNumber?: number
  ParentIndexNumber?: number
  ChildCount?: number
  AlbumCount?: number
  Album?: string
  AlbumId?: string
  AlbumArtist?: string
  AlbumArtists?: { Name: string; Id: string }[]
  AlbumPrimaryImageTag?: string
  Artists?: string[]
  ArtistItems?: { Name: string; Id: string }[]
  ImageTags?: { Primary?: string }
  UserData?: { IsFavorite?: boolean; PlayCount?: number; LastPlayedDate?: string }
  Genres?: string[]
  MediaSources?: { Bitrate?: number; MediaStreams?: { Type?: string; Codec?: string; BitRate?: number }[] }[]
}
export type Reponse = { Items: Item[]; TotalRecordCount: number }

/* ---------- Des éléments Jellyfin aux types du bloc ---------- */

const ext = (chemin: string) => /\.([a-z0-9]+)$/i.exec(chemin)?.[1].toLowerCase() ?? ''
export const estYoutube = (chemin: string) => /\(youtube\)|\/youtube( videos)?\//i.test(chemin)
const SANS_PERTE = /^(flac|alac|wav|aiff?|ape|wavpack|wv|tta|pcm.*)$/

/** La qualité lisible dans le chemin seul ; undefined : il faut le débit (MediaSources). */
export function qualiteDuChemin(chemin: string): Qualite | undefined {
  if (estYoutube(chemin)) return 'youtube'
  return SANS_PERTE.test(ext(chemin)) ? 'flac' : undefined
}
/** 250 plutôt que 256 : un AAC ou un VBR « 256 » mesure souvent un peu moins. */
export function qualiteDe(i: Item): Qualite | undefined {
  const q = qualiteDuChemin(i.Path ?? '')
  if (q) return q
  const s = i.MediaSources?.[0]
  if (!s) return undefined
  const audio = s.MediaStreams?.find((x) => x.Type === 'Audio')
  if (audio?.Codec && SANS_PERTE.test(audio.Codec.toLowerCase())) return 'flac'
  return (audio?.BitRate ?? s.Bitrate ?? 0) >= 250_000 ? '320' : 'bas'
}

const MIME: Record<string, string> = {
  flac: 'audio/flac', mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', webm: 'audio/webm',
}
export const mimeDe = (chemin: string) => MIME[ext(chemin)]

const annee = (i: Item) => (i.ProductionYear && i.ProductionYear > 1000 ? i.ProductionYear : undefined)
const secondes = (i: Item) => Math.round((i.RunTimeTicks ?? 0) / 1e7)
/** Retire les champs vides : la page reçoit moins, et les comparaisons sont justes. */
export function net<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]
  return o
}

/** `qualite` manque quand le débit n'est pas encore connu. */
export function versPiste(i: Item): Omit<Piste, 'qualite'> & { qualite?: Qualite } {
  const sienne = i.ImageTags?.Primary ? i.Id : undefined
  const album = i.AlbumId && i.AlbumPrimaryImageTag ? i.AlbumId : undefined
  const a = i.ArtistItems?.[0] ?? i.AlbumArtists?.[0]
  return net({
    id: i.Id,
    titre: i.Name ?? 'Sans titre',
    artiste: i.Artists?.join(', ') || i.AlbumArtist || 'Artiste inconnu',
    artisteId: a?.Id,
    album: i.Album,
    albumId: i.AlbumId,
    duree: secondes(i),
    no: i.IndexNumber,
    disque: i.ParentIndexNumber,
    annee: annee(i),
    // La pochette de l'album est la même pour toutes ses pistes (un seul fichier en cache), sauf pour une copie YouTube.
    image: estYoutube(i.Path ?? '') ? (sienne ?? album) : (album ?? sienne),
    aime: i.UserData?.IsFavorite || undefined,
    qualite: qualiteDe(i),
  })
}
export const versAlbum = (i: Item): Album =>
  net({
    id: i.Id,
    titre: i.Name ?? 'Sans titre',
    artiste: i.AlbumArtist || i.Artists?.[0] || 'Artiste inconnu',
    artisteId: (i.AlbumArtists?.[0] ?? i.ArtistItems?.[0])?.Id,
    annee: annee(i),
    image: i.ImageTags?.Primary ? i.Id : undefined,
    pistes: i.ChildCount,
  })
export const versArtiste = (i: Item): Artiste =>
  net({ id: i.Id, nom: i.Name ?? 'Artiste inconnu', image: i.ImageTags?.Primary ? i.Id : undefined, albums: i.AlbumCount })
export const versPlaylist = (i: Item, manifeste: boolean): Playlist =>
  net({
    id: i.Id,
    nom: i.Name ?? 'Sans nom',
    image: i.ImageTags?.Primary ? i.Id : undefined,
    pistes: i.ChildCount ?? 0,
    duree: i.RunTimeTicks ? secondes(i) : undefined,
    manifeste: manifeste || undefined,
  })

/* ---------- Le client ---------- */

/**
 * Peut-on effacer cet élément ? DELETE sur Jellyfin efface aussi les fichiers : seulement une playlist à lui, jamais rien
 * qui touche au dossier de musique. Rend la raison du refus, ou null.
 */
export function refusDEffacer(i: Pick<Item, 'Type' | 'Path'> | null | undefined, racine: string): string | null {
  if (i?.Type !== 'Playlist') return 'Ce n’est pas une playlist : je n’y touche pas.'
  if (!i.Path?.startsWith('/')) return 'Jellyfin ne dit pas où est cette playlist : je n’y touche pas.'
  const p = posix.normalize(i.Path).replace(/\/+$/, '').toLowerCase()
  const r = posix.normalize(racine).replace(/\/+$/, '').toLowerCase()
  if (p === r || p.startsWith(`${r}/`) || r.startsWith(`${p}/`) || p === '') return 'Cette playlist est dans le dossier de musique : je n’y touche pas.'
  return null
}

export type Jellyfin = ReturnType<typeof makeJellyfin>

export function makeJellyfin(o: { base: string; cle: string; utilisateur: string; fetch: typeof fetch; delai?: number }) {
  const base = o.base.replace(/\/+$/, '')
  const delai = o.delai ?? 20_000
  let compte: Promise<string> | null = null

  async function appel(chemin: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
    // Le délai ne vaut que pour l'en-tête : une longue piste peut ensuite couler aussi longtemps qu'il faut.
    const lent = new AbortController()
    const t = setTimeout(() => lent.abort(), delai)
    try {
      return await o.fetch(`${base}${chemin}`, {
        ...init,
        headers: { accept: 'application/json', ...(init.headers as Record<string, string>), authorization: `MediaBrowser Token="${o.cle}"` },
        signal: signal ? AbortSignal.any([signal, lent.signal]) : lent.signal,
      })
    } catch {
      throw new ErreurJellyfin('Jellyfin ne répond pas.')
    } finally {
      clearTimeout(t)
    }
  }
  function verifie(res: Response): Response {
    if (res.ok) return res
    void res.body?.cancel()
    if (res.status === 401 || res.status === 403) throw new ErreurJellyfin(`Jellyfin refuse la clé (${res.status}).`)
    if (res.status === 404) throw new ErreurJellyfin('Introuvable dans la bibliothèque.', 404)
    throw new ErreurJellyfin(`Jellyfin a répondu ${res.status}.`)
  }
  async function json<T>(chemin: string, q: Record<string, string | number> = {}): Promise<T> {
    const p = new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))
    const res = verifie(await appel(`${chemin}${p.size ? `?${p}` : ''}`))
    try {
      return (await res.json()) as T
    } catch {
      throw new ErreurJellyfin('Jellyfin a envoyé une réponse illisible.')
    }
  }
  function moi(): Promise<string> {
    compte ??= json<{ Id: string; Name: string }[]>('/Users').then((l) => {
      const u = o.utilisateur ? l.find((x) => x.Name.toLowerCase() === o.utilisateur.toLowerCase()) : l[0]
      if (!u) throw new ErreurJellyfin(`Pas de compte « ${o.utilisateur} » dans Jellyfin.`)
      return u.Id
    })
    compte.catch(() => (compte = null))
    return compte
  }
  async function liste(chemin: string, q: Record<string, string | number>): Promise<Reponse> {
    const r = await json<Partial<Reponse>>(chemin, { userId: await moi(), enableImageTypes: 'Primary', imageTypeLimit: 1, ...q })
    return { Items: r.Items ?? [], TotalRecordCount: r.TotalRecordCount ?? r.Items?.length ?? 0 }
  }
  async function ecris(methode: 'POST' | 'DELETE', chemin: string, corps?: unknown) {
    const res = verifie(
      await appel(chemin, { method: methode, ...(corps ? { body: JSON.stringify(corps), headers: { 'content-type': 'application/json' } } : {}) }),
    )
    void res.body?.cancel()
  }

  const items = (q: Record<string, string | number>) => liste('/Items', { recursive: 'true', ...q })
  return {
    items,
    /** Les artistes qui ont au moins un album ; `tous` : aussi ceux seulement crédités sur une piste. */
    artistes: (q: Record<string, string | number>, tous = false) => liste(tous ? '/Artists' : '/Artists/AlbumArtists', q),
    dePlaylist: (id: string) => liste(`/Playlists/${id}/Items`, { fields: 'Path' }),
    /** Dans l'ordre demandé ; les ids inconnus manquent. Par lots de 100. */
    async parIds(ids: string[], type: 'Audio' | 'MusicAlbum' | 'MusicArtist' | 'Playlist', fields = 'Path'): Promise<Item[]> {
      const vus = new Map<string, Item>()
      const lots: string[][] = []
      for (let i = 0; i < ids.length; i += 100) lots.push(ids.slice(i, i + 100))
      await Promise.all(
        lots.map(async (l) => {
          for (const i of (await items({ ids: l.join(','), includeItemTypes: type, fields, enableTotalRecordCount: 'false' })).Items) vus.set(i.Id, i)
        }),
      )
      return ids.flatMap((id) => vus.get(id) ?? [])
    },
    /** Des pistes des mêmes genres, au hasard. Sans genre, Jellyfin pige dans tout : à vérifier avant. */
    mixDe: (id: string, limit: number) => liste(`/Items/${id}/InstantMix`, { limit, fields: 'Path' }),
    /** Le fichier original, en flux. */
    flux: (id: string, entetes: Record<string, string>, signal: AbortSignal) =>
      appel(`/Audio/${id}/stream?static=true`, { headers: { ...entetes, accept: 'audio/*', 'accept-encoding': 'identity' } }, signal),
    async image(id: string, taille: number): Promise<{ type: string; octets: Buffer }> {
      const res = verifie(await appel(`/Items/${id}/Images/Primary?maxWidth=${taille}&maxHeight=${taille}&quality=88&format=Jpg`, { headers: { accept: 'image/*' } }))
      return { type: (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase(), octets: Buffer.from(await res.arrayBuffer()) }
    },
    async favori(id: string, aime: boolean) {
      await ecris(aime ? 'POST' : 'DELETE', `/UserFavoriteItems/${id}?userId=${await moi()}`)
    },
    /** Une écoute de plus (avec la date, Jellyfin augmente le compteur). */
    async ecoutee(id: string, quand: Date) {
      await ecris('POST', `/UserPlayedItems/${id}?userId=${await moi()}&datePlayed=${encodeURIComponent(quand.toISOString())}`)
    },
    /** Fait relire les étiquettes et la pochette d'une piste : Jellyfin ajoute parfois un fichier sans les lire. */
    relire: (id: string) =>
      ecris('POST', `/Items/${id}/Refresh?metadataRefreshMode=FullRefresh&imageRefreshMode=FullRefresh&replaceAllMetadata=true&replaceAllImages=true`),

    /* Les playlists. Une clé d'API n'a pas de compte : Jellyfin 12.4 lui refuse POST /Playlists/{id} et …/Move/{n}.
       Renommer passe donc par la fiche de l'élément, et déplacer par retirer puis remettre au bon rang. */

    /** Toutes les playlists, avec leur chemin. */
    playlists: () => items({ includeItemTypes: 'Playlist', fields: 'ChildCount,Path', sortBy: 'SortName' }),
    async creerPlaylist(nom: string, ids: string[]): Promise<string> {
      const res = verifie(
        await appel('/Playlists', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ Name: nom, Ids: ids, UserId: await moi(), MediaType: 'Audio' }),
        }),
      )
      const id = lireId(((await res.json().catch(() => null)) as { Id?: string } | null)?.Id)
      if (!id) throw new ErreurJellyfin('Jellyfin n’a pas créé la playlist.')
      return id
    },
    /** `rang` absent : à la fin. */
    async ajouterAPlaylist(id: string, ids: string[], rang?: number) {
      for (let i = 0; i < ids.length; i += 100) {
        const p = new URLSearchParams({ ids: ids.slice(i, i + 100).join(','), userId: await moi(), ...(rang === undefined ? {} : { position: String(rang + i) }) })
        await ecris('POST', `/Playlists/${id}/Items?${p}`)
      }
    },
    /** Retire toutes les copies de ces pistes de la playlist (jamais de la bibliothèque). */
    async retirerDePlaylist(id: string, ids: string[]) {
      for (let i = 0; i < ids.length; i += 100) await ecris('DELETE', `/Playlists/${id}/Items?${new URLSearchParams({ entryIds: ids.slice(i, i + 100).join(',') })}`)
    },
    /** Jellyfin remplace toute la fiche : on lui rend la sienne, avec le nouveau nom. */
    async renommerPlaylist(id: string, nom: string) {
      const fiche = await json<Item & Record<string, unknown>>(`/Items/${id}`, { userId: await moi() })
      if (lireId(fiche.Id) !== id || fiche.Type !== 'Playlist') throw new ErreurJellyfin('Ce n’est pas une playlist : je n’y touche pas.', 400)
      await ecris('POST', `/Items/${id}`, { ...fiche, Name: nom })
    },
    /** Efface une playlist native. Le seul DELETE d'un élément dans tout le bloc : la fiche est relue juste avant. */
    async supprimerPlaylist(id: string, racineMusique: string) {
      const fiche = await json<Item>(`/Items/${id}`, { userId: await moi() })
      const non = lireId(fiche.Id) !== id ? 'Jellyfin a répondu pour un autre élément : je n’y touche pas.' : refusDEffacer(fiche, racineMusique)
      if (non) throw new ErreurJellyfin(non, 400)
      await ecris('DELETE', `/Items/${id}`)
    },
    /** Relit le .m3u8. « Default » remplace la liste ; « FullRefresh » sans tout remplacer garderait les chansons retirées. */
    relirePlaylist: (id: string) => ecris('POST', `/Items/${id}/Refresh?metadataRefreshMode=Default&imageRefreshMode=Default`),
    fichiersChanges: (l: { Path: string; UpdateType: 'Created' | 'Modified' | 'Deleted' }[]) => ecris('POST', '/Library/Media/Updated', { Updates: l }),
    nouveauFichier: (chemin: string) => ecris('POST', '/Library/Media/Updated', { Updates: [{ Path: chemin, UpdateType: 'Created' }] }),
  }
}
