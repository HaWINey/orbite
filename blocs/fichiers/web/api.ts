/** Ce que l'écran du bloc Fichiers demande au serveur, et les petits textes communs. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { TZ, formatHour, sessionHref } from '@orbite/core'
import { nomDe, parentDe, type Entree, type Genre, type Liste } from '../server/types.ts'

const lien = (route: string, q: Record<string, string>) => `/api/b/fichiers/${route}?${new URLSearchParams(q)}`
export const brut = (chemin: string) => lien('brut', { chemin })
export const telecharger = (chemin: string, genre: Genre) => (genre === 'dossier' ? lien('zip', { chemin }) : lien('brut', { chemin, telecharger: '1' }))
/** `v` : la date du fichier, pour que l'image change quand il change. */
export const vignette = (chemin: string, t: 360 | 2048, v: number) => lien('vignette', { chemin, t: String(t), v: String(v) })
export const versFichier = (chemin: string) => sessionHref('fichiers', chemin)

export async function lire<T>(route: string, q: Record<string, string>): Promise<T> {
  let r: Response
  try {
    r = await fetch(lien(route, q))
  } catch {
    throw new Error('Pas de lien avec le serveur. Réessaie dans un instant.')
  }
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Ça n’a pas marché. Réessaie.')
  return d as T
}

/** Une action de rangement : ce qu'on dit après, et de quoi l'annuler. */
export type Fini = { mot: string; erreurs: string[]; annuler?: { action: string; data: unknown } }
export const combien = (n: number, quoi = 'élément') => `${n} ${quoi}${n > 1 ? 's' : ''}`

export const ICONE: Record<Genre, string> = {
  dossier: 'folder', image: 'image', raw: 'image', video: 'film', audio: 'music', pdf: 'file', texte: 'note', markdown: 'note', csv: 'list', html: 'file', archive: 'box', bureau: 'file', autre: 'file',
}

export function poids(n: number): string {
  const u = ['o', 'Ko', 'Mo', 'Go', 'To']
  let i = 0
  while (n >= 1000 && i < u.length - 1) {
    n /= 1000
    i++
  }
  return `${(i > 1 && n < 100 ? n.toFixed(1) : String(Math.round(n))).replace('.', ',')} ${u[i]}`
}

const jourF = new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' })
/** L'heure si c'est aujourd'hui, sinon la date. */
export const quand = (t: number, now = Date.now()) => (jourF.format(t) === jourF.format(now) ? formatHour(t) : jourF.format(t))

export type Tri = 'nom' | 'date' | 'taille'
const ordre = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })
/** Les dossiers d'abord ; date et taille : le plus récent, le plus gros en haut. */
export function trier(l: Entree[], tri: Tri): Entree[] {
  const d = (e: Entree) => (e.genre === 'dossier' ? 0 : 1)
  return [...l].sort((a, b) => d(a) - d(b) || (tri === 'date' ? b.mtime - a.mtime : tri === 'taille' ? b.taille - a.taille : 0) || ordre.compare(a.nom, b.nom))
}

/** Un réglage gardé sur cet appareil. */
export function useGarde<T extends string>(cle: string, defaut: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      return (localStorage.getItem(`orbite:fichiers:${cle}`) as T) || defaut
    } catch {
      return defaut
    }
  })
  return [
    v,
    (x) => {
      setV(x)
      try {
        localStorage.setItem(`orbite:fichiers:${cle}`, x)
      } catch {
        /* stockage refusé : le choix vaut pour cette page */
      }
    },
  ]
}

export type Etape = { liste?: Liste; fichier?: string; erreur?: string; charge: boolean; relire: () => void }
/** Le contenu d'un dossier. `chemin` peut être un fichier : la liste est alors celle de son dossier, sans la relire. */
export function useListe(chemin: string): Etape {
  const [s, setS] = useState<{ liste?: Liste; erreur?: string; pour?: string; fichier?: string }>({})
  const tour = useRef(0)
  const connu = !!s.liste && !s.erreur && (s.liste.chemin === chemin || (s.liste.chemin === parentDe(chemin) && s.liste.entrees.some((e) => e.nom === nomDe(chemin) && e.genre !== 'dossier')))
  const demander = useCallback((c: string) => {
    if (!c) return
    const t = ++tour.current
    lire<Liste>('liste', { chemin: c }).then(
      (liste) => t === tour.current && setS({ liste, pour: c }),
      (e: Error) => t === tour.current && setS((x) => ({ ...(x.liste?.chemin === c ? x : {}), erreur: e.message, pour: c })),
    )
  }, [])
  useEffect(() => {
    if (!connu) demander(chemin)
  }, [chemin, connu, demander])
  const dossier = s.liste?.chemin
  const relire = useCallback(() => demander(dossier ?? chemin), [demander, dossier, chemin])
  // De retour sur la page (onglet, iPhone rouvert) : le dossier a pu changer. Rien n'est demandé au repos.
  useEffect(() => {
    const f = () => document.visibilityState === 'visible' && relire()
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [relire])
  if (connu) return { liste: s.liste, fichier: s.liste!.chemin === chemin ? undefined : nomDe(chemin), charge: false, relire }
  return { erreur: s.pour === chemin ? s.erreur : undefined, charge: s.pour !== chemin, relire }
}
