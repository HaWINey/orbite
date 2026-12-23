/**
 * Types partagés (serveur et écran) du bloc Sauvegardes. Rien que des types : aucune dépendance à Node.
 */

/** Une ligne du journal : « 2026-12-20 07:30:03 UTC [sauvegarde] NAS OK … ». */
export type Ligne = {
  /** Heure de la ligne (ms, UTC). */
  at: number
  /** L'étiquette entre crochets : sauvegarde, fichiers, git… */
  tag: string
  msg: string
  /** echec : la ligne dit ÉCHEC ou erreur ; ok : réussite de la source ; info : le reste. */
  kind: 'ok' | 'echec' | 'info'
}

/** Une source surveillée (réglable dans config.blocs.sauvegardes.sources). */
export type SourceDef = {
  id: string
  titre: string
  /** Le journal à lire (défaut : config.blocs.sauvegardes.journal, sinon ~/crm-backup.log). */
  journal?: string
  /** L'étiquette entre crochets dans le journal. */
  etiquette: string
  /** Expression régulière d'une réussite, appliquée au message (défaut : « ^OK\b »). */
  ok?: string
  /** Âge maximal d'une réussite avant l'alerte (défaut : seuilHeures du bloc, 26 h). */
  seuilHeures?: number
}

export type Statut = 'ok' | 'vieille' | 'echec' | 'inconnue' | 'illisible'

/** Un jour (heure du Québec) : réussite, échec ou rien. */
export type Jour = { jour: string; etat: 'ok' | 'echec' | 'rien' }

export type SourceEtat = {
  id: string
  titre: string
  journal: string
  statut: Statut
  seuilHeures: number
  derniereReussite?: number
  /** « 65 copies sur le NAS », « 3 183 fichiers · 8,7 Go », « 150 branches · main 7913aa7 ». */
  detail?: string
  derniereErreur?: { at: number; msg: string }
  /** Pourquoi le journal n'a pas pu être lu (statut illisible). */
  erreurLecture?: string
  /** Les dernières lignes de cette source, la plus récente en dernier. */
  lignes: Ligne[]
  /** Les 14 derniers jours, du plus ancien à aujourd'hui. */
  jours: Jour[]
}

/** Ce que publie le sujet 'sauvegardes:etat'. */
export type Etat = {
  /** Heure de la dernière lecture des journaux. */
  maj: number
  sources: SourceEtat[]
  /** Ce qui n'a aucune sauvegarde connue (Plex, robot-musique, configs Docker…). */
  sans: string[]
  /** « Plus tard » : l'alerte « sans sauvegarde » est cachée jusqu'à cette heure. */
  plusTardJusqua?: number
  /** Où mène « Planifier » (le calendrier). */
  planifierHref: string
}
