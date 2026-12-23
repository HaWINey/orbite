/**
 * L'assistant général : chaque bloc dit ce qu'il sait faire (`assistant` dans defineBloc), le bloc assistant choisit et lance.
 * Aussi : lire un sujet une seule fois, retrouver un nom dit à voix haute, et avertir quand le micro écoute.
 */
import type { WebBloc } from './blocs.ts'
import { getLink } from './runtime.ts'

export type Champs = Record<string, string>

export type Ordre = {
  /** Minuscules et « _ », unique dans Orbite : commence par le nom du bloc (« musique_jouer »). */
  nom: string
  /** Pour Claude : quand s'en servir. */
  quoi: string
  /** Pour Claude : chaque champ et ce qu'on y met. Tous sont du texte ; un champ absent n'arrive pas. */
  champs?: Record<string, string>
  /** Une question : l’utilisateur doit toucher « Oui » avant que ça parte. Obligatoire pour ce qui envoie, arrête ou supprime. */
  confirmer?: (c: Champs) => string
  /** L'ordre ouvre une page : le panneau s'enlève. */
  ouvre?: true
  /** Fait la chose et rend la phrase à montrer. Lance une erreur lisible si ça ne marche pas. */
  faire: (c: Champs) => string | Promise<string>
}

export type Assistant = {
  ordres?: Ordre[]
  /** Ce que Claude doit savoir pour répondre (noms des playlists, agenda des prochains jours…). Court. */
  contexte?: () => unknown
  /** Des noms propres, pour aider la dictée. */
  mots?: () => string[] | Promise<string[]>
  /** Appelé pendant le toucher de l’utilisateur : le navigateur ne laisse partir le son qu'après un toucher. */
  geste?: () => void
}

let actifs: WebBloc[] = []
/** Le cœur dit quels blocs sont allumés. */
export const poserBlocs = (l: WebBloc[]) => void (actifs = l)
export const blocsActifs = () => actifs

/** La valeur d'un sujet, lue une fois ; undefined si rien ne vient à temps (bloc éteint). */
export function lireSujet<T>(topic: string, delai = 1500): Promise<T | undefined> {
  return new Promise((ok) => {
    let off: (() => void) | undefined
    let fini = false
    const fin = (v?: T) => {
      if (fini) return
      fini = true
      clearTimeout(t)
      off?.()
      ok(v)
    }
    const t = setTimeout(() => fin(), delai)
    off = getLink().subscribe(topic, (d) => fin(d as T))
    if (fini) off()
  })
}

const plat = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Celui dont le nom ressemble le plus à ce qui a été dit ; undefined si rien n'est assez proche. */
export function trouver<T>(liste: T[], nom: (x: T) => string, dit: string): T | undefined {
  const q = plat(dit)
  if (!q) return undefined
  const mots = q.split(' ')
  let best: T | undefined
  let score = 0
  for (const x of liste) {
    const n = plat(nom(x))
    if (!n) continue
    if (n === q) return x
    const ceux = n.split(' ')
    const communs = mots.filter((m) => ceux.includes(m)).length
    const s = n.startsWith(q) || ` ${n} `.includes(` ${q} `) ? 0.95 : (2 * communs) / (mots.length + ceux.length)
    if (s > score) [best, score] = [x, s]
  }
  return score >= 0.6 ? best : undefined
}

const ecoutent = new Set<(on: boolean) => void>()
/** Le micro s'ouvre ou se ferme : ce qui fait du bruit se tait pendant ce temps. */
export const signalerMicro = (on: boolean) => ecoutent.forEach((f) => f(on))
export const surMicro = (f: (on: boolean) => void) => (ecoutent.add(f), () => void ecoutent.delete(f))
