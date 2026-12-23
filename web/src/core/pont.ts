/**
 * Le pont entre blocs : un bloc n'en importe jamais un autre, il offre ou demande ici.
 * - outils : un bloc offre un composant (`offrirOutils`), un autre l'affiche s'il existe (`outil`, undefined si le bloc manque).
 * - fichiers donnés à une conversation Claude : ils attendent le composeur de leur session (`donner`, `surDon`).
 */
import type { FC } from 'react'

/** Un fichier ou un dossier déjà sur le serveur : son vrai chemin suffit, rien n'est copié. */
export type FichierServeur = { nom: string; path: string }

export type Outils = {
  /** Fenêtre pour choisir des fichiers du serveur ou du NAS (offerte par le bloc fichiers). */
  JoindreFichiers: FC<{ onChoix: (l: FichierServeur[]) => void; onFermer: () => void }>
  /** Bouton « Enregistrer dans… » pour un document d'une conversation (offert par le bloc fichiers). */
  RangerDocument: FC<{ session: string; path: string; projet?: string }>
  /** Les notes de l’utilisateur pour une session Claude ou un projet, à lire et à écrire sur place (offert par le bloc notes). */
  NotesProjet: FC<{ session?: string; projet?: string }>
  /** Bouton de dictée : on touche, on parle, on touche ; le texte revient (offert par le bloc assistant). Rien si la voix n'est pas installée. */
  Micro: FC<{ onTexte: (t: string) => void; disabled?: boolean; className?: string }>
}
const outils: Partial<Outils> = {}
export const offrirOutils = (o: Partial<Outils>) => void Object.assign(outils, o)
export const outil = <K extends keyof Outils>(nom: K): Outils[K] | undefined => outils[nom]

const dons = new Map<string, FichierServeur[]>()
const guetteurs = new Set<() => void>()
export function donner(session: string, l: FichierServeur[]): void {
  dons.set(session, [...(dons.get(session) ?? []), ...l])
  guetteurs.forEach((f) => f())
}
/** Reçoit une seule fois chaque don fait à cette session, même fait avant l'appel. */
export function surDon(session: string, prendre: (l: FichierServeur[]) => void): () => void {
  const f = () => {
    const l = dons.get(session)
    if (l && dons.delete(session)) prendre(l)
  }
  f()
  guetteurs.add(f)
  return () => void guetteurs.delete(f)
}
