/** Le sélecteur du serveur et du NAS, utilisé par la conversation Claude : des fichiers à joindre, ou un dossier où ranger. */
import { useMemo, useState } from 'react'
import { Btn, EmptyState, Icon, useAct, useTopic, type FichierServeur } from '@orbite/core'
import { joindre, nomDe, parentDe, RECU, type Etat } from '../server/types.ts'
import { trier, useGarde, useListe } from './api.ts'
import { Fenetre } from './Fenetre.tsx'
import { Fil } from './Fil.tsx'
import { Rayons } from './Rayons.tsx'

export function Parcours({ chemin, setChemin, dossiersSeulement, choisis, setChoisis }: { chemin: string; setChemin: (c: string) => void; dossiersSeulement?: boolean; choisis: Set<string>; setChoisis?: (s: Set<string>) => void }) {
  const etat = useTopic<Etat>('fichiers:etat')
  const { liste, erreur, charge } = useListe(chemin)
  const [q, setQ] = useState('')
  const l = useMemo(() => trier((liste?.entrees ?? []).filter((e) => (!dossiersSeulement || e.genre === 'dossier') && e.nom.toLowerCase().includes(q.trim().toLowerCase())), 'nom'), [liste, dossiersSeulement, q])
  const aller = (c: string) => {
    setQ('')
    setChemin(c)
  }
  return (
    <>
      <div className="fi-raccourcis">
        {etat?.racines.map((r) => (
          <button key={r.id} type="button" className="chip" aria-pressed={chemin.split('/')[0] === r.id} onClick={() => aller(r.id)}>
            {r.label}
          </button>
        ))}
        {etat?.favoris.map((f) => (
          <button key={f} type="button" className="chip" onClick={() => aller(f)}>
            <Icon name="star" />
            {nomDe(f)}
          </button>
        ))}
      </div>
      <Fil chemin={chemin} racines={etat?.racines} onAller={aller} />
      <label className="fi-cherche">
        <Icon name="search" />
        <span className="sr">Chercher dans ce dossier</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher dans ce dossier" />
      </label>
      {erreur ? (
        <EmptyState icon="alert">{erreur}</EmptyState>
      ) : l.length ? (
        <Rayons dossier={chemin} entrees={l} vue="liste" choisis={choisis} modeChoix={!!setChoisis} dossiersOuvrent onChoisir={setChoisis} onOuvrir={(e) => e.genre === 'dossier' && aller(joindre(chemin, e.nom))} onParent={() => chemin.includes('/') && aller(parentDe(chemin))} />
      ) : (
        <div className="fi-rayons">
          <EmptyState icon="folder">{charge ? 'Lecture du dossier…' : q ? 'Rien de ce nom ici.' : dossiersSeulement ? 'Aucun sous-dossier ici.' : 'Ce dossier est vide.'}</EmptyState>
        </div>
      )}
    </>
  )
}

export function ChoisirFichiers({ onChoix, onFermer }: { onChoix: (l: FichierServeur[]) => void; onFermer: () => void }) {
  const act = useAct()
  const [chemin, setCheminGarde] = useGarde<string>('joindre', 'nas/data')
  const [choisis, setChoisis] = useState(new Set<string>())
  const [err, setErr] = useState('')
  const setChemin = (c: string) => {
    setChoisis(new Set())
    setCheminGarde(c)
  }
  const joindreA = (chemins: string[]) =>
    act<FichierServeur[]>('fichiers', 'reel', { chemins }).then(
      (l) => {
        onChoix(l)
        onFermer()
      },
      (e: Error) => setErr(e.message),
    )
  return (
    <Fenetre titre="Joindre du serveur" className="fi-select" onFermer={onFermer}>
      <Parcours chemin={chemin} setChemin={setChemin} choisis={choisis} setChoisis={setChoisis} />
      <footer className="fi-pied">
        {err && (
          <span role="alert" className="acterr">
            {err}
          </span>
        )}
        <Btn ghost icon="folder" onClick={() => void joindreA([chemin])}>
          Tout ce dossier
        </Btn>
        <Btn primary disabled={!choisis.size} onClick={() => void joindreA([...choisis].map((n) => joindre(chemin, n)))}>
          {choisis.size > 1 ? `Joindre ${choisis.size} fichiers` : 'Joindre'}
        </Btn>
      </footer>
    </Fenetre>
  )
}

/** La petite ligne qui crée un dossier ici. */
export function NouveauDossier({ dossier, onFait }: { dossier: string; onFait: (chemin: string) => void }) {
  const act = useAct()
  const [nom, setNom] = useState('')
  const [err, setErr] = useState('')
  return (
    <>
      <form
        className="fi-nouveau"
        onSubmit={(e) => {
          e.preventDefault()
          act<{ chemin: string }>('fichiers', 'dossier', { dossier, nom }).then((r) => onFait(r.chemin), (x: Error) => setErr(x.message))
        }}
      >
        <input autoFocus aria-label="Nom du nouveau dossier" placeholder="Nom du dossier" value={nom} onChange={(e) => setNom(e.target.value)} />
        <Btn type="submit" disabled={!nom.trim()}>
          Créer
        </Btn>
      </form>
      {err && (
        <p role="alert" className="acterr fi-mot">
          {err}
        </p>
      )}
    </>
  )
}

/** « Enregistrer dans… » : un document fait par Claude, copié dans un dossier. Le dossier est retenu pour ce projet. */
export function EnregistrerDans({ session, path, projet, onFermer, onRange }: { session: string; path: string; projet?: string; onFermer: () => void; onRange: (chemin: string) => void }) {
  const act = useAct()
  const etat = useTopic<Etat>('fichiers:etat')
  const [choix, setChoix] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [nouveau, setNouveau] = useState(false)
  const retenu = projet ? etat?.rangement[projet] : undefined
  const chemin = choix ?? (retenu && retenu !== RECU ? retenu : 'nas/data')
  const { liste } = useListe(chemin)
  const ranger = async (dossier: string) => {
    setOccupe(true)
    setErr('')
    try {
      const r = await act<{ chemin: string }>('fichiers', 'enregistrer', { session, path, dossier, projet })
      onRange(r.chemin)
      onFermer()
    } catch (e) {
      setErr((e as Error).message)
      setOccupe(false)
    }
  }
  return (
    <Fenetre titre="Enregistrer dans" className="fi-select" onFermer={onFermer}>
      <p className="fi-mot">
        <b>{nomDe(path)}</b>
      </p>
      <Parcours chemin={chemin} setChemin={setChoix} dossiersSeulement choisis={new Set()} />
      {nouveau && <NouveauDossier dossier={chemin} onFait={(c) => (setNouveau(false), setChoix(c))} />}
      <footer className="fi-pied">
        {err && (
          <span role="alert" className="acterr">
            {err}
          </span>
        )}
        {liste && !liste.ecriture && <span className="fi-infos">Ici, c’est en lecture seule.</span>}
        <Btn ghost icon="plus" disabled={!liste?.ecriture} onClick={() => setNouveau(!nouveau)}>
          Nouveau dossier
        </Btn>
        <Btn disabled={occupe} onClick={() => void ranger(RECU)}>
          Dans « Reçu de Claude »
        </Btn>
        <Btn primary disabled={occupe || !liste?.ecriture} onClick={() => void ranger(chemin)}>
          Enregistrer ici
        </Btn>
      </footer>
    </Fenetre>
  )
}
