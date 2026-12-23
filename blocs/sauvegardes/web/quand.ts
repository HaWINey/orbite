/** Les heures du bloc, toujours à l'heure du Québec. */
import { formatHour, formatSpan } from '@orbite/core'

const TZ = 'America/Toronto'
const jourFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const dateFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' })

const jour = (ms: number) => jourFmt.format(new Date(ms))

/** « auj. 02:30 », « hier 02:30 », « ven. 18 déc. 02:30 ». */
export function quandCourt(ms: number, now = Date.now()): string {
  const j = jour(ms)
  if (j === jour(now)) return `auj. ${formatHour(ms)}`
  if (j === jour(now - 86_400_000)) return `hier ${formatHour(ms)}`
  return `${dateFmt.format(new Date(ms))} ${formatHour(ms)}`
}

/** « il y a 7 h 41 ». */
export const ilYa = (ms: number, now = Date.now()) => `il y a ${formatSpan(now - ms)}`

/** « 18 déc. » pour la bande des 14 jours (jour au format AAAA-MM-JJ). */
export function jourCourt(j: string): string {
  return dateFmt.format(new Date(`${j}T12:00:00Z`))
}
