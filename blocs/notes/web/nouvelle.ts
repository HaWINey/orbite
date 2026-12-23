import { formatHour, getLink, navigate, sessionHref } from '@orbite/core'
import { LIEN } from './types.ts'

/** Les sessions d'où une nouvelle note se lie toute seule : terminal et Claude → session ; Docker → conteneur. */
export function lienDepuis(hash: string): { session?: string; conteneur?: string } {
  const m = /^#\/s\/([a-z][a-z0-9-]*)\/(.+)$/.exec(hash)
  if (!m) return {}
  let id: string
  try {
    id = decodeURIComponent(m[2])
  } catch {
    return {}
  }
  if (!LIEN.test(id)) return {}
  if (m[1] === 'term' || m[1] === 'claude') return { session: id }
  if (m[1] === 'docker') return { conteneur: id }
  return {}
}

/** Crée une note vide (liée à la session ouverte, s'il y en a une) et l'ouvre. */
export async function nouvelleNote(): Promise<string> {
  const lien = lienDepuis(typeof location === 'undefined' ? '' : location.hash)
  const r = await getLink().act<{ id: string }>('notes', 'creer', { texte: '', ...lien })
  navigate(sessionHref('notes', r.id))
  return r.id
}

const JOUR = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Toronto', day: 'numeric', month: 'short' })
const DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' })

/** « 14:02 » aujourd'hui, sinon « 18 déc. » (heure du Québec). */
export function quand(ms: number, maintenant = Date.now()): string {
  if (DATE.format(ms) === DATE.format(maintenant)) return formatHour(ms)
  return JOUR.format(ms)
}
