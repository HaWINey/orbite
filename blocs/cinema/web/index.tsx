import { defineBloc, navigate } from '@orbite/core'
import { Carte } from './Carte.tsx'
import { Pleine } from './Pleine.tsx'
import { assistant } from './ordres.ts'
import { endroit, versCinema } from './outils.ts'
import './cinema.css'

export default defineBloc({
  name: 'cinema',
  title: 'Cinéma',
  icon: 'film',
  place: 'cote',
  colonne: 1,
  order: 60,
  Card: Carte,
  Full: Pleine,
  sessionKind: 'cinema',
  assistant,
  tab: { label: 'Cinéma', icon: 'film' },
  sessionTitle: (id) => ({ accueil: 'Suggestions', cat: 'Catégorie', titre: 'Fiche', personne: 'Artiste' })[endroit(id).vue],
  commands: [{ label: 'Cinéma', hint: 'films, séries, télé, bandes-annonces', run: () => navigate(versCinema()) }],
})
