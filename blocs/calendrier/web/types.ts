/** Ce que publie la partie serveur (blocs/calendrier/server/index.ts). */

export type Derniere = {
  at: number | null
  etat: 'ok' | 'erreur' | 'silence' | 'inconnu'
  journal?: string
  extrait?: string[]
  partage?: number
}

export type Tache = {
  id: string
  source: 'cron' | 'systeme' | 'utilisateur'
  nom: string
  quoi?: string
  groupe?: string
  horaire: string
  commande?: string
  nomDonne?: string
  frequence: string
  intervalleMin: number | null
  frequente: boolean
  importante: boolean
  prochaine: number | null
  prochaines: number[]
  derniere: Derniere
  lancable: boolean
  modifiable: boolean
}

export type Etat = { at: number; tz: string; version: string; taches: Tache[]; erreurs: string[] }

export type Lancement = {
  id: string
  tache: string
  nom: string
  debut: number
  fin?: number
  code?: number
  enCours: boolean
  sortie: string
}

export type Apercu = { erreur: string } | { frequence: string; prochaines: number[] }
