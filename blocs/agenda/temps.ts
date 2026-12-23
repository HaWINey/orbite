/** Le temps de l'agenda : heures murales du Québec ↔ instants, récurrences. Pur, partagé serveur et écran. */
import type { Evenement, Mur } from './types.ts'

export const FUSEAU = 'America/Toronto'
export const MIN = 60_000
export const H = 60 * MIN
export const J = 24 * H

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** Instant → « 2026-12-22T14:05 » */
export function mur(ms: number): Mur {
  const p: Record<string, string> = {}
  for (const x of fmt.formatToParts(ms)) p[x.type] = x.value
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}
export const jourDe = (ms: number) => mur(ms).slice(0, 10)

const brut = (m: Mur) => Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, +m.slice(8, 10), +(m.slice(11, 13) || 0), +(m.slice(14, 16) || 0))

/** « 2026-12-22T14:05 » (ou un jour seul : minuit) → instant. Une heure sautée au printemps avance d'une heure. */
export function instant(m: Mur): number {
  const b = brut(m)
  let t = b
  for (let i = 0; i < 3; i++) {
    const d = brut(mur(t)) - b
    if (d === 0) return t
    t -= d
  }
  return t
}

const MUR = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/
const JOUR = /^\d{4}-\d{2}-\d{2}$/
/** Une vraie date (pas le 31 février). */
export const estJour = (s: unknown): s is string => typeof s === 'string' && JOUR.test(s) && plus(s, 0) === s
export const estMur = (s: unknown): s is string => typeof s === 'string' && MUR.test(s) && estJour(s.slice(0, 10))

/** Un jour plus n jours. */
export const plus = (jour: string, n: number) => {
  const d = new Date(brut(jour) + n * J)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}
/** Nombre de jours de a à b. */
export const ecart = (a: string, b: string) => Math.round((brut(b.slice(0, 10)) - brut(a.slice(0, 10))) / J)
/** 0 = dimanche */
export const semaine = (jour: string) => new Date(brut(jour)).getUTCDay()
/** Le lundi de la semaine. */
export const lundi = (jour: string) => plus(jour, -((semaine(jour) + 6) % 7))
/** Une heure murale plus n minutes (sur l'horloge). */
export const plusMin = (m: Mur, n: number) => new Date(brut(m) + n * MIN).toISOString().slice(0, 16)
export const dureeMin = (e: Pick<Evenement, 'debut' | 'fin'>) => Math.round((brut(e.fin) - brut(e.debut)) / MIN)

export type Fois = { ev: Evenement; /** jour de cette fois-ci */ jour: string; debut: number; fin: number }

function tombe(e: Evenement, jour: string): boolean {
  const d0 = e.debut.slice(0, 10)
  if (jour < d0) return false
  const r = e.rec
  if (!r) return jour === d0
  if (r.fin && jour > r.fin) return false
  if (r.freq === 'jour') return true
  if (r.freq === 'semaine') return (r.jours?.length ? r.jours : [semaine(d0)]).includes(semaine(jour))
  if (r.freq === 'mois') return jour.slice(8) === d0.slice(8)
  return jour.slice(5) === d0.slice(5)
}

/** Toutes les fois où un événement touche [de, a[. */
export function fois(e: Evenement, de: number, a: number): Fois[] {
  const d0 = e.debut.slice(0, 10)
  const longueur = Math.max(0, ecart(e.debut, e.fin))
  const res: Fois[] = []
  const essai = (jour: string) => {
    if (e.sauf.includes(jour) || !tombe(e, jour)) return
    const debut = instant(e.journee ? jour : jour + e.debut.slice(10))
    const fin = e.journee ? instant(plus(jour, longueur + 1)) : instant(plusMin(jour + e.debut.slice(10), dureeMin(e)))
    if (fin > de && debut < a) res.push({ ev: e, jour, debut, fin })
  }
  if (!e.rec) {
    essai(d0)
    return res
  }
  let j = plus(jourDe(de), -longueur - 1)
  if (j < d0) j = d0
  for (const fin = jourDe(a); j <= fin; j = plus(j, 1)) essai(j)
  return res
}

export const toutes = (evs: Evenement[], de: number, a: number) => evs.flatMap((e) => fois(e, de, a)).sort((x, y) => x.debut - y.debut)
