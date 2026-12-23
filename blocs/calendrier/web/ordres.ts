/** Ce que l'assistant sait des tâches planifiées : il explique, il ne lance et ne change rien. */
import { lireSujet, type Assistant } from '@orbite/core'
import { quand } from './temps.ts'
import type { Etat } from './types.ts'

export const assistant: Assistant = {
  contexte: async () => {
    const e = await lireSujet<Etat>('calendrier:etat')
    const now = Date.now()
    return e?.taches
      .filter((t) => t.source !== 'systeme')
      .map((t) => ({ tache: t.nom, fait: t.quoi, quand: t.frequence, prochaine: t.prochaine ? quand(t.prochaine, now) : undefined, ...(t.derniere.etat === 'erreur' && { erreur: true }) }))
  },
}
