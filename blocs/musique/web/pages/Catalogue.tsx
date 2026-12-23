/** Un album ou un artiste du catalogue : écouter, et télécharger un titre, l'album ou toute la discographie. */
import { useMemo, useState } from 'react'
import { ConfirmButton, Icon, useSessionTitle } from '@orbite/core'
import type { AlbumCat, ArtisteCat, PisteCat } from '../../types.ts'
import { agir, useLire, vers } from '../api.ts'
import { albumCatAAjouter, BoutonAjouter } from './ajouter.tsx'
import { Defile } from './defile.tsx'
import { enRoute, useDemandes } from './demandes.tsx'
import { Erreur, Squelette, Vide } from './etats.tsx'
import { Entete, Etagere, ficheAlbumCat } from './Grilles.tsx'
import { useFaire } from './menu.tsx'
import { longueur, pl } from './mots.ts'
import { PistesCat } from './Recherche.tsx'
import { Tete } from './Tete.tsx'

export function CatAlbum({ cat }: { cat: string }) {
  const { data, erreur, relire } = useLire<{ album: AlbumCat; pistes: PisteCat[] }>(`catalogue/album/${cat}`)
  const { par } = useDemandes()
  const faire = useFaire()
  const [envoi, setEnvoi] = useState(false)
  useSessionTitle(data?.album.titre)
  if (!data) return <Defile id={`cat-album:${cat}`} pret={false}>{erreur ? <Erreur mot={erreur} relire={relire} /> : <Squelette />}</Defile>
  const { album: a, pistes } = data
  const as = pistes.filter((p) => p.locale || par.get(p.cat)?.etat === 'prete').length
  const route = pistes.filter((p) => !p.locale && enRoute(par.get(p.cat)?.etat ?? 'echec')).length
  const manque = pistes.length - as - route
  return (
    <Defile id={`cat-album:${cat}`}>
      <Tete
        sorte="Album à télécharger" nom={a.titre} url={a.image} parent="recherche"
        faits={
          <>
            <a href={vers(`cat-artiste:${a.artisteCat}`)}>{a.artiste}</a>
            <span>{[a.annee, pl(pistes.length, 'titre'), longueur(pistes.reduce((s, p) => s + p.duree, 0))].filter(Boolean).join(' · ')}</span>
          </>
        }
      >
        {manque > 0 && (
          <button type="button" className="btn mu-fort" disabled={envoi} onClick={async () => {
            setEnvoi(true)
            await faire(() => agir('telecharger', { type: 'album', cat: a.cat }), 'Album demandé : il arrive titre par titre')
            setEnvoi(false)
          }}>
            <Icon name="down" />
            {as || route ? `Télécharger les ${manque} qui manquent` : 'Télécharger l’album'}
          </button>
        )}
        {(as > 0 || route > 0) && (
          <span className="mu-avance" role="status">
            {as === pistes.length ? 'Tu as tout l’album' : `${as} sur ${pistes.length} dans ta bibliothèque${route ? `, ${route} en route` : ''}`}
          </span>
        )}
        {pistes.length > 0 && <BoutonAjouter a={() => albumCatAAjouter(a, pistes)} />}
      </Tete>
      {pistes.length ? <PistesCat pistes={pistes} numeros /> : <Vide dessin={a.titre} titre="Le catalogue ne donne pas les titres de cet album" />}
    </Defile>
  )
}

const SORTES = [
  ['Albums', (g: string) => g === 'album' || !['single', 'ep', 'compile', 'compilation'].includes(g)],
  ['EP et singles', (g: string) => g === 'single' || g === 'ep'],
  ['Compilations', (g: string) => g === 'compile' || g === 'compilation'],
] as const

export function CatArtiste({ cat }: { cat: string }) {
  const { data, erreur, relire } = useLire<{ artiste: ArtisteCat; albums: AlbumCat[]; pistes: PisteCat[] }>(`catalogue/artiste/${cat}`)
  const faire = useFaire()
  useSessionTitle(data?.artiste.nom)
  const rayons = useMemo(() => {
    const l = [...(data?.albums ?? [])].sort((a, b) => (b.annee ?? 0) - (a.annee ?? 0))
    return SORTES.map(([titre, garde]) => ({ titre, fiches: l.filter((a) => garde(a.genre ?? 'album')).map((a) => ficheAlbumCat(a, true)) }))
  }, [data])
  if (!data) return <Defile id={`cat-artiste:${cat}`} pret={false}>{erreur ? <Erreur mot={erreur} relire={relire} /> : <Squelette rond />}</Defile>
  const a = data.artiste
  const n = data.albums.length
  return (
    <Defile id={`cat-artiste:${cat}`}>
      <Tete sorte="Artiste à découvrir" nom={a.nom} url={a.image} rond parent="recherche" faits={<span>{n ? `${pl(n, 'album')} au catalogue` : 'Aucun album au catalogue'}</span>}>
        {n > 0 && (
          <ConfirmButton
            icon="down"
            confirm={`Télécharger ${n > 1 ? `les ${n} albums` : 'son album'}, un titre à la fois ? Ça peut prendre des heures.`}
            yes="Oui, tout"
            onConfirm={() => faire(() => agir('telecharger', { type: 'artiste', cat: a.cat }), 'Discographie demandée')}
          >
            Toute la discographie
          </ConfirmButton>
        )}
      </Tete>
      {data.pistes.length > 0 && (
        <section className="mu-section" aria-label="Les plus connues">
          <Entete titre="Les plus connues" />
          <PistesCat pistes={data.pistes.slice(0, 10)} />
        </section>
      )}
      {rayons.map((r) => (
        <Etagere key={r.titre} titre={r.titre} fiches={r.fiches} />
      ))}
      {!n && !data.pistes.length && <Vide dessin={a.nom} titre="Rien au catalogue pour cet artiste" />}
    </Defile>
  )
}
