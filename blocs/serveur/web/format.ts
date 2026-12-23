/** Mise en forme du bloc Serveur : nombres à la québécoise, heures du Québec. */
import { quebecNow } from '@orbite/core'

const nf = (x: number, dec: number) => x.toLocaleString('fr-CA', { minimumFractionDigits: dec, maximumFractionDigits: dec })

/** « 10,30 » */
export const charge = (x: number) => nf(x, 2)

/** « 2 », « 1,8 » : une charge ronde pour « d'habitude autour de ». */
export const environ = (x: number) => x.toLocaleString('fr-CA', { maximumFractionDigits: x >= 10 ? 0 : 1 })

const KI = 1024
const UNITES = [
  { u: 'To', n: KI ** 4 },
  { u: 'Go', n: KI ** 3 },
  { u: 'Mo', n: KI ** 2 },
  { u: 'Ko', n: KI },
]
const unite = (n: number) => UNITES.find((x) => n >= x.n) ?? { u: 'o', n: 1 }
const court = (x: number) => (x > 0 && x < 10 ? nf(x, 1) : nf(Math.round(x), 0))

/** « 9,2 / 31 Go » : les deux dans l'unité du total. */
export function paire(utilise: number, total: number): string {
  const { u, n } = unite(total)
  return `${court(utilise / n)} / ${court(total / n)} ${u}`
}

/** « 1,2 Mo/s », « 0 o/s » */
export function debit(octetsParSeconde: number): string {
  const { u, n } = unite(octetsParSeconde)
  return `${court(octetsParSeconde / n)} ${u}/s`
}

export const pct = (u: number, t: number) => (t > 0 ? Math.round((u / t) * 100) : 0)

/** « 17 h 20 » à l'heure du Québec. */
export function heure(ms: number): string {
  const q = quebecNow(new Date(ms))
  return `${q.h} h ${String(q.m).padStart(2, '0')}`
}

/** Les 5 repères sous la marée : « hier 20 h · 2 h · 8 h · 14 h · maint. » (heures rondes du Québec). */
export function axe(debut: number, fin: number): string[] {
  const jourFin = quebecNow(new Date(fin)).dateLabel
  const out: string[] = []
  for (let i = 0; i < 4; i++) {
    const q = quebecNow(new Date(debut + ((fin - debut) * i) / 4 + 30 * 60_000))
    const h = q.h === 0 ? 'minuit' : q.h === 12 ? 'midi' : `${q.h} h`
    out.push(i === 0 && q.dateLabel !== jourFin ? `hier ${h}` : h)
  }
  out.push('maint.')
  return out
}

/** Position du début de l'épisode dans la série (historique + point « maintenant »). */
export function indiceDebut(depuis: number | null, debut: number, pas: number, n: number): number | undefined {
  if (depuis === null) return undefined
  return Math.max(0, Math.min(n, Math.round((depuis - debut) / pas)))
}
