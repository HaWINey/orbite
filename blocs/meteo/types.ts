/** Ce que le serveur publie sur 'meteo:etat'. Heures en ms epoch. */
export type Precip = 'pluie' | 'neige' | 'verglas' | 'melange'
export type Ciel = 'soleil' | 'variable' | 'nuages' | 'brume' | 'orage' | Precip

export type Heure = {
  /** Début de l'heure : la pluie ou la neige est celle qui tombe de `at` à `at` + 1 h. */
  at: number
  temp: number
  ciel: Ciel
  /** Probabilité de précipitations, 0 à 100. */
  prob: number
}

export type Episode = { type: Precip; de: number; a: number; /** pluie, en mm */ mm: number; /** neige, en cm */ cm: number; /** plus forte probabilité, 0 à 100 */ prob: number }

export type Jour = { at: number; ciel: Ciel; min: number; max: number; lever: number; coucher: number; mm: number; cm: number; prob: number }

export type Etat = {
  lieu: string
  /** Dernière lecture réussie ; null si la météo n'a jamais répondu. */
  lu: number | null
  /** Pourquoi la dernière lecture a échoué. */
  erreur: string | null
  actuel: { temp: number; ressenti: number; vent: number; ciel: Ciel } | null
  heures: Heure[]
  episodes: Episode[]
  jours: Jour[]
}
