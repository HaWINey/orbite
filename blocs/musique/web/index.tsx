import { defineBloc, navigate } from '@orbite/core'
import { vers } from './api.ts'
import { MiniLecteur, bascule, melanger, suivant } from './lecteur/index.ts'
import { assistant } from './ordres.ts'
import { Carte } from './pages/Carte.tsx'
import { Pleine, TITRES } from './pages/Pleine.tsx'
import { ouvrirRecherche } from './pages/Recherche.tsx'

export default defineBloc({
  name: 'musique',
  title: 'Musique',
  icon: 'music',
  place: 'cote',
  order: 40,
  Card: Carte,
  Full: Pleine,
  Pied: MiniLecteur,
  assistant,
  sessionKind: 'musique',
  tab: { label: 'Musique', icon: 'music' },
  sessionTitle: (id) => TITRES[id] ?? 'Musique',
  commands: [
    { label: 'Musique', hint: 'albums, artistes, playlists', run: () => navigate(vers('accueil')) },
    { label: 'Chercher de la musique', hint: 'chanson, album, artiste, télécharger', run: () => ouvrirRecherche() },
    { label: 'Mélanger toute la musique', hint: 'shuffle, au hasard', run: async () => void (await melanger({ type: 'tout' })) },
    { label: 'Fais-moi une playlist', hint: 'musique, sur demande, IA', run: () => navigate(vers('demande')) },
    { label: 'Mix du matin', hint: 'musique, 30 titres du jour', run: () => navigate(vers('mix')) },
    { label: 'Musique : lecture ou pause', hint: 'play, pause', run: () => void bascule() },
    { label: 'Musique : chanson suivante', hint: 'next, passer', run: () => void suivant() },
  ],
})
