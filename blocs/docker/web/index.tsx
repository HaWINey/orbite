import { defineBloc, getLink, navigate, sessionHref } from '@orbite/core'
import { Card, Full } from './Vues.tsx'

/**
 * Bloc Docker (écran) : la carte « Docker » dans la colonne Serveur, la vue pleine page #/s/docker/<projet>
 * (ou « tous »), et l'onglet Docker sur le téléphone.
 */
export default defineBloc({
  name: 'docker',
  title: 'Docker',
  icon: 'box',
  place: 'serveur',
  order: 20,
  maison: false, // pas de carte sur la Maison : « À toi », la fenêtre Serveur et la palette suffisent
  Card,
  Full,
  sessionKind: 'docker',
  sessionTitle: (id) => (id === 'tous' || !id ? 'Tous les conteneurs' : id),
  tab: { label: 'Docker', icon: 'box', plus: true },
  commands: [
    { label: 'Docker : tous les conteneurs', hint: 'projets, logs, actions', run: () => navigate(sessionHref('docker', 'tous')) },
    {
      label: 'Docker : relire les conteneurs',
      hint: 'bloc docker',
      run: async () => {
        const n = (await getLink().act('docker', 'rafraichir')) as { marche: number; plante: number } | null
        return n ? `${n.marche} en marche, ${n.plante} planté${n.plante > 1 ? 's' : ''}.` : 'Docker ne répond pas.'
      },
    },
  ],
})
