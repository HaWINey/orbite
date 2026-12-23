/** Renommer (un fichier ou une série), déplacer ou copier : les deux fenêtres de rangement. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Btn, useAct, useTopic } from '@orbite/core'
import { calculer, type Regle } from '../server/serie.ts'
import { joindre, nomDe, type Bilan, type Etat } from '../server/types.ts'
import { combien, useGarde, useListe, type Fini } from './api.ts'
import { NouveauDossier, Parcours } from './Choisir.tsx'
import { Fenetre } from './Fenetre.tsx'

const defaire = (b: Bilan) => (b.faits.length ? { action: 'remettre', data: { faits: b.faits } } : undefined)

function Erreur({ children }: { children: string }) {
  return children ? (
    <span role="alert" className="acterr">
      {children}
    </span>
  ) : null
}

export function Renommer({ dossier, noms, existants, onFermer, onFini }: { dossier: string; noms: string[]; existants: string[]; onFermer: () => void; onFini: (f: Fini, nouveau: string) => void }) {
  const act = useAct()
  const seul = noms.length === 1
  const [nom, setNom] = useState(noms[0])
  const [mode, setMode] = useState<Regle['mode']>('numeroter')
  const [base, setBase] = useState(nomDe(dossier))
  const [debut, setDebut] = useState('1')
  const [cherche, setCherche] = useState('')
  const [par, setPar] = useState('')
  const [err, setErr] = useState('')
  const [occupe, setOccupe] = useState(false)
  const champ = useRef<HTMLInputElement>(null)
  // Le nom choisi, l'extension laissée : on tape tout de suite.
  useEffect(() => {
    const i = noms[0].lastIndexOf('.')
    if (seul) champ.current?.setSelectionRange(0, i > 0 ? i : noms[0].length)
  }, []) // eslint-disable-line
  const paires = useMemo(() => {
    if (seul) return [{ nom: noms[0], nouveau: nom.trim(), erreur: undefined }]
    const pris = new Set(noms)
    const autres = existants.filter((n) => !pris.has(n))
    return calculer(noms, mode === 'numeroter' ? { mode, base, debut: Math.max(0, Math.floor(Number(debut)) || 0) } : { mode, cherche, par }, autres)
  }, [seul, noms, nom, mode, base, debut, cherche, par, existants])
  const change = paires.filter((p) => p.nouveau !== p.nom)
  const rate = paires.some((p) => p.erreur) || paires.some((p) => !p.nouveau)
  const faire = async () => {
    if (occupe || rate || !change.length) return
    setOccupe(true)
    try {
      const b = await act<Bilan>('fichiers', 'renommer', { dossier, paires: change.map(({ nom, nouveau }) => ({ nom, nouveau })) })
      onFini({ mot: b.faits.length === 1 ? `Renommé en « ${nomDe(b.faits[0].vers)} »` : `${combien(b.faits.length, 'nom')} changé${b.faits.length > 1 ? 's' : ''}`, erreurs: b.erreurs, annuler: defaire(b) }, b.faits.length ? nomDe(b.faits[0].vers) : noms[0])
      onFermer()
    } catch (e) {
      setErr((e as Error).message)
      setOccupe(false)
    }
  }
  return (
    <Fenetre titre={seul ? 'Renommer' : `Renommer ${noms.length} éléments`} className={seul ? 'fi-petite' : 'fi-select fi-serie'} onFermer={onFermer}>
      <form
        className="fi-forme"
        onSubmit={(e) => {
          e.preventDefault()
          void faire()
        }}
      >
        {seul ? (
          <label>
            Nouveau nom
            <input ref={champ} autoFocus value={nom} onChange={(e) => setNom(e.target.value)} spellCheck={false} autoCapitalize="off" />
          </label>
        ) : (
          <>
            <div className="fi-seg" role="group" aria-label="Façon de renommer">
              <button type="button" aria-pressed={mode === 'numeroter'} onClick={() => setMode('numeroter')}>
                Nom et numéro
              </button>
              <button type="button" aria-pressed={mode === 'remplacer'} onClick={() => setMode('remplacer')}>
                Remplacer un mot
              </button>
            </div>
            {mode === 'numeroter' ? (
              <div className="fi-champs">
                <label>
                  Nom
                  <input autoFocus value={base} onChange={(e) => setBase(e.target.value)} />
                </label>
                <label className="fi-court">
                  Premier numéro
                  <input inputMode="numeric" value={debut} onChange={(e) => setDebut(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                </label>
              </div>
            ) : (
              <div className="fi-champs">
                <label>
                  Remplacer
                  <input autoFocus value={cherche} onChange={(e) => setCherche(e.target.value)} />
                </label>
                <label>
                  Par
                  <input value={par} onChange={(e) => setPar(e.target.value)} />
                </label>
              </div>
            )}
          </>
        )}
        <button type="submit" hidden />
      </form>
      {!seul && (
        <ul className="fi-apercu" aria-label="Aperçu des nouveaux noms">
          {paires.slice(0, 200).map((p) => (
            <li key={p.nom} className={p.erreur ? 'bad' : undefined}>
              <span>{p.nom}</span>
              <b>{p.nouveau}</b>
              {p.erreur && <small>{p.erreur}</small>}
            </li>
          ))}
          {paires.length > 200 && <li>et {paires.length - 200} autres</li>}
        </ul>
      )}
      <footer className="fi-pied">
        <Erreur>{err}</Erreur>
        <Btn ghost onClick={onFermer}>
          Annuler
        </Btn>
        <Btn primary disabled={occupe || rate || !change.length} onClick={() => void faire()}>
          Renommer
        </Btn>
      </footer>
    </Fenetre>
  )
}

/** Choisir le dossier d'arrivée. Depuis un endroit en lecture seule, on peut seulement copier. */
export function Deplacer({ dossier, noms, ecriture, onFermer, onFini }: { dossier: string; noms: string[]; ecriture: boolean; onFermer: () => void; onFini: (f: Fini) => void }) {
  const act = useAct()
  const etat = useTopic<Etat>('fichiers:etat')
  const [garde, setGarde] = useGarde<string>('deplacer', '')
  const [chemin, setChemin] = useState(garde || (ecriture ? dossier : 'nas/data'))
  const [nouveau, setNouveau] = useState(false)
  const [err, setErr] = useState('')
  const [occupe, setOccupe] = useState(false)
  const { liste } = useListe(chemin)
  const peut = !!liste?.ecriture && !occupe
  const vers = etat?.racines.find((r) => r.id === chemin)?.label ?? nomDe(chemin)
  const faire = async (action: 'deplacer' | 'copier') => {
    setOccupe(true)
    setErr('')
    try {
      const b = await act<Bilan | undefined>('fichiers', action, { chemins: noms.map((n) => joindre(dossier, n)), dossier: chemin })
      setGarde(chemin)
      onFini(action === 'copier' ? { mot: '', erreurs: [] } : { mot: b!.faits.length ? `${combien(b!.faits.length)} dans « ${vers} »` : '', erreurs: b!.erreurs, annuler: defaire(b!) })
      onFermer()
    } catch (e) {
      setErr((e as Error).message)
      setOccupe(false)
    }
  }
  return (
    <Fenetre titre={ecriture ? 'Déplacer ou copier' : 'Copier vers'} className="fi-select" onFermer={onFermer}>
      <p className="fi-mot">
        <b>{noms.length === 1 ? noms[0] : combien(noms.length)}</b>
      </p>
      <Parcours chemin={chemin} setChemin={(c) => (setNouveau(false), setChemin(c))} dossiersSeulement choisis={new Set()} />
      {nouveau && <NouveauDossier dossier={chemin} onFait={(c) => (setNouveau(false), setChemin(c))} />}
      <footer className="fi-pied">
        <Erreur>{err}</Erreur>
        {liste && !liste.ecriture && <span className="fi-infos">Ici, c’est en lecture seule.</span>}
        <Btn ghost icon="plus" disabled={!peut} onClick={() => setNouveau(!nouveau)}>
          Nouveau dossier
        </Btn>
        <Btn primary={!ecriture} disabled={!peut} onClick={() => void faire('copier')}>
          Copier ici
        </Btn>
        {ecriture && (
          <Btn primary disabled={!peut || chemin === dossier} onClick={() => void faire('deplacer')}>
            Déplacer ici
          </Btn>
        )}
      </footer>
    </Fenetre>
  )
}
