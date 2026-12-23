import { defineBloc, navigate, offrirOutils } from '@orbite/core'
import { Carte } from './Carte.tsx'
import { nouvelleNote } from './nouvelle.ts'
import { assistant } from './ordres.ts'
import { outils } from './Panneau.tsx'
import { Pleine } from './Pleine.tsx'
import './notes.css'

offrirOutils(outils)

export default defineBloc({
  name: 'notes',
  title: 'Notes',
  icon: 'note',
  place: 'cote',
  order: 70,
  colonne: 1,
  hauteur: 1,
  Card: Carte,
  Full: Pleine,
  sessionKind: 'notes',
  assistant,
  tab: { label: 'Notes', icon: 'note', plus: true },
  commands: [
    {
      label: 'Nouvelle note',
      hint: 'notes',
      run: async () => {
        await nouvelleNote()
      },
    },
    { label: 'Toutes les notes', hint: 'notes, chercher', run: () => navigate('#/t/notes') },
  ],
})
