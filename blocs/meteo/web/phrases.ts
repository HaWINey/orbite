import { formatSpan, quebecNow } from '@orbite/core'
import type { Ciel, Episode, Etat, Jour, Precip } from '../types.ts'

export const CIEL: Record<Ciel, string> = {
  soleil: 'Dégagé', variable: 'Partiellement nuageux', nuages: 'Nuageux', brume: 'Brouillard', orage: 'Orage',
  pluie: 'Pluie', neige: 'Neige', verglas: 'Pluie verglaçante', melange: 'Pluie et neige',
}
const EN_COURS: Record<Precip, string> = {
  pluie: 'Il pleut', neige: 'Il neige', verglas: 'Pluie verglaçante', melange: 'Pluie et neige mêlées',
}

const jourFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Toronto', weekday: 'long' })
const cleFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' })
const cle = (ms: number) => cleFmt.format(ms)
const demainDe = (now: number) => {
  // midi UTC du jour québécois + 1 : à l'abri des changements d'heure
  return new Date(Date.parse(`${cle(now)}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
}

/** « aujourd'hui », « demain », « jeudi ». */
export function nomJour(ms: number, now: number): string {
  const k = cle(ms)
  return k === cle(now) ? 'aujourd’hui' : k === demainDe(now) ? 'demain' : jourFmt.format(ms)
}

/** « 19 h », « 7 h 28 », « minuit », « midi ». */
export function heure(ms: number): string {
  const { h, m } = quebecNow(new Date(ms))
  if (m === 0 && (h === 0 || h === 12)) return h ? 'midi' : 'minuit'
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`
}

/** « de 19 h à 21 h », « demain de 9 h à midi », « de 22 h à demain 3 h ». */
export function plage(e: Pick<Episode, 'de' | 'a'>, now: number): string {
  const j1 = nomJour(e.de, now)
  // minuit appartient à la soirée qui finit
  const j2 = nomJour(e.a - 1, now)
  return `${j1 === 'aujourd’hui' ? '' : `${j1} `}de ${heure(e.de)} à ${j2 === j1 ? '' : `${j2} `}${heure(e.a)}`
}

const nb = (x: number) => x.toLocaleString('fr-CA', { maximumFractionDigits: x < 10 ? 1 : 0 })
export function quantite(e: Pick<Episode, 'mm' | 'cm'>): string {
  return [e.cm >= 0.1 ? `${nb(e.cm)} cm` : '', e.mm >= 0.1 ? `${nb(e.mm)} mm` : ''].filter(Boolean).join(' + ')
}

export type Annonce = { cle: string; type: Precip | null; texte: string; detail: string }

/** Ce qui s'en vient, en mots : au plus `max` annonces dans les 48 prochaines heures. */
export function annonces(e: Etat, now: number, max = 3): Annonce[] {
  const l = e.episodes.filter((x) => x.a > now && x.de < now + 48 * 3_600_000).slice(0, max)
  if (!l.length) return [{ cle: 'rien', type: null, texte: 'Ni pluie ni neige annoncée d’ici 48 h', detail: '' }]
  return l.map((x) => {
    const jour = nomJour(x.a - 1, now)
    const peutEtre = x.prob < 50
    const texte = x.de <= now
      ? `${peutEtre ? `${CIEL[x.type]} possible` : EN_COURS[x.type]} jusqu’à ${jour === 'aujourd’hui' ? '' : `${jour} `}${heure(x.a)}`
      : `${CIEL[x.type]}${peutEtre ? ' possible' : ''} ${plage(x, now)}`
    return { cle: String(x.de), type: x.type, texte, detail: quantite(x) }
  })
}

/** Le lever et le coucher du jour, et ce qui vient ensuite. */
export function soleil(jours: Jour[], now: number): { jour: Jour; suite: string } | null {
  const i = jours.findIndex((j) => cle(j.at) === cle(now))
  if (i < 0) return null
  const j = jours[i], d = jours[i + 1]
  const suite = now < j.lever
    ? `se lève dans ${formatSpan(j.lever - now)}`
    : now < j.coucher
      ? `se couche dans ${formatSpan(j.coucher - now)}`
      : d ? `se lève demain à ${heure(d.lever)}` : 'couché'
  return { jour: j, suite }
}
