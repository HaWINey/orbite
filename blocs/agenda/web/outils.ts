/** Ce que les vues partagent : l'état mis à plat, les heures en clair. */
import { useEffect, useState } from 'react'
import { J, jourDe, mur, plus, toutes, type Fois } from '../temps.ts'
import type { Etat, Evenement, Tache, Travail } from '../types.ts'

export type Item = {
  cle: string
  titre: string
  sous?: string
  debut: number
  fin: number
  journee: boolean
  sorte: 'perso' | 'travail' | 'crm' | 'chantier' | 'tache'
  /** Se déplace en le glissant. */
  bouge: boolean
  mien: boolean
  fois?: Fois
  travail?: Travail
  tache?: Tache
}

export function useMaintenant(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** Tout ce qui touche [de, a[, en ordre. `equipe` : aussi le travail des autres. */
export function items(e: Etat, de: number, a: number, equipe = false): Item[] {
  const l: Item[] = toutes(e.evenements, de, a).map((f) => ({
    cle: `${f.ev.id}@${f.jour}`, titre: f.ev.titre, sous: f.ev.lieu, debut: f.debut, fin: f.fin, journee: f.ev.journee, sorte: f.ev.genre, bouge: true, mien: true, fois: f,
  }))
  for (const t of e.travail)
    if (t.fin > de && t.debut < a && (equipe || t.mien))
      l.push({ cle: `${t.type}:${t.id}`, titre: t.titre, sous: [t.quoi, !t.mien && t.personne].filter(Boolean).join(' · '), debut: t.debut, fin: t.fin, journee: t.journee, sorte: 'crm', bouge: t.modifiable && !t.journee, mien: t.mien, travail: t })
  for (const c of e.chantiers)
    if (c.fin > de && c.debut < a && (equipe || c.mien)) l.push({ cle: `chantier:${c.id}`, titre: c.projet, sous: c.nom, debut: c.debut, fin: c.fin, journee: true, sorte: 'chantier', bouge: false, mien: c.mien })
  for (const t of e.taches) {
    const p = e.places[t.id]
    if (p && !t.fait && p.fin > de && p.debut < a) l.push({ cle: `tache:${t.id}`, titre: t.titre, sous: t.place ? undefined : 'placée par Orbite', debut: p.debut, fin: p.fin, journee: false, sorte: 'tache', bouge: true, mien: true, tache: t })
  }
  return l.sort((x, y) => Number(y.journee) - Number(x.journee) || x.debut - y.debut)
}

/** « 14 h 30 » */
export const heure = (ms: number) => {
  const m = mur(ms)
  return `${+m.slice(11, 13)} h${m.slice(14) === '00' ? '' : ` ${m.slice(14)}`}`
}
const F = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('fr-CA', { timeZone: 'UTC', ...o })
  return (jour: string) => f.format(new Date(`${jour}T12:00:00Z`))
}
export const jourLong = F({ weekday: 'long', day: 'numeric', month: 'long' })
export const jourCourt = F({ weekday: 'short', day: 'numeric' })
export const moisLong = F({ month: 'long', year: 'numeric' })
/** « aujourd'hui », « demain », « jeudi 24 décembre » */
export function nomJour(jour: string, now: number): string {
  const auj = jourDe(now)
  return jour === auj ? 'aujourd’hui' : jour === plus(auj, 1) ? 'demain' : jourLong(jour)
}
export const dansJour = (it: Item, jour0: number) => it.debut < jour0 + J && it.fin > jour0

/** Les blocs qui se touchent se partagent la largeur. */
export function colonnes(l: Item[]): Map<string, { c: number; n: number }> {
  const res = new Map<string, { c: number; n: number }>()
  let groupe: Item[] = [], fin = 0
  const clore = () => {
    const cols: number[] = []
    const ou = groupe.map((it) => {
      let c = cols.findIndex((f) => f <= it.debut)
      if (c < 0) c = cols.length
      cols[c] = it.fin
      return c
    })
    groupe.forEach((it, i) => res.set(it.cle, { c: ou[i], n: cols.length }))
    groupe = []
  }
  for (const it of [...l].sort((a, b) => a.debut - b.debut || b.fin - a.fin)) {
    if (groupe.length && it.debut >= fin) clore()
    fin = groupe.length ? Math.max(fin, it.fin) : it.fin
    groupe.push(it)
  }
  clore()
  return res
}

export const erreurDe = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  return m === 'déconnecté' ? 'Pas de lien avec le serveur. Réessaie dans un instant.' : m
}
export const nouvel = (p: Partial<Evenement>): Evenement => ({ id: '', titre: '', genre: 'perso', journee: false, debut: '', fin: '', rappels: [30], bloque: true, sauf: [], ...p })
