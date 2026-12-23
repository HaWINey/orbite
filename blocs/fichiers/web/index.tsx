import { defineBloc, getLink, navigate, offrirOutils } from '@orbite/core'
import { nomDe, type Etat } from '../server/types.ts'
import { versFichier } from './api.ts'
import { ChoisirFichiers } from './Choisir.tsx'
import { Carte } from './Endroits.tsx'
import { Pleine } from './Pleine.tsx'
import { Ranger } from './Ranger.tsx'
import './fichiers.css'

offrirOutils({ JoindreFichiers: ChoisirFichiers, RangerDocument: Ranger })

export default defineBloc({
  name: 'fichiers',
  title: 'Fichiers',
  icon: 'folder',
  place: 'cote',
  order: 65,
  Card: Carte,
  Full: Pleine,
  sessionKind: 'fichiers',
  tab: { label: 'Fichiers', icon: 'folder', plus: true },
  sessionTitle: (id) => (id.startsWith('recherche/') ? 'Chercher partout' : id === 'corbeille' ? 'Corbeille' : nomDe(id) || 'Fichiers'),
  commands: [{ label: 'Fichiers', hint: 'nas, serveur, photos, documents', run: () => navigate(versFichier('nas')) }, { label: 'Chercher un fichier partout', hint: 'fichiers, recherche, document', run: () => navigate(versFichier('recherche/')) }],
  commandTopics: ['fichiers:etat'],
  dynamicCommands: () =>
    ((getLink().peek('fichiers:etat') as Etat | undefined)?.favoris ?? []).map((f) => ({ label: `Ouvrir ${nomDe(f)}`, hint: 'fichiers, favori', run: () => navigate(versFichier(f)) })),
})
