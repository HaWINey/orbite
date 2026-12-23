/** Le rangement de la Maison : calculs purs (aucun écran ici). Les colonnes vont de 0 à n - 1. */
import type { ReactNode } from 'react'
import type { EtatMaison, Place } from '../../../server/src/maison.ts'

export type { EtatMaison, Place }

export type Tuile = {
  id: string
  titre: string
  rendu: ReactNode
  /** Colonne de départ sur ordinateur (1 à 3). */
  colonne: number
  large?: boolean
  /** Hauteur de départ : 1 Petit, 2 Moyen (sans précision), 3 Grand, 4 Géant. */
  hauteur?: Rangs
  /** Hauteur de départ quand il n'y a qu'une colonne (téléphone), si elle est différente. */
  hauteurSeul?: Rangs
  cacheAuDepart?: boolean
  /** La page qu'ouvre un clic sur la barre de titre, quand la fenêtre n'a pas déjà son lien (« ouvrir », « 7 jours »…). */
  ouvre?: string
}

/** Les hauteurs standard. Un Moyen = deux Petits et l'écart entre eux : tout s'emboîte. */
export type Rangs = 1 | 2 | 3 | 4
export const TAILLES: Array<{ h: Rangs; nom: string; court: string }> = [
  { h: 1, nom: 'Petit', court: 'P' },
  { h: 2, nom: 'Moyen', court: 'M' },
  { h: 3, nom: 'Grand', court: 'G' },
  { h: 4, nom: 'Géant', court: 'XG' },
]
export const ECART = 16
export const RANG = 184 // px d'un Petit
/** La hauteur en px de `h` rangs. */
export const px = (h: number) => (h > 0 ? h * (RANG + ECART) - ECART : 0)

export const colonnesPour = (largeur: number) => (largeur < 760 ? 1 : largeur < 1100 ? 2 : 3)

export const estCache = (t: Tuile, e: EtatMaison) => (t.cacheAuDepart ? !e.montres.includes(t.id) : e.caches.includes(t.id))

/** Une place dont la hauteur est connue. */
export type Pose = Place & { h: Rangs }
const poses = (l: Place[]): Pose[] => l.map((p) => ({ ...p, h: p.h ?? 2 }))

const ESSAIS = 20_000

/**
 * Emboîte les blocs sans trou : on remplit toujours la case libre la plus haute, avec le premier bloc qui y va (d'abord
 * ceux qui voulaient cette colonne, sinon le suivant de la liste) ; si ça coince plus loin, on revient en arrière.
 * S'il manque des cases pour finir égal, elles sont tout en bas. Une seule colonne : rien à emboîter.
 */
export function emboiter(liste: Place[], n: number): Pose[] {
  const blocs = poses(liste)
  if (n === 1 || !blocs.length) return blocs
  const aire = blocs.reduce((s, p) => s + p.w * p.h, 0)
  // Au plus 3 colonnes : deux blocs larges ne sont jamais côte à côte, leurs hauteurs s'additionnent.
  const larges = blocs.reduce((s, p) => s + (p.w * 2 > n ? p.h : 0), 0)
  const mini = Math.max(Math.ceil(aire / n), larges, ...blocs.map((p) => p.h))
  let essais = 0
  const chercher = (max: number): Pose[] | null => {
    const bas = Array<number>(n).fill(0)
    const fait: Pose[] = []
    const reste = [...blocs]
    const pas = (): boolean => {
      if (!reste.length) return true
      if (++essais > ESSAIS) return false
      const y = Math.min(...bas)
      if (y >= max) return false
      const c = bas.indexOf(y)
      let place = 0
      while (c + place < n && bas[c + place] === y) place++
      const choix = [...reste.filter((p) => p.c === c), ...reste.filter((p) => p.c !== c)]
      const vus = new Set<string>()
      for (const p of choix) {
        const forme = `${p.w}x${p.h}`
        if (p.w > place || y + p.h > max || vus.has(forme)) continue
        vus.add(forme) // une même forme coincerait de la même façon
        const i = reste.indexOf(p)
        reste.splice(i, 1)
        fait.push({ ...p, c })
        for (let k = c; k < c + p.w; k++) bas[k] = y + p.h
        if (pas()) return true
        for (let k = c; k < c + p.w; k++) bas[k] = y
        fait.pop()
        reste.splice(i, 0, p)
      }
      // Plus rien ne va ici : la colonne s'arrête, si les cases perdues sont permises.
      const perdu = bas.reduce((s, b) => s + max - b, 0) - reste.reduce((s, p) => s + p.w * p.h, 0)
      if (perdu < max - y) return false
      bas[c] = max
      if (pas()) return true
      bas[c] = y
      return false
    }
    return pas() ? fait : null
  }
  for (let max = mini; max <= mini + 4; max++) {
    essais = 0
    const r = chercher(max)
    if (r) return r
  }
  return blocs
}

/** Le rangement de départ : la colonne et la taille voulues par chaque bloc, puis on emboîte. */
export function depart(tuiles: Tuile[], n: number): Pose[] {
  const base = tuiles.map((t): Place => {
    const w = t.large ? Math.min(2, n) : 1
    return { id: t.id, c: Math.min(t.colonne - 1, n - w), w, h: n === 1 ? t.hauteurSeul ?? t.hauteur : t.hauteur }
  })
  return emboiter(n === 2 ? [...base.filter((p) => p.w > 1), ...base.filter((p) => p.w === 1)] : base, n)
}

/**
 * Le rangement gardé, plus les blocs arrivés depuis. Un bloc absent (éteint, en erreur) garde sa place. Un rangement
 * d'avant les tailles standard (sans hauteur) reçoit celles de départ et s'emboîte une fois.
 */
export function places(tuiles: Tuile[], n: number, garde: Place[] | undefined, visible: (id: string) => boolean = () => true): Pose[] {
  const base = depart(tuiles.filter((t) => visible(t.id)), n)
  const caches = depart(tuiles.filter((t) => !visible(t.id)), n)
  if (!garde) return [...base, ...caches]
  const connus = new Set(garde.map((p) => p.id))
  const taille = new Map([...base, ...caches].map((p) => [p.id, p.h]))
  const tout = poses([...garde, ...base.filter((p) => !connus.has(p.id)), ...caches.filter((p) => !connus.has(p.id))].map((p) => ({ ...p, h: p.h ?? taille.get(p.id) })))
  if (garde.every((p) => p.h || !taille.has(p.id))) return tout
  return ranger(tout, n, visible)
}

/** Emboîte les blocs visibles ; les autres gardent leurs réglages, à la fin. */
export const ranger = (liste: Place[], n: number, visible: (id: string) => boolean): Pose[] => [
  ...emboiter(liste.filter((p) => visible(p.id)), n),
  ...poses(liste.filter((p) => !visible(p.id))),
]

export type Boite = Pose & { /** Le premier rang (0 = en haut). */ r: number; vide: boolean }

/** Pose chaque bloc visible au premier endroit libre de ses colonnes. Un bloc vide ne prend pas de place. */
export function poser(liste: Place[], n: number, vide: (id: string) => boolean): { boites: Boite[]; rangs: number } {
  const pris = new Set<string>()
  let rangs = 0
  const boites = poses(liste).map((p): Boite => {
    if (vide(p.id)) return { ...p, r: 0, vide: true }
    const cases = (r: number) => Array.from({ length: p.w * p.h }, (_, i) => `${p.c + (i % p.w)},${r + Math.floor(i / p.w)}`)
    let r = 0
    while (cases(r).some((k) => pris.has(k))) r++
    cases(r).forEach((k) => pris.add(k))
    rangs = Math.max(rangs, r + p.h)
    return { ...p, r, vide: false }
  })
  return { boites, rangs }
}

/** Les boîtes pleines, de haut en bas. */
const deHautEnBas = (b: Boite[]) => b.filter((x) => !x.vide).sort((x, y) => x.r - y.r)

/**
 * Déplace `id` vers la colonne `c`, à la hauteur `y` (en rangs) : il passe devant le premier bloc visible de ses colonnes
 * dont le milieu est plus bas. On mesure sans le bloc tenu, sinon deux blocs de tailles différentes s'échangeraient sans fin.
 */
export function deplacer(liste: Place[], id: string, c: number, y: number, n: number, visible: (id: string) => boolean, vide: (id: string) => boolean): Place[] {
  const moi = liste.find((p) => p.id === id)
  if (!moi) return liste
  const place = { ...moi, c: Math.max(0, Math.min(n - moi.w, c)) }
  const autres = liste.filter((p) => p.id !== id)
  const { boites } = poser(autres.filter((p) => visible(p.id)), n, vide)
  const devant = deHautEnBas(boites).find((b) => b.c < place.c + place.w && place.c < b.c + b.w && b.r + b.h / 2 > y)
  const i = devant ? autres.findIndex((p) => p.id === devant.id) : autres.length
  return [...autres.slice(0, i), place, ...autres.slice(i)]
}

/** Au clavier : un cran à gauche, à droite, en haut ou en bas. */
export function cran(liste: Place[], id: string, sens: 'gauche' | 'droite' | 'haut' | 'bas', n: number, visible: (id: string) => boolean, vide: (id: string) => boolean): Place[] {
  const { boites } = poser(liste.filter((p) => visible(p.id)), n, vide)
  const moi = boites.find((b) => b.id === id)
  if (!moi) return liste
  if (sens === 'gauche' || sens === 'droite') return deplacer(liste, id, moi.c + (sens === 'gauche' ? -1 : 1), moi.r, n, visible, vide)
  const voisins = deHautEnBas(boites).filter((b) => b.id !== id && b.c < moi.c + moi.w && moi.c < b.c + b.w)
  const autre = sens === 'haut' ? voisins.filter((b) => b.r < moi.r).at(-1) : voisins.find((b) => b.r > moi.r)
  if (!autre) return liste
  const sans = liste.filter((p) => p.id !== id)
  const i = sans.findIndex((p) => p.id === autre.id) + (sens === 'haut' ? 0 : 1)
  return [...sans.slice(0, i), liste.find((p) => p.id === id)!, ...sans.slice(i)]
}

/** Change la taille : `w` colonnes (1 ou 2) et `h` rangs. */
export const tailler = (liste: Place[], id: string, n: number, t: { w?: number; h?: Rangs }): Place[] =>
  liste.map((p) => {
    if (p.id !== id) return p
    const w = Math.min(t.w ?? p.w, n)
    return { ...p, w, h: t.h ?? p.h, c: Math.min(p.c, n - w) }
  })
