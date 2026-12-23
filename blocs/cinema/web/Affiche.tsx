import { useState } from 'react'
import { Icon, navigate } from '@orbite/core'
import type { Titre } from '../server/types.ts'
import { versTitre, virgule } from './outils.ts'

export function Image({ t }: { t: Titre }) {
  const [rate, setRate] = useState(false)
  return t.affiche && !rate ? <img src={t.affiche} alt="" loading="lazy" decoding="async" onError={() => setRate(true)} /> : <span className="cine-sans">{t.titre}</span>
}

const etatDe = (t: Titre) => (t.chezToi ? '' : t.demande ? 'demandé' : 'à ajouter')

export function Affiche({ t }: { t: Titre }) {
  const etat = etatDe(t)
  return (
    <button type="button" className="cine-affiche" onClick={() => navigate(versTitre(t))} aria-label={[t.titre, t.annee, t.episode, etat].filter(Boolean).join(', ')}>
      <span className="cine-img">
        <Image t={t} />
        {etat && <span className="cine-coin"><Icon name={t.demande ? 'clock' : 'down'} /></span>}
        {t.avance ? <span className="cine-avance"><i style={{ width: `${Math.round(t.avance * 100)}%` }} /></span> : null}
      </span>
      <b>{t.titre}</b>
      <small>{t.episode ?? [t.sorte === 'serie' ? 'Série' : t.annee, t.note && `★ ${virgule(t.note)}`].filter(Boolean).join(' · ')}</small>
    </button>
  )
}

export function Rangee({ nom, raison, titres, onTout }: { nom: string; raison?: string; titres: Titre[]; onTout?: () => void }) {
  return (
    <section className="cine-rangee" aria-label={nom}>
      <header>
        <h4>{nom}</h4>
        {raison && <span>{raison}</span>}
        {onTout && <button type="button" className="plink" onClick={onTout}>Tout voir</button>}
      </header>
      <div className="cine-file">{titres.map((t) => <Affiche key={t.cle} t={t} />)}</div>
    </section>
  )
}
