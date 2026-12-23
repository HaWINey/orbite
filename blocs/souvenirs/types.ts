/**
 * Ce que le bloc Souvenirs publie sur le sujet 'souvenirs:jour' (partagé par le serveur et l'écran).
 */

/** Une photo (ou une vidéo : on montre son aperçu) prise le même jour, une année passée. */
export type Photo = {
  /** Id de l'élément dans Immich (uuid). La vignette : /api/b/souvenirs/thumb/<id>. */
  id: string
  /** Date de la prise, à l'heure de l'endroit où elle a été prise : « 2023-12-20 ». */
  date: string
  /** Ville, région ou pays, si Immich le connaît. */
  lieu?: string
  video?: boolean
  /** Vrai quand la version légère (720p) est prête. */
  leger?: true
  /** Lien qui ouvre la photo dans Immich (dans le Tailscale). */
  lien: string
}

export type Annee = { annee: number; ilya: number; photos: Photo[] }

export type Jour =
  | { etat: 'sans-cle' }
  | { etat: 'erreur'; date: string; message: string }
  | { etat: 'vide'; date: string }
  | { etat: 'ok'; date: string; annees: Annee[] }
