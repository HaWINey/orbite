/** Petites mises en forme du bloc Docker (français du Québec, heure du Québec). */
import { formatHour } from '@orbite/core'
import { enPanne, type GroupePlante } from '../commun.ts'
import type { Conteneur, Projet } from '../types.ts'

export { enPanne, plantes, type GroupePlante } from '../commun.ts'

type Tone = 'ok' | 'bad' | 'warn' | 'flag' | 'idle'

const nb = (n: number, max: number) => n.toLocaleString('fr-CA', { maximumFractionDigits: max })

/** « 0,4 % », « 12 % ». */
export function fmtCpu(pct: number): string {
  return `${nb(pct, pct < 10 ? 1 : 0)} %`
}

/** « 205 Mo », « 1,9 Go » (en puissances de 1024, comme docker stats). */
export function fmtMem(octets: number): string {
  const mo = octets / 1024 / 1024
  if (mo < 1) return `${nb(octets / 1024, 0)} ko`
  if (mo < 1000) return `${nb(mo, 0)} Mo`
  return `${nb(mo / 1024, 1)} Go`
}

/** « depuis 3 min », « depuis 5 h », « depuis 4 jours », « depuis 2 semaines », « depuis 3 mois ». */
export function depuis(ms: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - ms) / 60_000))
  if (min < 1) return 'à l’instant'
  if (min < 60) return `depuis ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `depuis ${h} h`
  const j = Math.floor(h / 24)
  if (j < 14) return `depuis ${j} jour${j > 1 ? 's' : ''}`
  if (j < 60) return `depuis ${Math.floor(j / 7)} semaines`
  return `depuis ${Math.floor(j / 30)} mois`
}

export function etatTexte(c: Conteneur): string {
  switch (c.etat) {
    case 'marche':
      return c.sante === 'malade' ? 'en marche, mais malade' : c.sante === 'demarre' ? 'démarre…' : 'en marche'
    case 'plante':
      return c.code !== undefined ? `planté · code ${c.code}` : 'planté'
    case 'boucle':
      return 'redémarre en boucle'
    case 'fini':
      return 'fini normalement'
    case 'arrete':
      return 'arrêté'
    case 'pause':
      return 'en pause'
    case 'cree':
      return 'créé, jamais lancé'
  }
}

export function toneConteneur(c: Conteneur): Tone {
  if (c.etat === 'plante' || c.etat === 'boucle') return 'bad'
  if (c.etat === 'pause' || (c.etat === 'marche' && c.sante === 'malade')) return 'warn'
  if (c.etat === 'marche') return 'ok'
  return 'idle'
}

export const enMarche = (c: Conteneur) => c.etat === 'marche' || c.etat === 'pause' || c.etat === 'boucle'

export function toneProjet(p: Projet): Tone {
  const t = p.conteneurs.map(toneConteneur)
  if (t.includes('bad')) return 'bad'
  if (t.includes('warn')) return 'warn'
  if (t.includes('ok')) return 'ok'
  return 'idle'
}

export const nomProjet = (p: Projet) => p.nom || 'sans projet'
export const cleProjet = (p: Projet) => p.nom || '·'

export function resumePlante(g: GroupePlante, now = Date.now()): string {
  const n = g.conteneurs.length
  const codes = [...new Set(g.conteneurs.map((c) => c.code).filter((c) => c !== undefined))]
  const fin = Math.min(...g.conteneurs.map((c) => c.depuis ?? Infinity))
  return [
    n > 1 ? `${n} conteneurs plantés` : '',
    g.conteneurs.every((c) => c.etat === 'boucle') ? 'redémarre en boucle' : codes.length ? `code ${codes.join(', ')}` : '',
    Number.isFinite(fin) ? depuis(fin, now) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** « 14:03:27 », à l'heure du Québec (formatHour du cœur, avec les secondes). */
export function heureQc(ms: number): string {
  return formatHour(ms, { seconds: true })
}
