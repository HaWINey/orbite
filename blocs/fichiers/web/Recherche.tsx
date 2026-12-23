/** #/s/fichiers/recherche/<mots> : chercher partout, dans les noms et dans le texte des documents. */
import { useEffect, useRef, useState } from 'react'
import { Btn, EmptyState, Icon, Pane, useAct, useSessionTitle, useTopic } from '@orbite/core'
import { nomDe, type Etat, type Resultats, type Trouve } from '../server/types.ts'
import { lire, poids, quand, versFichier } from './api.ts'
import { sous } from './Endroits.tsx'
import { Mini } from './Rayons.tsx'

export const versRecherche = (q: string) => versFichier(`recherche/${q}`)

/** Le passage trouvé, le mot en évidence. */
function Extrait({ children }: { children: string }) {
  return (
    <span className="fi-extrait">
      {children.split('\u0001').flatMap((x, i) => {
        if (!i) return [x]
        const [mot, ...reste] = x.split('\u0002')
        return [<mark key={i}>{mot}</mark>, reste.join('')]
      })}
    </span>
  )
}

function Ligne({ x, etat }: { x: Trouve; etat?: Etat }) {
  const nom = nomDe(x.chemin)
  return (
    <a className="fi-trouve" href={versFichier(x.chemin)}>
      <span className={`fi-mini ${x.genre}`}>
        <Mini chemin={x.chemin} e={{ nom, genre: x.genre, taille: x.taille, mtime: x.mtime }} />
      </span>
      <span>
        <b>{nom}</b>
        <small>{etat ? sous(x.chemin, etat, 9) : x.chemin}</small>
        {x.extrait && <Extrait>{x.extrait}</Extrait>}
      </span>
      <small className="fi-poids">
        {quand(x.mtime)}
        <br />
        {x.genre === 'dossier' ? 'Dossier' : poids(x.taille)}
      </small>
    </a>
  )
}

export function Recherche({ depart }: { depart: string }) {
  const act = useAct()
  const etat = useTopic<Etat>('fichiers:etat')
  const [q, setQ] = useState(depart)
  const [r, setR] = useState<{ pour: string; res?: Resultats; erreur?: string } | null>(null)
  const [relance, setRelance] = useState(false)
  const mien = useRef(depart)
  useSessionTitle('Chercher partout')
  // Retour ou lien : l'adresse a changé sans qu'on tape.
  useEffect(() => {
    if (depart !== mien.current) setQ((mien.current = depart))
  }, [depart])
  const m = q.trim()
  useEffect(() => {
    if (m.length < 2) return setR(null)
    let fini = false
    const t = setTimeout(() => {
      if (mien.current !== m) {
        mien.current = m
        location.replace(versRecherche(m)) // « retour » ramène ici avec les mêmes mots
      }
      lire<Resultats>('chercher', { q: m }).then(
        (res) => !fini && setR({ pour: m, res }),
        (e: Error) => !fini && setR({ pour: m, erreur: e.message }),
      )
    }, 180)
    return () => {
      fini = true
      clearTimeout(t)
    }
  }, [m])
  const res = r?.res
  const n = res ? res.noms.length + res.textes.length : 0
  return (
    <Pane title="Chercher partout" aside={res ? `${res.index.fichiers.toLocaleString('fr-CA')} fichiers connus` : undefined} className="fi-main" flush>
      <div className="fi-outils">
        <a className="fi-retour" href="#/t/fichiers" aria-label="Endroits">
          <Icon name="back" />
        </a>
        <label className="fi-cherche">
          <Icon name="search" />
          <span className="sr">Chercher partout</span>
          <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Un nom, ou un mot dans un document" enterKeyHint="search" />
        </label>
      </div>
      <div className="fi-resultats" aria-busy={!!r && r.pour !== m}>
        {r?.erreur ? (
          <EmptyState icon="alert">{r.erreur}</EmptyState>
        ) : !res || m.length < 2 ? (
          <EmptyState icon="search">{m.length < 2 ? 'Écris au moins 2 lettres. Les accents et les majuscules ne comptent pas.' : 'Recherche…'}</EmptyState>
        ) : !n ? (
          <EmptyState icon="search">{res.index.at ? `Rien pour « ${r!.pour} ».` : 'La liste des fichiers se prépare pour la première fois. Réessaie dans quelques minutes.'}</EmptyState>
        ) : (
          <>
            {res.noms.length > 0 && <h4>{res.noms.length >= 100 ? 'Noms : les 100 meilleurs' : 'Noms'}</h4>}
            {res.noms.map((x) => <Ligne key={x.chemin} x={x} etat={etat} />)}
            {res.textes.length > 0 && <h4>Dans le texte</h4>}
            {res.textes.map((x) => <Ligne key={x.chemin} x={x} etat={etat} />)}
          </>
        )}
      </div>
      {res && (
        <footer className="fi-pied">
          <span className="fi-infos">
            {res.index.encours || relance ? 'Mise à jour de la liste en cours' : res.index.at ? `Liste faite ${quand(res.index.at)}` : 'Liste en préparation'} · {res.index.textes.toLocaleString('fr-CA')} documents lus
          </span>
          <Btn ghost icon="restart" disabled={relance || res.index.encours} onClick={() => (setRelance(true), void act('fichiers', 'indexer', {}).catch(() => setRelance(false)))}>
            Mettre à jour
          </Btn>
        </footer>
      )}
    </Pane>
  )
}
