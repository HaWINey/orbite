/** Bloc Musique : les types partagés entre le serveur et l'écran. Voir CONTRAT.md. */

/** Une piste de la bibliothèque (Jellyfin). `id` = id Jellyfin (32 hexadécimaux). */
export type Piste = {
  id: string
  titre: string
  artiste: string
  artisteId?: string
  album?: string
  albumId?: string
  /** secondes */
  duree: number
  no?: number
  disque?: number
  annee?: number
  /** L'id à donner à /pochette/:id (absent : pas d'image, on dessine une pochette en pixels). */
  image?: string
  aime?: boolean
  qualite: Qualite
}
/** flac = sans perte · 320 = avec perte, 256 kbit/s et plus · bas = avec perte, moins · youtube = copie YouTube */
export type Qualite = 'flac' | '320' | 'bas' | 'youtube'

export type Album = { id: string; titre: string; artiste: string; artisteId?: string; annee?: number; image?: string; pistes?: number }
export type Artiste = { id: string; nom: string; image?: string; albums?: number }
export type Playlist = { id: string; nom: string; image?: string; pistes: number; /** secondes */ duree?: number; /** vient d'un manifeste du majordome */ manifeste?: boolean; sorte?: 'manifeste' | 'jellyfin'; /** titres pas encore téléchargés */ manquants?: number }

/** D'où vient ce qui joue : sert au shuffle (un sac par source) et à « lecture depuis… ». */
export type Source =
  | { type: 'tout' }
  | { type: 'aimes' }
  | { type: 'album' | 'artiste' | 'playlist'; id: string; nom?: string }
  | { type: 'liste'; nom?: string }
  /** Radio infinie à partir d'une piste (lot 4). */
  | { type: 'radio'; id: string; nom?: string }

export type Page<T> = { items: T[]; total: number; debut: number }

export type Accueil = { recents: Album[]; ajoutes: Album[]; playlists: Playlist[]; plusJouees: Piste[]; aimes: number; total: { pistes: number; albums: number; artistes: number } }
export type PageArtiste = { artiste: Artiste; albums: Album[]; titres: Piste[] }
export type PageAlbum = { album: Album; pistes: Piste[] }
export type PagePlaylist = { playlist: Playlist; pistes: Piste[]; /** Titres du manifeste pas encore dans la bibliothèque. */ manquants: Manquant[]; /** L'ordre complet (lot 3). */ rangees: RangeePlaylist[]; version: string }
export type Manquant = { artiste: string; titre: string; rang: number }
/** Une ligne d'une playlist. `cle` est unique dans la playlist et reste la même quand on déplace. */
export type RangeePlaylist = { cle: string } & ({ piste: Piste } | { manque: { artiste: string; titre: string; cat?: number } })
/** Un titre à ajouter à une playlist. */
export type Titre = { piste: string } | { cat: number } | { artiste: string; titre: string }
export type ApercuImport = {
  nom: string
  /** Dans l'ordre. `ici` : déjà dans la bibliothèque ; `cat` : trouvé au catalogue, téléchargeable ; ni l'un ni l'autre : introuvable. */
  titres: { artiste: string; titre: string; ici?: Piste; cat?: PisteCat }[]
  /** La source n'a pas tout donné (Spotify sans compte : 100 titres au plus). */
  tronque?: boolean
}

/** GET /onde/:id : le spectre de la chanson, calculé d'avance. `d` = base64 de images × bandes octets (0 à 255). */
export type Onde = { ips: number; bandes: number; d: string }

/* ---------- Lot 2 : le catalogue (Deezer) et les téléchargements ---------- */

export type PisteCat = {
  /** id Deezer */
  cat: number
  titre: string
  artiste: string
  artisteCat: number
  album: string
  albumCat: number
  duree: number
  no?: number
  disque?: number
  annee?: number
  isrc?: string
  /** Chemin d'image servi par Orbite. */
  image?: string
  /** Vrai : /catalogue/extrait/:cat joue 30 secondes. */
  extrait: boolean
  /** La piste de la bibliothèque, si l’utilisateur l'a déjà. */
  locale?: Piste
}
export type AlbumCat = { cat: number; titre: string; artiste: string; artisteCat: number; annee?: number; image?: string; pistes?: number; /** album, single, ep, compile */ genre?: string }
export type ArtisteCat = { cat: number; nom: string; image?: string; albums?: number }

export type Recherche = {
  q: string
  ici: { pistes: Piste[]; albums: Album[]; artistes: Artiste[] }
  /** null : le catalogue ne répond pas (la bibliothèque reste utilisable). */
  catalogue: { pistes: PisteCat[]; albums: AlbumCat[]; artistes: ArtisteCat[] } | null
}

export type EtatDemande = 'attente' | 'recherche' | 'telecharge' | 'range' | 'prete' | 'echec' | 'annulee'
export type SourceTel = 'soulseek' | 'lidarr' | 'youtube'
/** Une chanson demandée. Le sujet 'musique:telechargements' publie Demande[], la plus récente d'abord. */
export type Demande = {
  id: string
  cat: PisteCat
  etat: EtatDemande
  source?: SourceTel
  qualite?: Qualite
  /** 0 à 1 pendant 'telecharge' */
  progres?: number
  /** Une phrase courte et claire pour l’utilisateur. */
  detail?: string
  /** Quand elle est prête. */
  piste?: Piste
  /** Une copie YouTube est prête, le FLAC est encore cherché. */
  chercheMieux?: boolean
  le: number
}

/* ---------- Lot 4 : l'IA, les paroles, la planète ---------- */

/** Un titre proposé : `ici` (dans la bibliothèque) ou `cat` (à télécharger), l'un des deux toujours présent. */
export type Propose = { cle: string; artiste: string; titre: string; raison: string; ici?: Piste; cat?: PisteCat }
export type Suggestions = { titres: Propose[]; /** Quand elles ont été faites ; null : jamais. */ le: number | null }
export type PlaylistProposee = { nom: string; titres: Propose[] }
export type Mix = { /** AAAA-MM-JJ, heure de Québec */ jour: string; titre: string; mot: string; pistes: Piste[] }
export type Paroles = { etat: 'synchro' | 'texte' | 'instrumentale' | 'aucune'; lignes: { /** secondes, si synchro */ t?: number; mot: string }[] }
export type Planete = { astres: { id: string; nom: string; image?: string; /** 0 à 1 */ poids: number; ecoutes: number; genre?: string }[] }
