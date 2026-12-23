/** Parler à Orbite : le bouton en haut de toutes les pages, et la dictée offerte aux autres blocs. */
import { defineBloc, offrirOutils } from '@orbite/core'
import { ouvrir } from './etat.ts'
import { Micro } from './Micro.tsx'
import { Accueil, Haut } from './Panneau.tsx'

offrirOutils({ Micro })

export default defineBloc({
  name: 'assistant',
  title: 'Assistant',
  icon: 'mic',
  Haut,
  Barre: Accueil,
  commands: [{ label: 'Demander à Orbite', hint: 'assistant, voix, joue, note, agenda', run: () => ouvrir() }],
})
