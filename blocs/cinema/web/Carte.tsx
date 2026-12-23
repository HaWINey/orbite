import { EmptyState, Pane, useTopic } from '@orbite/core'
import type { Accueil, Titre } from '../server/types.ts'
import { Affiche } from './Affiche.tsx'
import { versCinema } from './outils.ts'

/** La carte de la Maison : ce qui est commencé, puis des idées du moment. */
export function Carte() {
  const a = useTopic<Accueil>('cinema:accueil:tout')
  const ok = a?.etat === 'ok' ? a : null
  const idees: Titre[] = ok ? [...ok.reprendre.slice(0, 1), ...ok.rayons.filter((r) => r.ou === 'chez-toi').map((r) => r.titres[0]).filter(Boolean)].slice(0, 3) : []
  return (
    <Pane title="Cinéma" action={{ label: 'Ouvrir', href: versCinema() }}>
      {idees.length ? (
        <div className="cine-trio">{idees.map((t) => <Affiche key={t.cle} t={t} />)}</div>
      ) : (
        <EmptyState icon="film">{!a ? 'Je regarde dans Plex…' : a.etat === 'erreur' ? a.message : a.etat === 'sans-cle' ? 'Il manque les clés de Plex et de Seerr.' : 'Rien à proposer pour l’instant.'}</EmptyState>
      )}
    </Pane>
  )
}
