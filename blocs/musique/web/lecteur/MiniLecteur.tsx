/**
 * La bande au bas de toutes les pages. Rien quand rien ne joue, ni sur la page « lecture », qui a déjà tout.
 * Musique arrêtée : elle attend un peu (le temps de se raviser), puis descend. La chanson reste prête dans le bloc Musique.
 */
import { useEffect, useState } from 'react'
import { useRoute } from '@orbite/core'
import { mmss, vers } from '../api.ts'
import { BoutonLecture, BoutonMelange, BoutonPrecedent, BoutonSuivant, Coeur, Course, Volume } from './Commandes.tsx'
import { useGlisse } from './glisse.ts'
import './lecteur.css'
import { useLecteur, type EtatLecteur } from './moteur.ts'
import { useOnde } from './onde.ts'
import { PetitVinyle } from './Vinyle.tsx'
import { MiniVisu } from './Visualiseur.tsx'
import { motDemande, motQualite } from './vue.ts'

/** Après l'arrêt, le temps où la bande reste là. */
export const ATTENTE = 4000
/** La descente ; la même durée que musl-part dans lecteur.css. */
const DESCENTE = 260

/** Ça joue, ou il y a encore quelque chose à dire (chargement, erreur, téléchargement en route). */
const occupe = (e: EtatLecteur) =>
  e.enLecture || e.charge || !!e.erreur || (!!e.extrait && !!e.demande && e.demande.etat !== 'prete' && e.demande.etat !== 'echec')

function usePresence(actif: boolean): 'la' | 'part' | 'partie' {
  const [p, setP] = useState<'la' | 'part' | 'partie'>(actif ? 'la' : 'partie')
  useEffect(() => {
    if (actif) return setP('la')
    const t = [
      setTimeout(() => setP((x) => (x === 'la' ? 'part' : x)), ATTENTE),
      setTimeout(() => setP('partie'), ATTENTE + DESCENTE),
    ]
    return () => t.forEach(clearTimeout)
  }, [actif])
  return actif ? 'la' : p
}

export function MiniLecteur() {
  const e = useLecteur()
  const presence = usePresence(occupe(e))
  const route = useRoute()
  const glisse = useGlisse()
  const { piste, extrait } = e
  const cachee = presence === 'partie' || (route.view === 'session' && route.kind === 'musique' && route.id === 'lecture')
  const onde = useOnde(cachee || extrait ? undefined : piste?.id)
  if (cachee || (!piste && !extrait)) return null
  const titre = extrait?.titre ?? piste!.titre
  const artiste = extrait?.artiste ?? piste!.artiste
  const image = extrait ? { src: extrait.image, nom: extrait.album } : { id: piste!.image, nom: piste!.album ?? titre }
  return (
    <div className={presence === 'part' ? 'musl-quai part' : 'musl-quai'}>
      <div className="musl-mini" {...glisse} role="region" aria-label="Lecteur de musique">
        <i className="musl-fil" style={{ transform: `scaleX(${e.duree ? Math.min(1, e.position / e.duree) : 0})` }} />
        <Course />
        <a className="musl-ouvrir" href={vers('lecture')} aria-label={`Ouvrir le lecteur : ${titre}, ${artiste}`}>
          <PetitVinyle cle={extrait ? `x${extrait.cat}` : piste!.id} pochette={image} enLecture={e.enLecture} />
          <span className="tx">
            <b>{titre}</b>
            <span className={e.erreur ? 'musl-erreur' : undefined} role={e.erreur ? 'alert' : undefined}>
              {e.erreur ?? (extrait ? `Extrait · ${motDemande(e.demande)}` : artiste)}
            </span>
          </span>
          <MiniVisu onde={onde} enLecture={e.enLecture} />
        </a>
        <div className="musl-mc">
          <span className="large"><BoutonMelange /></span>
          <span className="large"><BoutonPrecedent /></span>
          <BoutonLecture />
          <BoutonSuivant />
          <span className="large">{piste && !extrait && <Coeur piste={piste} />}</span>
        </div>
        <div className="musl-md">
          <span className="musl-temps">{mmss(e.position)}/{mmss(e.duree)}</span>
          {!extrait && <span className={`musl-q ${e.leger ? 'leger' : piste!.qualite}`}>{e.leger ? 'Léger' : motQualite[piste!.qualite]}</span>}
          <Volume />
        </div>
      </div>
    </div>
  )
}
