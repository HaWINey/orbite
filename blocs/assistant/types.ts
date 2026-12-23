/** Ce que l'écran et le serveur du bloc Assistant se disent. */

/** Sujet « assistant:etat ». */
export type Etat = { /** La dictée est installée sur le serveur. */ voix: boolean }

export type OrdreDit = { nom: string; quoi: string; champs?: Record<string, string> }
/** Action « demander ». */
export type Demande = {
  texte: string
  /** Les derniers échanges, du plus vieux au plus récent. */
  avant: Array<{ moi: string; toi: string }>
  ordres: OrdreDit[]
  contexte: Record<string, unknown>
}
export type Reponse = { dit: string; ordres: Array<{ nom: string; champs: Record<string, string> }> }
