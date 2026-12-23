/** La carte de la Maison : ce qui joue, ou les derniers albums écoutés, le Mix du matin et « Mélanger tout ». */
import { useState } from 'react'
import { Pane } from '@orbite/core'
import type { Accueil } from '../../types.ts'
import { bascule, melanger, suivant, useLecteurPart } from '../lecteur/index.ts'
import { useLire, vers } from '../api.ts'
import { useMix } from './ia.tsx'
import { Barres, Icone, Lire } from './icones.tsx'
import { LigneMix } from './Mix.tsx'
import { Pochette } from './Pochette.tsx'
import '../pages.css'

export function Carte() {
  const { data: a, erreur, relire } = useLire<Accueil>('accueil')
  const { data: mix, matin } = useMix()
  const piste = useLecteurPart((e) => e.piste)
  const extrait = useLecteurPart((e) => e.extrait)
  const enLecture = useLecteurPart((e) => e.enLecture)
  const [rate, setRate] = useState('')
  const joue = extrait ?? piste
  const melangeTout = async () => {
    setRate('')
    try {
      await melanger({ type: 'tout' })
    } catch (e) {
      setRate((e as Error).message)
    }
  }
  const albums = [...(a?.recents ?? []), ...(a?.ajoutes ?? [])].filter((x, i, l) => l.findIndex((y) => y.id === x.id) === i).slice(0, 4)
  return (
    <Pane title="Musique" action={{ label: 'ouvrir', href: vers('accueil') }} className="mu-maison">
      {mix && matin && <LigneMix m={mix} />}
      {joue ? (
        <div className="mu-maison-joue">
          <a href={vers('lecture')} aria-label="Ouvrir la lecture en grand">
            <Pochette nom={joue.album ?? joue.titre} image={extrait ? undefined : piste!.image} url={extrait?.image} taille={300} />
          </a>
          <div>
            <b>{joue.titre}</b>
            <span>{joue.artiste}</span>
            <small>
              <Barres joue={enLecture} />
              {extrait ? 'Extrait de 30 s' : enLecture ? 'En lecture' : 'En pause'}
            </small>
          </div>
          <button type="button" className="btn" aria-label={enLecture ? 'Pause' : 'Reprendre'} onClick={() => bascule()}>
            {enLecture ? <Icone nom="pause" /> : <><Lire />Reprendre</>}
          </button>
          <button type="button" className="btn ghost" aria-label="Chanson suivante" onClick={() => suivant()}>
            <Icone nom="suivant" />
          </button>
        </div>
      ) : erreur && !a ? (
        <p className="mu-maison-mot">
          {erreur} <button type="button" className="mu-lien" onClick={relire}>Réessayer</button>
        </p>
      ) : (
        <div className="mu-maison-albums">
          {a
            ? albums.map((x) => (
                <a key={x.id} href={vers(`album:${x.id}`)} title={`${x.titre}, ${x.artiste}`} aria-label={`${x.titre}, ${x.artiste}`}>
                  <Pochette nom={x.titre} image={x.image} />
                </a>
              ))
            : [0, 1, 2, 3].map((i) => <span key={i} className="mu-pochette attente" />)}
        </div>
      )}
      {mix && !matin && <LigneMix m={mix} apres />}
      <div className="btns">
        <button type="button" className={joue || (mix && matin) ? 'btn' : 'btn mu-fort'} onClick={() => void melangeTout()}>
          <Icone nom="melange" />
          Mélanger tout
        </button>
        <a className="btn ghost" href={vers('recherche')}>Chercher</a>
      </div>
      {rate && <span role="alert" className="acterr">{rate}</span>}
    </Pane>
  )
}
