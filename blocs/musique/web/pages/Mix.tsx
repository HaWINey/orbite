/** Le Mix du matin : sa page, sa bande sur l'accueil et sa ligne sur la carte de la Maison. */
import { useState } from 'react'
import { Icon, navigate } from '@orbite/core'
import type { Mix, Playlist } from '../../types.ts'
import { bascule, useLecteurPart } from '../lecteur/index.ts'
import { agir, playlistsOntChange, useLire, useTourPlaylists, vers } from '../api.ts'
import { Defile } from './defile.tsx'
import { Erreur, Vide } from './etats.tsx'
import { Attente, jouerMix, jourDuMix, SOURCE_MIX, useMix } from './ia.tsx'
import { Icone, Lire } from './icones.tsx'
import { useMenu } from './menu.tsx'
import { longueur, pl } from './mots.ts'
import { Pistes } from './Pistes.tsx'
import { Pochette } from './Pochette.tsx'
import { Tete } from './Tete.tsx'

/** « Mix du matin » joue-t-il ? Une autre liste ou le Mix d'hier ne comptent pas. */
function useJoue(m: Mix | null | undefined) {
  const ici = useLecteurPart((e) => !!m && e.source.type === 'liste' && e.source.nom === SOURCE_MIX.nom && m.pistes.some((p) => p.id === e.piste?.id))
  const enLecture = useLecteurPart((e) => e.enLecture)
  return { ici, enLecture: ici && enLecture }
}
function BoutonMix({ m }: { m: Mix }) {
  const { ici, enLecture } = useJoue(m)
  return (
    <button type="button" className="btn mu-fort" onClick={() => (ici ? bascule() : jouerMix(m))}>
      {enLecture ? <Icone nom="pause" /> : <Lire />}
      {enLecture ? 'Pause' : ici ? 'Reprendre' : 'Lire'}
    </button>
  )
}

/** Le nom sous lequel on le garde : son titre et son jour, donc jamais deux fois le même. */
const nomGarde = (m: Mix) => `${m.titre.replace(/[/\\]/g, ' ').replace(/^\.+/, '').trim().slice(0, 55)}, ${jourDuMix(m).replace(/^\S+\s/, '')}`

function Garder({ m }: { m: Mix }) {
  const { data } = useLire<Playlist[]>('playlists', useTourPlaylists())
  const { dire } = useMenu()
  const [occupe, setOccupe] = useState(false)
  const nom = nomGarde(m)
  const deja = data?.find((p) => p.nom === nom)
  if (deja)
    return (
      <a className="btn" href={vers(`playlist:${deja.id}`)}>
        <Icon name="check" />
        Gardé, voir la playlist
      </a>
    )
  const garder = async () => {
    setOccupe(true)
    try {
      const { id } = await agir<{ id: string }>('playlistCreer', { nom, titres: m.pistes.map((p) => ({ piste: p.id })) })
      playlistsOntChange()
      dire(`Gardé dans « ${nom} »`, false, { nom: 'Ouvrir', faire: () => navigate(vers(`playlist:${id}`)) })
    } catch (e) {
      dire((e as Error).message, true, { nom: 'Réessayer', faire: garder })
    } finally {
      setOccupe(false)
    }
  }
  return (
    <button type="button" className="btn" disabled={occupe} onClick={() => void garder()}>
      <Icone nom="liste" />
      {occupe ? 'Je le garde…' : 'Garder en playlist'}
    </button>
  )
}

export function PageMix() {
  const { data: m, erreur, relire } = useMix()
  const [debut] = useState(Date.now)
  if (!m)
    return (
      <Defile id="mix" pret={false}>
        {erreur ? (
          <Erreur mot={erreur} relire={relire} />
        ) : m === null ? (
          <Vide dessin="mix du matin" titre="Pas de Mix pour aujourd’hui">
            <p>Il se fait vers 5 h, à partir de ce que tu écoutes. Plus tu écoutes, plus il te ressemble.</p>
            <button type="button" className="btn" onClick={relire}>Regarder encore</button>
          </Vide>
        ) : (
          <div className="ia-page">
            <Attente depuis={debut} graine="mix du matin" mots={['Je sors ton Mix du jour', 'Je choisis dans ce que tu écoutes', 'Je glisse quelques redécouvertes']} />
          </div>
        )}
      </Defile>
    )
  return (
    <Defile id="mix">
      <Tete
        sorte="Mix du matin" nom={m.titre} parent="accueil"
        faits={
          <>
            <span className="ia-mot">{m.mot}</span>
            <span>{[jourDuMix(m), pl(m.pistes.length, 'titre'), longueur(m.pistes.reduce((s, p) => s + p.duree, 0))].join(' · ')}</span>
          </>
        }
      >
        <BoutonMix m={m} />
        <Garder m={m} />
      </Tete>
      {erreur && <Erreur mot={erreur} relire={relire} />}
      <Pistes pistes={m.pistes} source={SOURCE_MIX} nom="Titres du Mix du matin" />
    </Defile>
  )
}

/** La bande de l'accueil : sa place est gardée pendant la lecture, rien ne saute. */
export function BandeMix({ m }: { m: ReturnType<typeof useMix> }) {
  const { data, erreur, relire } = m
  if (data === null) return null
  if (!data)
    return (
      <section className="ia-mix attente" aria-label="Mix du matin" aria-busy={!erreur}>
        <span className="mu-pochette attente" />
        <div className="ia-mix-tx">
          <span className="mu-sorte disp">Mix du matin</span>
          <p>{erreur ?? 'J’arrive avec ton Mix du jour…'}</p>
          {erreur && <button type="button" className="btn" onClick={relire}>Réessayer</button>}
        </div>
      </section>
    )
  return (
    <section className="ia-mix" aria-label="Mix du matin">
      <a href={vers('mix')} tabIndex={-1} aria-hidden="true">
        <Pochette nom={data.titre} />
      </a>
      <div className="ia-mix-tx">
        <span className="mu-sorte disp">Mix du matin</span>
        <h2><a href={vers('mix')}>{data.titre}</a></h2>
        <p>{data.mot}</p>
      </div>
      <div className="btns">
        <BoutonMix m={data} />
        <a className="btn" href={vers('mix')}>Voir les {data.pistes.length} titres</a>
      </div>
    </section>
  )
}

/** Sur la Maison : une ligne, avec son bouton. */
export function LigneMix({ m, apres }: { m: Mix; apres?: boolean }) {
  const { ici, enLecture } = useJoue(m)
  return (
    <div className={apres ? 'ia-maison apres' : 'ia-maison'}>
      <a href={vers('mix')}>
        <Pochette nom={m.titre} />
        <span>
          <small>Mix du matin</small>
          <b>{m.titre}</b>
        </span>
      </a>
      <button type="button" className="btn" aria-label={enLecture ? 'Mettre le Mix du matin en pause' : 'Lire le Mix du matin'} onClick={() => (ici ? bascule() : jouerMix(m))}>
        {enLecture ? <Icone nom="pause" /> : <Lire />}
      </button>
    </div>
  )
}
