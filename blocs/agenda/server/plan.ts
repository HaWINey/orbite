/** Trouver un trou pour chaque tâche, voir ce qui se chevauche. Pur. */
import { J, MIN, instant, jourDe, plus } from '../temps.ts'
import type { Conflit, Tache } from '../types.ts'

export type Occupe = { cle: string; titre: string; debut: number; fin: number; perso: boolean }

const PAS = 15 * MIN
const SOUFFLE = 5 * MIN

/** Les tâches sans heure, une par une (échéance la plus proche d'abord), dans les trous entre `ouvre` et `ferme`. */
export function placer(taches: Tache[], occupes: Array<{ debut: number; fin: number }>, now: number, o = { ouvre: '08:00', ferme: '20:00', jours: 14 }) {
  const pris = occupes.map((x) => ({ debut: x.debut, fin: x.fin }))
  const places: Record<string, { debut: number; fin: number }> = {}
  const ouvertes = taches.filter((t) => !t.fait)
  for (const t of ouvertes.filter((x) => x.place)) {
    const debut = instant(t.place!)
    places[t.id] = { debut, fin: debut + t.duree * MIN }
    pris.push(places[t.id])
  }
  const libres = ouvertes.filter((t) => !t.place).sort((a, b) => (a.echeance ?? '9').localeCompare(b.echeance ?? '9') || a.cree - b.cree)
  const auj = jourDe(now)
  for (const t of libres) {
    const d = t.duree * MIN
    recherche: for (let j = 0; j < o.jours; j++) {
      const jour = plus(auj, j)
      const ferme = instant(`${jour}T${o.ferme}`)
      let x = Math.ceil(Math.max(instant(`${jour}T${o.ouvre}`), now) / PAS) * PAS
      while (x + d <= ferme) {
        const gene = pris.find((p) => p.debut < x + d + SOUFFLE && p.fin + SOUFFLE > x)
        if (!gene) {
          places[t.id] = { debut: x, fin: x + d }
          pris.push(places[t.id])
          break recherche
        }
        x = Math.max(x + PAS, Math.ceil((gene.fin + SOUFFLE) / PAS) * PAS)
      }
    }
  }
  return places
}

/** Deux choses en même temps, dont au moins une perso (le CRM surveille déjà le travail), dans les 7 jours. */
export function conflits(occupes: Occupe[], now: number): Conflit[] {
  const l = occupes.filter((x) => x.fin > now && x.debut < now + 7 * J).sort((a, b) => a.debut - b.debut)
  const res: Conflit[] = []
  for (let i = 0; i < l.length; i++)
    for (let k = i + 1; k < l.length && l[k].debut < l[i].fin; k++) {
      if (!l[i].perso && !l[k].perso) continue
      res.push({ cle: [l[i], l[k]].map((x) => `${x.cle}@${x.debut}`).sort().join('+'), a: l[i].titre, b: l[k].titre, debut: l[k].debut })
    }
  return res
}
