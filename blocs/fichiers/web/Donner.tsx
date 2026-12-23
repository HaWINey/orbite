/** « Donner à Claude » : le chemin du fichier arrive dans le message d'une conversation, prêt à compléter. Rien n'est copié ni envoyé. */
import { useState } from 'react'
import { Btn, Row, navigate, donner, sessionHref, stateText, useAct, useTopic, type FichierServeur, type SessionSummary } from '@orbite/core'
import { parentDe } from '../server/types.ts'
import { Fenetre } from './Fenetre.tsx'

export function Donner({ chemins, dossier, onFermer }: { chemins: string[]; dossier: string; onFermer: () => void }) {
  const act = useAct()
  const sessions = useTopic<SessionSummary[]>('claude:sessions')
  const projets = useTopic<{ sessions: Record<string, { title?: string } | undefined> }>('projets:etat')
  const [err, setErr] = useState('')
  const [occupe, setOccupe] = useState(false)
  const vers = async (session: () => Promise<string>) => {
    setOccupe(true)
    setErr('')
    try {
      const l = await act<FichierServeur[]>('fichiers', 'reel', { chemins })
      const s = await session()
      donner(s, l)
      onFermer()
      navigate(sessionHref('claude', s))
    } catch (e) {
      setErr((e as Error).message)
      setOccupe(false)
    }
  }
  const nouvelle = async () => {
    const [d] = await act<FichierServeur[]>('fichiers', 'reel', { chemins: [dossier || parentDe(chemins[0])] })
    return (await act<{ name: string }>('terminal', 'create', { cwd: d.path, claude: true })).name
  }
  return (
    <Fenetre titre="Donner à Claude" className="fi-petite" onFermer={onFermer}>
      <p className="fi-mot">
        {chemins.length > 1 ? `${chemins.length} éléments seront joints` : 'Il sera joint'} à ton prochain message. Choisis la conversation.
      </p>
      <div className="rows fi-choix">
        {(sessions ?? []).map((s) => (
          <Row key={s.id} icon="spark" title={projets?.sessions[s.id]?.title ?? s.title ?? s.id} sub={stateText(s.state, s.cwd, s.agents)} onClick={() => !occupe && void vers(async () => s.id)} />
        ))}
        {sessions && !sessions.length && <p className="fi-mot">Aucune conversation ouverte en ce moment.</p>}
      </div>
      <footer className="fi-pied">
        {err && (
          <span role="alert" className="acterr">
            {err}
          </span>
        )}
        <Btn icon="plus" disabled={occupe} onClick={() => void vers(nouvelle)}>
          {occupe ? 'Ouverture…' : 'Nouvelle conversation dans ce dossier'}
        </Btn>
      </footer>
    </Fenetre>
  )
}
