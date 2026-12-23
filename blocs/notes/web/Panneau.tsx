/**
 * Les notes à côté d'une conversation ou dans la page d'un projet (offert aux autres blocs par le pont : NotesProjet).
 * D'abord les notes du projet, puis les autres ; on écrit sur place, sans quitter la page.
 */
import { useState } from 'react'
import { Btn, EmptyState, Icon, donner, useAct, useTopic, type Outils } from '@orbite/core'
import type { FC } from 'react'
import { Editeur, message } from './Pleine.tsx'
import { quand } from './nouvelle.ts'
import { LIEN, type NoteResume } from './types.ts'

type Projets = { projets: Array<{ id: string; name: string }>; sessions: Record<string, { projet?: string }> }

function Rang({ n, ouvrir, ranger }: { n: NoteResume; ouvrir: () => void; ranger?: { nom: string; faire: () => void } }) {
  return (
    <div className="nb-rang">
      <button type="button" className="nb-item" onClick={ouvrir}>
        <span className="nb-t">
          {n.epingle && <Icon name="flag" label="épinglée" />}
          <b>{n.titre}</b>
          <small>{quand(n.modifie)}</small>
        </span>
        {n.extrait && <span className="nb-x">{n.extrait}</span>}
      </button>
      {ranger && (
        <Btn ghost onClick={ranger.faire} aria-label={`Mettre « ${n.titre} » dans ${ranger.nom}`}>
          Mettre dans {ranger.nom}
        </Btn>
      )}
    </div>
  )
}

export const Panneau: FC<{ session?: string; projet?: string }> = ({ session, projet }) => {
  const liste = useTopic<NoteResume[]>('notes:liste')
  const etat = useTopic<Projets>('projets:etat')
  const act = useAct()
  const [ouverte, setOuverte] = useState<string | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [donnee, setDonnee] = useState(false)
  const pid = projet ?? (session ? etat?.sessions[session]?.projet : undefined)
  const nom = etat?.projets.find((p) => p.id === pid)?.name

  const faire = async (f: () => Promise<unknown>) => {
    setErreur(null)
    setDonnee(false)
    try {
      await f()
    } catch (e) {
      setErreur(message(e))
    }
  }
  const lien = pid ? { projet: pid } : session && LIEN.test(session) ? { session } : {}
  const nouvelle = () => faire(async () => setOuverte((await act<{ id: string }>('notes', 'creer', { texte: '', ...lien })).id))

  const alerte = erreur && (
    <span role="alert" className="acterr nb-pad">
      {erreur}
    </span>
  )
  if (ouverte) {
    return (
      <div className="nb-panneau">
        {alerte}
        {donnee && (
          <p role="status" className="nb-donnee">
            <Icon name="check" />
            Jointe à ton message. Écris ta demande à Claude, puis envoie.
          </p>
        )}
        <Editeur
          key={ouverte}
          id={ouverte}
          panneau={{
            retour: () => (setDonnee(false), setOuverte(null)),
            donner: session
              ? () =>
                  faire(async () => {
                    const path = await act<string>('notes', 'chemin', { id: ouverte })
                    const n = liste?.find((x) => x.id === ouverte)
                    donner(session, [{ nom: n?.titre ?? 'Note', path }])
                    setDonnee(true)
                  })
              : undefined,
          }}
        />
      </div>
    )
  }
  const a = (n: NoteResume) => (pid ? n.projet === pid : false) || (!!session && n.session === session)
  const siennes = (liste ?? []).filter(a)
  const autres = (liste ?? []).filter((n) => !a(n))
  return (
    <div className="nb-panneau">
      <div className="nb-outils">
        <Btn icon="plus" onClick={() => void nouvelle()}>
          Nouvelle note
        </Btn>
      </div>
      {alerte}
      <div className="nb-liste">
        {liste === undefined ? (
          <EmptyState icon="clock">Les notes arrivent…</EmptyState>
        ) : (
          <>
            {siennes.map((n) => (
              <Rang key={n.id} n={n} ouvrir={() => setOuverte(n.id)} />
            ))}
            {!siennes.length && <EmptyState icon="note">{nom ? `Aucune note dans ${nom} pour l’instant.` : 'Aucune note ici pour l’instant.'}</EmptyState>}
            {autres.length > 0 && <h4 className="nb-titre">Mes autres notes</h4>}
            {autres.map((n) => (
              <Rang
                key={n.id}
                n={n}
                ouvrir={() => setOuverte(n.id)}
                ranger={pid && nom && !n.projet ? { nom, faire: () => void faire(() => act('notes', 'lier', { id: n.id, projet: pid })) } : undefined}
              />
            ))}
          </>
        )}
      </div>
    </div>
  )
}

export const outils: Partial<Outils> = { NotesProjet: Panneau }
