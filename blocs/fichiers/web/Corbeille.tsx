/** #/s/fichiers/corbeille : ce qui a été jeté. Rien ne s'efface tout seul. */
import { useCallback, useEffect, useState } from 'react'
import { Btn, ConfirmButton, EmptyState, Icon, Pane, useAct, useSessionTitle, useTopic } from '@orbite/core'
import { nomDe, type Bilan, type Etat, type Jete } from '../server/types.ts'
import { combien, ICONE, lire, poids, quand, versFichier } from './api.ts'
import { sous } from './Endroits.tsx'

export function Corbeille() {
  const act = useAct()
  const etat = useTopic<Etat>('fichiers:etat')
  const [l, setL] = useState<Jete[] | null>(null)
  const [choisis, setChoisis] = useState(new Set<string>())
  const [err, setErr] = useState('')
  const [remis, setRemis] = useState<string[]>([])
  useSessionTitle('Corbeille')
  const relire = useCallback(() => lire<{ jetes: Jete[] }>('corbeille', {}).then((r) => (setL(r.jetes), setErr('')), (e: Error) => setErr(e.message)), [])
  const n = etat?.corbeille
  useEffect(() => void relire(), [relire, n])
  const ids = (l ?? []).filter((x) => choisis.has(x.id)).map(({ id, zone }) => ({ id, zone }))
  const faire = async (action: string, d: unknown) => {
    try {
      const b = await act<Bilan>('fichiers', action, d)
      setRemis(b.faits.map((f) => f.vers))
      setChoisis(new Set())
      await relire()
      setErr(b.erreurs.join(' '))
    } catch (e) {
      setErr((e as Error).message)
    }
  }
  return (
    <Pane title="Corbeille" aside={l?.length ? combien(l.length) : undefined} className="fi-main" flush>
      <div className="fi-barre fi-bas">
        <a className="fi-retour" href="#/t/fichiers" aria-label="Endroits">
          <Icon name="back" />
        </a>
        <p className="fi-mot">Rien ne s’efface tout seul : tu décides.</p>
      </div>
      {remis.length > 0 && (
        <p role="status" className="fi-mot fi-fini">
          Remis à sa place :{' '}
          <a href={versFichier(remis[0])}>{nomDe(remis[0])}</a>
          {remis.length > 1 && ` et ${combien(remis.length - 1, 'autre')}`}
        </p>
      )}
      {err && (
        <p role="alert" className="acterr fi-mot">
          {err}
        </p>
      )}
      <div className="fi-resultats">
        {!l?.length ? (
          <EmptyState icon="trash">{l ? 'La corbeille est vide.' : 'Lecture de la corbeille…'}</EmptyState>
        ) : (
          l.map((x) => (
            <label key={x.id} className="fi-trouve">
              <input
                type="checkbox"
                className="sr"
                checked={choisis.has(x.id)}
                onChange={() => {
                  const s = new Set(choisis)
                  if (!s.delete(x.id)) s.add(x.id)
                  setChoisis(s)
                }}
              />
              <span className="fi-mini">
                <Icon name={choisis.has(x.id) ? 'check' : ICONE[x.genre]} />
              </span>
              <span>
                <b>{x.nom}</b>
                <small>Était dans {etat ? sous(x.de, etat, 9) : x.de}</small>
              </span>
              <small className="fi-poids">
                {quand(x.at)}
                <br />
                {x.genre === 'dossier' ? 'Dossier' : poids(x.taille)}
              </small>
            </label>
          ))
        )}
      </div>
      {!!l?.length && (
        <footer className="fi-pied">
          <span className="fi-infos">{ids.length ? `${ids.length} choisi${ids.length > 1 ? 's' : ''}` : 'Choisis ce que tu veux remettre.'}</span>
          <ConfirmButton key={ids.length ? 'choix' : 'tout'} ghost icon="trash" confirm={ids.length ? `Effacer ${combien(ids.length)} pour toujours ?` : 'Effacer toute la corbeille pour toujours ?'} yes="Effacer" onConfirm={() => faire('effacer', ids.length ? { ids } : { tout: true })}>
            {ids.length ? 'Effacer pour toujours' : 'Vider la corbeille'}
          </ConfirmButton>
          <Btn icon="undo" disabled={!ids.length} onClick={() => void faire('restaurer', { ids })}>
            Remettre à sa place
          </Btn>
        </footer>
      )}
    </Pane>
  )
}
