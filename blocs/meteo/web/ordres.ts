/** Ce que l'assistant sait de la météo. */
import { formatHour, lireSujet, type Assistant } from '@orbite/core'
import type { Etat } from '../types.ts'
import { annonces, nomJour } from './phrases.ts'

export const assistant: Assistant = {
  contexte: async () => {
    const e = await lireSujet<Etat>('meteo:etat')
    if (!e?.actuel) return undefined
    const now = Date.now()
    return {
      lieu: e.lieu, maintenant: e.actuel,
      annonces: annonces(e, now).map((a) => [a.texte, a.detail].filter(Boolean).join(' : ')),
      heures: e.heures.filter((h) => h.at > now - 36e5).slice(0, 24).map((h) => `${formatHour(h.at)} ${h.temp}° ${h.ciel} ${h.prob} %`),
      jours: e.jours.map((j) => ({ jour: nomJour(j.at, now), ciel: j.ciel, min: j.min, max: j.max, pluie_mm: j.mm, neige_cm: j.cm })),
    }
  },
}
