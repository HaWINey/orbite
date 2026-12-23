import { useState } from 'react'
import { EmptyState, Icon, Pane, sessionHref, useTopic } from '@orbite/core'
import { nouvelleNote } from './nouvelle.ts'
import type { NoteResume } from './types.ts'

/** Sur la Maison : les notes épinglées (fidèle à maquettes/lagon.html, fenêtre « Notes » en bas). */
export function Carte() {
  const liste = useTopic<NoteResume[]>('notes:liste')
  const [erreur, setErreur] = useState<string | null>(null)
  const epinglees = (liste ?? []).filter((n) => n.epingle)
  const creer = () => {
    setErreur(null)
    nouvelleNote().catch((e) => setErreur(e instanceof Error ? e.message : String(e)))
  }
  return (
    <Pane title="Notes" action={{ label: '+ nouvelle', onClick: creer }}>
      {liste === undefined ? (
        <EmptyState icon="clock">Les notes arrivent…</EmptyState>
      ) : epinglees.length ? (
        <div className="nb-pins">
          {epinglees.slice(0, 5).map((n) => (
            <a key={n.id} className="nb-pin" href={sessionHref('notes', n.id)}>
              <b>{n.titre}</b>
              {n.extrait && <span>{n.extrait}</span>}
            </a>
          ))}
        </div>
      ) : (
        <EmptyState icon="note">
          {liste.length ? 'Aucune note épinglée. Épingle celles que tu veux garder sous les yeux.' : 'Aucune note pour l’instant.'}
        </EmptyState>
      )}
      {erreur && (
        <span role="alert" className="acterr">
          {erreur === 'déconnecté' ? 'Pas de lien avec le serveur. Réessaie dans un instant.' : erreur}
        </span>
      )}
      {liste !== undefined && liste.length > epinglees.slice(0, 5).length && (
        <a className="nb-toutes" href="#/t/notes">
          <Icon name="note" />
          Toutes les notes ({liste.length})
        </a>
      )}
    </Pane>
  )
}
