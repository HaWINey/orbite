/** Les très longues listes : des pages de 100 lues au besoin, gardées pour revenir en arrière sans attendre. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Page } from '../../types.ts'
import { lire } from '../api.ts'

export const PAR_PAGE = 100
/** Une page plus vieille est relue (l'ancienne reste affichée en attendant). */
const VIEUX = 5 * 60_000
const MAX_PAGES = 120
const ATTENTE = 90

export class Lot<T> {
  total: number | undefined
  erreur: string | undefined
  version = 0
  private pages = new Map<number, { items: T[]; le: number }>()
  private enCours = new Map<number, Promise<void>>()
  private abonnes = new Set<() => void>()
  private minuterie: ReturnType<typeof setTimeout> | undefined
  constructor(private base: string) {}

  at(i: number): T | undefined {
    return this.pages.get(Math.floor(i / PAR_PAGE))?.items[i % PAR_PAGE]
  }
  abonner = (f: () => void) => {
    this.abonnes.add(f)
    return () => void this.abonnes.delete(f)
  }
  lireVersion = () => this.version
  private dire() {
    this.version++
    this.abonnes.forEach((f) => f())
  }
  page(n: number): Promise<void> {
    const deja = this.enCours.get(n)
    if (deja) return deja
    const p = lire<Page<T>>(`${this.base}${this.base.includes('?') ? '&' : '?'}debut=${n * PAR_PAGE}&n=${PAR_PAGE}`)
      .then(
        (r) => {
          this.pages.delete(n)
          this.pages.set(n, { items: r.items, le: Date.now() })
          if (this.pages.size > MAX_PAGES) this.pages.delete(this.pages.keys().next().value!)
          this.total = r.total
          this.erreur = undefined
        },
        (e: Error) => void (this.erreur = e.message),
      )
      .then(() => {
        this.enCours.delete(n)
        this.dire()
      })
    this.enCours.set(n, p)
    return p
  }
  /** Ce qui est à l'écran : lu après une courte pause, pour ne pas tout demander pendant un long défilement. */
  voir(de: number, a: number) {
    clearTimeout(this.minuterie)
    const manque: number[] = []
    for (let n = Math.floor(Math.max(0, de) / PAR_PAGE); n <= Math.floor(Math.max(0, a) / PAR_PAGE); n++) {
      const p = this.pages.get(n)
      if ((!p || Date.now() - p.le > VIEUX) && (this.total === undefined || n * PAR_PAGE < this.total)) manque.push(n)
    }
    if (!manque.length) return
    if (this.total === undefined) manque.forEach((n) => void this.page(n))
    else this.minuterie = setTimeout(() => manque.forEach((n) => void this.page(n)), ATTENTE)
  }
  /** Les éléments déjà lus qui se suivent autour de i (pour mettre la liste dans la file). */
  suite(i: number): { items: T[]; index: number } {
    let de = i
    while (de > 0 && this.at(de - 1) !== undefined) de--
    const items: T[] = []
    for (let j = de; ; j++) {
      const x = this.at(j)
      if (x === undefined) break
      items.push(x)
    }
    return { items, index: i - de }
  }
  reessayer() {
    this.erreur = undefined
    this.dire()
    void this.page(0)
  }
  /** Le premier rang dont la lettre est `lettre` ou plus loin : quelques pages lues, pas toute la liste. */
  async trouverLettre(lettre: string, nom: (x: T) => string): Promise<number> {
    if (this.total === undefined) await this.page(0)
    const but = LETTRES.indexOf(lettre)
    const rang = async (i: number) => {
      if (this.at(i) === undefined) await this.page(Math.floor(i / PAR_PAGE))
      const x = this.at(i)
      return x === undefined ? LETTRES.length : LETTRES.indexOf(lettreDe(nom(x)))
    }
    let [bas, haut] = [0, this.total ?? 0]
    while (bas < haut) {
      const m = (bas + haut) >> 1
      if ((await rang(m)) < but) bas = m + 1
      else haut = m
    }
    return Math.min(bas, Math.max(0, (this.total ?? 1) - 1))
  }
}

export const LETTRES = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
/** La lettre de classement : sans accent, et sans « The » ou « A » devant, comme dans Jellyfin. */
export function lettreDe(nom: string): string {
  const s = nom.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/^(THE|AN?)\s+(?=\S)/, '').replace(/^[^A-Z0-9]+(?=[A-Z0-9])/, '')
  const c = s[0] ?? '#'
  return c >= 'A' && c <= 'Z' ? c : c > 'Z' && /\p{L}/u.test(c) ? 'Z' : '#'
}

const lots = new Map<string, Lot<unknown>>()
export function lotDe<T>(base: string): Lot<T> {
  let l = lots.get(base)
  if (!l) lots.set(base, (l = new Lot(base)))
  // Les recherches dans une liste laissent des lots derrière elles : on garde les derniers.
  if (lots.size > 12) for (const k of lots.keys()) if (k !== base) { lots.delete(k); break }
  return l as Lot<T>
}
export const oublierLots = () => lots.clear()

export function useLot<T>(base: string): Lot<T> {
  const lot = useMemo(() => lotDe<T>(base), [base])
  useSyncExternalStore(lot.abonner, lot.lireVersion, lot.lireVersion)
  useEffect(() => lot.voir(0, PAR_PAGE - 1), [lot])
  return lot
}
