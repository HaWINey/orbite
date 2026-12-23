/** Ce que le serveur et l'écran du bloc Cinéma se disent. */
export type Sorte = 'film' | 'serie'
export type Filtre = 'tout' | Sorte

export type Titre = {
  /** « film:27205 » : la sorte et le numéro TMDB. */
  cle: string
  sorte: Sorte
  tmdb: number
  titre: string
  annee?: number
  affiche?: string
  note?: number
  /** Minutes (un épisode pour une série). */
  duree?: number
  /** Dans Plex, prêt à regarder. */
  chezToi: boolean
  /** Demandé, pas encore arrivé. */
  demande?: boolean
  /** Part déjà regardée, 0 à 1. */
  avance?: number
  /** « S5 É3 » pour l'épisode à reprendre. */
  episode?: string
}

export type Rayon = { id: string; nom: string; raison?: string; ou: 'chez-toi' | 'decouvrir'; theme?: string; titres: Titre[] }
export type Categorie = { id: string; nom: string; nb: number }

export type Accueil =
  | { etat: 'sans-cle' }
  | { etat: 'erreur'; message: string }
  | { etat: 'ok'; tirage: number; reprendre: Titre[]; rayons: Rayon[]; categories: Categorie[]; cherche: boolean; note?: string }

export type PageCategorie = { id: string; nom: string; chezToi: Titre[]; decouvrir: Titre[] }

export type Personne = { id: number; nom: string; photo?: string; role?: string }
export type Sexe = 'femme' | 'homme' | 'non-binaire'
/** Une personne : sa bio et ses titres. Le couple arrive à part (Wikidata est lent). */
export type FichePersonne = {
  id: number
  nom: string
  photo?: string
  bio: string
  /** La bio n'existe pas en français. */
  bioAnglaise?: true
  sexe?: Sexe
  /** AAAA-MM-JJ */
  naissance?: string
  deces?: string
  age?: number
  lieu?: string
  /** La liste des titres n'a pas pu être lue. */
  sansTitres?: true
  /** Les plus connus d'abord. */
  titres: Titre[]
}
export type Episode = {
  numero: number
  titre: string
  resume: string
  image?: string
  /** AAAA-MM-JJ */
  date?: string
  aVenir?: true
  note?: number
  duree?: number
  /** Dans Plex. */
  ici: boolean
  vu?: true
  avance?: number
}
export type Couple = { nom: string; marie: boolean; debut?: number; fin?: number }
export type Partenaires = { actuel?: Couple; autres: Couple[] }

export type Fiche = Titre & {
  resume: string
  slogan?: string
  genres: string[]
  avec: Personne[]
  de: Personne[]
  bande?: { cle: string; nom: string }
  saisons?: Array<{ numero: number; nom: string; episodes: number; etat: 'ici' | 'partiel' | 'demandee' | 'non' }>
  semblables: Titre[]
}

export type Tele = { id: string; nom: string; modele: string; repond: boolean; allumee: boolean }
export type Teles = { liste: Tele[]; choisie?: string; cherche: boolean; aCherche: boolean }
export type Joue = { titre: string; detail?: string; appareil: string; pause: boolean; avance: number } | null

export type Suivi = {
  cle: string
  titre: string
  etat: 'cherche' | 'pas-sorti' | 'telecharge' | 'bloque' | 'pret'
  /** 0 à 1, quand la taille est connue. */
  part?: number
  detail?: string
  /** Demandé dans Orbite (sinon : déjà dans la file de Radarr ou Sonarr). */
  mien?: true
}

/** Ce que « Vérifier » a fait : cherché une autre version, rangé, retiré ; et ce qui reste à voir. */
export type Verification = {
  /** Jetés et recherchés de nouveau. */
  remplaces: number
  /** Rien à jeter, mais encore à trouver. */
  relances: number
  /** Faux d'un titre qui n'est pas encore sorti. */
  pasSortis: number
  importes: number
  retires: number
  restes: Array<{ titre: string; raison: string }>
}

export type Lancement = { joue: boolean; message: string }
