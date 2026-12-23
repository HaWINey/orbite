/** L'accueil : reprendre, les playlists d'abord (l’utilisateur choisit en auto), le Mix du matin, mélanger, ce qui vient d'arriver et les plus jouées. */
import { Waves } from '@orbite/core'
import type { Accueil as TAccueil } from '../../types.ts'
import { bascule, melanger, useLecteurPart } from '../lecteur/index.ts'
import { useLire, useTourPlaylists, vers } from '../api.ts'
import { Erreur, Vide } from './etats.tsx'
import { Entete, Etagere, ficheAlbum, fichePlaylist } from './Grilles.tsx'
import { useMix } from './ia.tsx'
import { PorteDemande } from './iaDemande.tsx'
import { Icone, Lire } from './icones.tsx'
import { useFaire } from './menu.tsx'
import { BandeMix } from './Mix.tsx'
import { nb } from './mots.ts'
import { Pistes } from './Pistes.tsx'
import { Pochette } from './Pochette.tsx'

const PLUS_JOUEES = { type: 'liste', nom: 'Tes plus jouées' } as const

/** La chanson laissée en plan : un seul toucher la repart où elle était. */
function Reprendre() {
  const piste = useLecteurPart((e) => e.piste)
  const arretee = useLecteurPart((e) => !e.enLecture && !e.extrait)
  if (!piste || !arretee) return null
  return (
    <button type="button" className="mu-reprendre" onClick={() => bascule()}>
      <Pochette nom={piste.album ?? piste.titre} image={piste.image} taille={300} />
      <span>
        <b>Reprendre</b>
        <span>{piste.titre} · {piste.artiste}</span>
      </span>
      <Lire />
    </button>
  )
}

export function Accueil() {
  const { data: a, erreur, relire } = useLire<TAccueil>('accueil', useTourPlaylists())
  const mix = useMix()
  const faire = useFaire()
  if (!a && erreur) return <Erreur mot={erreur} relire={relire} />
  if (a && !a.total.pistes)
    return (
      <Vide dessin="orbite" titre="Ta bibliothèque est vide">
        <p>Cherche une chanson : elle se télécharge et arrive ici toute seule.</p>
        <a className="btn" href={vers('recherche')}>Chercher de la musique</a>
      </Vide>
    )
  // Les pochettes de l'en-tête : ce qui vient d'arriver, sans répéter un album.
  const vues = new Set<string>()
  const pile = [...(a?.ajoutes ?? []), ...(a?.recents ?? [])].filter((x) => !vues.has(x.id) && vues.add(x.id)).slice(0, 5)
  return (
    <div className="mu-accueil">
      <Reprendre />
      <Etagere titre="Tes playlists" fiches={a?.playlists.map(fichePlaylist)} lien={{ nom: 'Toutes', href: vers('playlists') }} />
      {mix.matin && <BandeMix m={mix} />}
      <section className="mu-une" aria-label="Ta musique">
        <div className="mu-une-tx">
          <h1>Ta musique</h1>
          <p>{a ? `${nb(a.total.pistes)} titres, ${nb(a.total.albums)} albums, ${nb(a.total.artistes)} artistes` : '\u00a0'}</p>
          <div className="btns">
            <button type="button" className="btn mu-fort" onClick={() => void faire(() => melanger({ type: 'tout' }))}>
              <Icone nom="melange" />
              Mélanger tout
            </button>
            {!!a?.aimes && (
              <button type="button" className="btn" onClick={() => void faire(() => melanger({ type: 'aimes' }))}>
                <Icone nom="coeur" />
                Mes {nb(a.aimes)} aimés
              </button>
            )}
          </div>
        </div>
        <div className="mu-pile" aria-hidden="true">
          {pile.map((x) => (
            <a key={x.id} href={vers(`album:${x.id}`)} tabIndex={-1}>
              <Pochette nom={x.titre} image={x.image} />
            </a>
          ))}
        </div>
        <Waves />
      </section>
      {!mix.matin && <BandeMix m={mix} />}
      <PorteDemande />
      {erreur && <Erreur mot={erreur} relire={relire} />}
      <Etagere titre="Écoutés récemment" fiches={a?.recents.map((x) => ficheAlbum(x))} />
      <Etagere titre="Ajouts récents" fiches={a?.ajoutes.map((x) => ficheAlbum(x))} lien={{ nom: 'Tous les albums', href: vers('albums') }} />
      {!!a?.plusJouees.length && (
        <section className="mu-section" aria-label="Tes plus jouées">
          <Entete titre="Tes plus jouées" />
          <Pistes pistes={a.plusJouees} source={PLUS_JOUEES} nom="Tes plus jouées" />
        </section>
      )}
    </div>
  )
}
