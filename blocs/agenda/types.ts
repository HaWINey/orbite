/** Ce que partagent le serveur et l'écran du bloc Agenda. Heures « murales » = heure du Québec, sans fuseau. */

/** « 2026-12-22T14:00 » (heure du Québec) ; journée entière : « 2026-12-22 ». */
export type Mur = string

export type Rec = { freq: 'jour' | 'semaine' | 'mois' | 'annee'; /** semaine : 0 = dimanche */ jours?: number[]; /** dernier jour inclus */ fin?: string }

/** perso : privé, les autres voient « Occupé ». travail : l'équipe voit le titre dans Battlefield. */
export type Genre = 'perso' | 'travail'

export type Evenement = {
  id: string
  titre: string
  genre: Genre
  journee: boolean
  debut: Mur
  /** Journée entière : le dernier jour inclus. */
  fin: Mur
  lieu?: string
  notes?: string
  /** Minutes avant le début. */
  rappels: number[]
  /** Aucun client ne peut réserver à ces heures. */
  bloque: boolean
  rec?: Rec
  /** Jours (AAAA-MM-JJ) retirés de la série. */
  sauf: string[]
}

export type Tache = {
  id: string
  titre: string
  notes?: string
  /** minutes */
  duree: number
  echeance?: string
  /** Placée à la main (sinon Orbite lui trouve un trou). */
  place?: Mur
  fait?: number
  cree: number
}

/** Un rendez-vous ou un événement qui vit dans Battlefield. */
export type Travail = {
  type: 'appointment' | 'leadRdv' | 'clientRdv' | 'partnerCall' | 'subCall' | 'agendaEvent'
  id: string
  titre: string
  quoi: string
  debut: number
  fin: number
  journee: boolean
  adresse?: string
  telephone?: string
  notes?: string
  personne?: string
  /** À l’utilisateur, ou à personne en particulier. */
  mien: boolean
  /** Page dans Battlefield. */
  fiche?: string
  modifiable: boolean
}
export type Chantier = { id: string; nom: string; projet: string; debut: number; fin: number; mien: boolean }
export type TacheCrm = { id: string; titre: string; echeance: number | null; haute: boolean; pour?: string }

export type Depart = { cle: string; partir: number; minutes: number; marge: number; raison?: string; depuis: string }
export type Conflit = { cle: string; a: string; b: string; debut: number }

export type Synchro = {
  /** Une clé du CRM est réglée. */
  active: boolean
  /** Dernière lecture réussie du CRM. */
  lu: number | null
  erreur: string | null
  /** Changements pas encore rendus dans le CRM. */
  attente: number
}

/** Sujet « agenda:etat ». */
export type Etat = {
  evenements: Evenement[]
  taches: Tache[]
  travail: Travail[]
  chantiers: Chantier[]
  tachesCrm: TacheCrm[]
  /** Où vont les tâches sans heure : id → place trouvée. */
  places: Record<string, { debut: number; fin: number }>
  departs: Depart[]
  conflits: Conflit[]
  synchro: Synchro
  /** Le travail est connu entre ces deux moments. */
  de: number
  a: number
  crm: string
}
