/** Ce que l'assistant peut faire avec les projets : ouvrir une nouvelle conversation Claude, avec la demande de l’utilisateur dedans. */
import { getLink, lireSujet, navigate, sessionHref, trouver, type Assistant } from '@orbite/core'
import type { Etat } from '../server/types.ts'

const projets = async () => (await lireSujet<Etat>('projets:etat'))?.projets ?? []

export const assistant: Assistant = {
  contexte: async () => (await projets()).map((p) => ({ projet: p.name, dossier: p.cwd })),
  ordres: [
    {
      nom: 'projets_nouvelle_conversation',
      quoi: 'Ouvrir une NOUVELLE conversation Claude Code dans un projet et lui donner une demande : « ouvre une nouvelle conversation », « demande à un nouveau Claude de… ». Ce qui touche Orbite lui-même (sa page d’accueil, ses blocs, ce tableau de bord) va dans le projet Orbite.',
      champs: { projet: 'le champ « projet » du contexte projets', message: 'la demande au complet, claire, sans rien inventer ; absent s’il veut juste une conversation vide' },
      confirmer: (c) => (c.message ? `Ouvrir une nouvelle conversation dans ${c.projet ?? '?'} et demander : « ${c.message} » ?` : `Ouvrir une nouvelle conversation dans ${c.projet ?? '?'} ?`),
      ouvre: true,
      faire: async ({ projet, message }) => {
        const p = trouver(await projets(), (x) => x.name, projet ?? '')
        if (!p) throw new Error(`Je ne trouve pas le projet « ${projet ?? ''} ».`)
        const r = (await getLink().act('projets', 'ouvrir', { id: p.id, ...(message && { texte: message }) })) as { session: string }
        navigate(sessionHref('claude', r.session))
        return `Nouvelle conversation ouverte dans ${p.name}.`
      },
    },
  ],
}
