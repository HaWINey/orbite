/** Ce que l'assistant peut faire avec le cinéma : trouver, puis montrer. Télécharger ou lancer la télé se fait dans la fiche. */
import { getLink, navigate, trouver, type Assistant } from '@orbite/core'
import type { Titre } from '../server/types.ts'
import { versCinema, versTitre } from './outils.ts'

export const assistant: Assistant = {
  ordres: [
    {
      nom: 'cinema_ouvrir',
      quoi: 'Montrer la fiche d’un film ou d’une série (pour le voir, le télécharger ou l’ouvrir sur la télé), ou une suggestion au hasard.',
      champs: { titre: 'le titre, ou « surprise » s’il veut une suggestion' },
      ouvre: true,
      faire: async ({ titre }) => {
        if (!titre) return navigate(versCinema()), 'J’ouvre Cinéma.'
        let t: Titre | undefined
        if (titre === 'surprise') t = await getLink().act<Titre>('cinema', 'surprise', {})
        else {
          const l = await getLink().act<Titre[]>('cinema', 'chercher', { q: titre })
          t = trouver(l, (x) => x.titre, titre) ?? l[0]
        }
        if (!t) throw new Error(`Je ne trouve pas « ${titre} ».`)
        navigate(versTitre(t))
        return `Voici « ${t.titre} »${t.annee ? ` (${t.annee})` : ''}.`
      },
    },
  ],
}
