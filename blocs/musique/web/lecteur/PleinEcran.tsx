/** La page « lecture » : la platine ou le visualiseur en grand, la chanson, les commandes et la file d'attente. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Btn, useSessionTitle } from '@orbite/core'
import { lireCache, pochette as adressePochette, vers } from '../api.ts'
import { Icone } from '../icones.tsx'
import { catAAjouter, pisteAAjouter, useAjouterA } from '../pages/ajouter.tsx'
import { Avancement, Bouton, BoutonLecture, BoutonMelange, BoutonPrecedent, BoutonRepete, BoutonSuivant, Coeur, Volume } from './Commandes.tsx'
import { File } from './File.tsx'
import { useGlisse } from './glisse.ts'
import './lecteur.css'
import { melanger, reglerLeger, useLecteur } from './moteur.ts'
import { chargerOnde, useOnde } from './onde.ts'
import { Paroles } from './Paroles.tsx'
import { Pochettes } from './Pochettes.tsx'
import { Platine } from './Vinyle.tsx'
import { Visualiseur } from './Visualiseur.tsx'
import { aideQualite, motDemande, motQualite, sansFocus } from './vue.ts'

type Vue = 'vinyle' | 'onde' | 'pochette'
const VUES: Array<{ id: Vue; nom: string; voir: string }> = [
  { id: 'pochette', nom: 'Pochette', voir: 'Voir la pochette' },
  { id: 'vinyle', nom: 'Vinyle', voir: 'Voir le vinyle' },
  { id: 'onde', nom: 'Son', voir: 'Voir le visualiseur' },
]
/** « vue2 » : la pochette est devenue la vue de départ pour tout le monde  ; l'ancien choix est oublié. */
const CLE_VUE = 'orbite:musique:vue2'
const CLE_PAROLES = 'orbite:musique:paroles'
const lireChoix = (cle: string) => {
  try {
    return localStorage.getItem(cle)
  } catch {
    return null
  }
}
const garderChoix = (cle: string, v: string) => {
  try {
    localStorage.setItem(cle, v)
  } catch {
    /* le choix vaut pour cette fois */
  }
}
const lireVue = (): Vue => VUES.find((v) => v.id === lireChoix(CLE_VUE))?.id ?? 'pochette'

/** Les couleurs de la pochette en très gros carrés, derrière tout. */
function Ambiance({ src }: { src?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    const g = cv?.getContext('2d')
    if (!cv || !g) return
    if (!src) return g.clearRect(0, 0, cv.width, cv.height)
    let vivant = true
    const im = new Image()
    im.onload = () => {
      if (!vivant) return
      const h = (im.width * cv.height) / cv.width
      g.drawImage(im, 0, (im.height - h) / 2, im.width, h, 0, 0, cv.width, cv.height)
    }
    im.src = src
    return () => void (vivant = false)
  }, [src])
  return <canvas ref={ref} className="musl-ambiance" width={16} height={10} aria-hidden="true" />
}

/** Le vinyle, le visualiseur ou la pochette, qui se touche pour changer ; les paroles viennent dessus et il continue de vivre derrière. */
function Scene({ paroles, label, onClick, children }: { paroles: ReactNode; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <div className="musl-scene">
      <button type="button" className="musl-change" onMouseDown={sansFocus} onClick={onClick} aria-label={label} {...(paroles ? { tabIndex: -1, 'aria-hidden': true } : {})}>
        {children}
      </button>
      {paroles}
    </div>
  )
}

export function PleinEcran() {
  const e = useLecteur()
  const { piste, extrait } = e
  const [vue, setVue] = useState(lireVue)
  const [veutParoles, setVeutParoles] = useState(() => lireChoix(CLE_PAROLES) === 'oui')
  // L'extrait de 30 s n'a pas de paroles ; le choix, lui, reste pour la vraie chanson.
  const paroles = veutParoles && !extrait && !!piste
  const onde = useOnde(vue === 'onde' && !extrait ? piste?.id : undefined)
  const suivante = e.file[e.index + 1]?.id
  const ajouter = useAjouterA()
  const tapis = useRef<HTMLSpanElement>(null)
  const glisse = useGlisse(tapis)
  useSessionTitle('Lecture')
  // Le visualiseur ouvert : le serveur prépare déjà celui de la chanson suivante.
  useEffect(() => {
    if (vue === 'onde' && onde.etat === 'prete' && suivante) void chargerOnde(suivante).catch(() => {})
  }, [vue, onde.etat, suivante])
  // Les paroles ouvertes : celles de la chanson suivante se cherchent d'avance (lrclib prend parfois quelques secondes).
  const bientotFinie = e.duree > 0 && e.duree - e.position < 40
  useEffect(() => {
    if (paroles && bientotFinie && suivante) void lireCache(`paroles/${encodeURIComponent(suivante)}`).catch(() => {})
  }, [paroles, bientotFinie, suivante])

  const choisir = (v: Vue) => {
    setVue(v)
    garderChoix(CLE_VUE, v)
  }
  const basculerParoles = () => {
    setVeutParoles(!veutParoles)
    garderChoix(CLE_PAROLES, veutParoles ? 'non' : 'oui')
  }
  const autre = VUES[(VUES.findIndex((v) => v.id === vue) + 1) % VUES.length]

  const titre = extrait?.titre ?? piste?.titre
  const artiste = extrait?.artiste ?? piste?.artiste
  const album = extrait ? extrait.album : piste?.album
  const cle = extrait ? `x${extrait.cat}` : (piste?.id ?? '')
  const image = extrait ? { src: extrait.image, nom: extrait.album } : { id: piste?.image, nom: piste?.album ?? piste?.titre ?? '' }
  const versAlbum = extrait ? vers(`cat-album:${extrait.albumCat}`) : piste?.albumId && vers(`album:${piste.albumId}`)
  const versArtiste = extrait ? vers(`cat-artiste:${extrait.artisteCat}`) : piste?.artisteId && vers(`artiste:${piste.artisteId}`)

  if (!titre) {
    return (
      <div className="musl musl-vide">
        <span className="musl-scene"><Platine cle="" pochette={{ nom: '' }} enLecture={false} fraction={0} /></span>
        <div className="musl-cote">
          <h2 className="musl-titre">Le plateau est libre</h2>
          <p>Choisis un album, ou laisse le hasard mettre un disque.</p>
          <div className="btns">
            <Btn onClick={() => void melanger({ type: 'tout' })} disabled={e.charge}>
              <Icone nom="melange" />
              {e.charge ? 'Je brasse les cartes…' : 'Mélanger toute ma musique'}
            </Btn>
            <a className="btn ghost" href={vers('accueil')} style={{ textDecoration: 'none' }}>Voir ma musique</a>
          </div>
          {e.erreur && <p className="musl-erreur" role="alert">{e.erreur}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="musl" {...glisse}>
      <Ambiance src={extrait ? extrait.image : piste?.image && adressePochette(piste.image, 96)} />
      <div className="musl-gauche">
        <Scene paroles={paroles && <Paroles key={piste!.id} id={piste!.id} />} label={autre.voir} onClick={() => choisir(autre.id)}>
          {vue === 'vinyle' ? (
            <Platine cle={cle} pochette={image} enLecture={e.enLecture} fraction={extrait || !e.duree ? 0 : e.position / e.duree} />
          ) : vue === 'onde' ? (
            <Visualiseur onde={onde} enLecture={e.enLecture} extrait={!!extrait} />
          ) : (
            <Pochettes tapis={tapis} extrait={extrait} />
          )}
        </Scene>
      </div>
      <div className="musl-cote">
        <div className="musl-tete">
          <div className="musl-vues" role="group" aria-label="Affichage">
            {VUES.map((v) => (
              <button key={v.id} type="button" aria-label={v.nom} title={v.nom} aria-pressed={vue === v.id} onMouseDown={sansFocus} onClick={() => choisir(v.id)}>
                <Icone nom={v.id} />
                <span>{v.nom}</span>
              </button>
            ))}
          </div>
          {!extrait && (
            <div className="musl-vues musl-vparoles">
              <button type="button" aria-pressed={paroles} onMouseDown={sansFocus} onClick={basculerParoles}>
                <Icone nom="micro" />
                Paroles
              </button>
            </div>
          )}
          {extrait ? (
            <span className="musl-q extrait">Extrait 30 s</span>
          ) : (
            <button
              type="button" className={`musl-q ${e.leger ? 'leger' : piste!.qualite}`} onMouseDown={sansFocus} onClick={() => reglerLeger(!e.leger)}
              title={e.leger ? 'Version légère pour le cellulaire. Touche pour revenir à l’original.' : `${aideQualite[piste!.qualite]}. Touche pour la version légère (cellulaire).`}
              aria-label={e.leger ? 'Qualité légère, revenir à l’original' : `Qualité ${motQualite[piste!.qualite]}, passer à la version légère`}
            >
              {e.leger ? 'Léger' : motQualite[piste!.qualite]}
            </button>
          )}
        </div>
        <div className="musl-nom">
          <div className="musl-mots">
            <h2 className="musl-titre" key={cle}>{versAlbum ? <a href={versAlbum}>{titre}</a> : titre}</h2>
            <p>
              {versArtiste ? <a href={versArtiste}>{artiste}</a> : artiste}
              {album && <> · {versAlbum ? <a href={versAlbum}>{album}</a> : album}</>}
            </p>
          </div>
          <Bouton nom="playlist" label="Ajouter à une playlist" className="musl-coeur" onClick={() => ajouter(extrait ? catAAjouter(extrait) : pisteAAjouter(piste!))} />
          {!extrait && piste && <Coeur piste={piste} />}
        </div>
        {extrait && (
          <div className="musl-attente" role="status">
            <b>{motDemande(e.demande)}</b>
            <span>{!e.demande || e.demande.etat === 'echec' || e.demande.etat === 'annulee' ? 'Tu entends l’extrait seulement.' : 'La vraie chanson partira dès qu’elle est prête.'}</span>
            {e.demande?.etat === 'telecharge' && <i style={{ transform: `scaleX(${e.demande.progres ?? 0})` }} />}
          </div>
        )}
        {e.erreur && <p className="musl-erreur" role="alert">{e.erreur}</p>}
        <Avancement />
        <div className="musl-commandes">
          <BoutonMelange />
          <BoutonPrecedent />
          <BoutonLecture />
          <BoutonSuivant />
          <BoutonRepete />
        </div>
        <Volume />
        <File />
      </div>
    </div>
  )
}
