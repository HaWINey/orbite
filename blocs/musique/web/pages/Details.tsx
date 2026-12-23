/** Un artiste, un album de la bibliothèque. */
import { useCallback, useMemo, useState } from 'react'
import { useSessionTitle, Icon } from '@orbite/core'
import type { Album, PageAlbum, PageArtiste, Piste, Source } from '../../types.ts'
import { jouer, radio } from '../lecteur/index.ts'
import { useLire, vers } from '../api.ts'
import { BoutonAjouter } from './ajouter.tsx'
import { Defile } from './defile.tsx'
import './ia.css'
import { Icone } from './icones.tsx'
import { Erreur, Squelette, Vide } from './etats.tsx'
import { Entete, Grille, ficheAlbum } from './Grilles.tsx'
import { QUALITE, longueur, pl } from './mots.ts'
import { ListePistes, type Rangee } from './Pistes.tsx'
import { chercherMot } from './Recherche.tsx'
import { Pochette } from './Pochette.tsx'
import { LireMelanger, Tete } from './Tete.tsx'

const somme = (l: Piste[]) => l.reduce((s, p) => s + p.duree, 0)
/** La qualité de l'album, seulement si elle est la même partout. */
const qualite = (l: Piste[]) => (l.length && l.every((p) => p.qualite === l[0].qualite) ? QUALITE[l[0].qualite].court : null)
const points = (l: Array<string | number | null | undefined | false>) => l.filter(Boolean).join(' · ')

/** Les titres du même disque se suivent ; un titre « Disque 2 » les sépare. */
export function rangeesAlbum(pistes: Piste[]): Rangee[] {
  const plusieurs = new Set(pistes.map((p) => p.disque ?? 1)).size > 1
  const out: Rangee[] = []
  let disque: number | undefined
  pistes.forEach((p, i) => {
    if (plusieurs && (p.disque ?? 1) !== disque) out.push({ type: 'disque', n: (disque = p.disque ?? 1) })
    out.push({ type: 'piste', p, i, no: p.no ?? i + 1 })
  })
  return out
}

export function PageDAlbum({ id }: { id: string }) {
  const { data, erreur, relire } = useLire<PageAlbum>(`album/${id}`)
  useSessionTitle(data?.album.titre)
  const source = useMemo<Source>(() => ({ type: 'album', id, nom: data?.album.titre }), [id, data?.album.titre])
  const pistes = data?.pistes
  const rangs = useMemo(() => rangeesAlbum(pistes ?? []), [pistes])
  const onLire = useCallback((i: number) => pistes && jouer(pistes, { index: i, source }), [pistes, source])
  if (!data) return <Defile id={`album:${id}`} pret={false}>{erreur ? <Erreur mot={erreur} relire={relire} /> : <Squelette />}</Defile>
  const a = data.album
  return (
    <Defile id={`album:${id}`}>
      <Tete
        sorte="Album" nom={a.titre} image={a.image} parent="albums"
        faits={
          <>
            {a.artisteId ? <a href={vers(`artiste:${a.artisteId}`)}>{a.artiste}</a> : <b>{a.artiste}</b>}
            <span>{points([a.annee, pl(data.pistes.length, 'titre'), longueur(somme(data.pistes)), qualite(data.pistes)])}</span>
          </>
        }
      >
        <LireMelanger pistes={data.pistes} source={source} />
        {data.pistes.length > 0 && <BoutonAjouter a={() => ({ nom: a.titre, image: <Pochette nom={a.titre} image={a.image} taille={96} />, titres: data.pistes.map((p) => ({ piste: p.id })), aTelecharger: 0 })} />}
      </Tete>
      {data.pistes.length ? (
        <ListePistes nue nom={`Titres de ${a.titre}`} total={rangs.length} at={(i) => rangs[i]} onLire={onLire} ici={{ album: id, artiste: a.artisteId }} />
      ) : (
        <Vide dessin={a.titre} titre="Cet album est vide" />
      )}
    </Defile>
  )
}

export function PageDArtiste({ id }: { id: string }) {
  const { data, erreur, relire } = useLire<PageArtiste>(`artiste/${id}`)
  const [tout, setTout] = useState(false)
  useSessionTitle(data?.artiste.nom)
  const source = useMemo<Source>(() => ({ type: 'artiste', id, nom: data?.artiste.nom }), [id, data?.artiste.nom])
  const titres = data?.titres
  const onLire = useCallback((i: number) => titres && jouer(titres, { index: i, source }), [titres, source])
  const albums = useMemo(() => [...(data?.albums ?? [])].sort((a: Album, b: Album) => (b.annee ?? 0) - (a.annee ?? 0) || a.titre.localeCompare(b.titre, 'fr')).map((x) => ficheAlbum(x, points([x.annee, x.pistes && pl(x.pistes, 'titre')]))), [data])
  if (!data) return <Defile id={`artiste:${id}`} pret={false}>{erreur ? <Erreur mot={erreur} relire={relire} /> : <Squelette rond />}</Defile>
  const a = data.artiste
  // Le serveur donne les 50 titres les plus écoutés : le vrai compte vient des albums.
  const nTitres = Math.max(data.titres.length, data.albums.reduce((s, x) => s + (x.pistes ?? 0), 0))
  const montres = tout ? data.titres.length : Math.min(5, data.titres.length)
  return (
    <Defile id={`artiste:${id}`}>
      <Tete sorte="Artiste" nom={a.nom} image={a.image} rond parent="artistes" faits={<span>{points([pl(data.albums.length, 'album'), pl(nTitres, 'titre')])}</span>}>
        <LireMelanger pistes={data.titres} source={source} />
        {data.titres.length > 0 && (
          <button type="button" className="btn ia-radio" title={`La suite sans fin, dans le genre de ${a.nom}`} onClick={() => radio(data.titres[0], a.nom)}>
            <Icone nom="radio" />
            Radio
          </button>
        )}
        <a className="btn ghost" href={vers('recherche')} onClick={() => chercherMot(a.nom)}>
          <Icon name="search" />
          Trouver le reste
        </a>
      </Tete>
      {data.titres.length > 0 && (
        <section className="mu-section" aria-label="Ses titres les plus joués">
          <Entete titre="Les plus joués">
            {data.titres.length > 5 && (
              <button type="button" className="mu-lien" aria-expanded={tout} onClick={() => setTout(!tout)}>
                {tout ? 'Montrer moins' : `Les ${data.titres.length}`}
              </button>
            )}
          </Entete>
          <ListePistes nom={`Titres de ${a.nom}`} total={montres} at={(i) => (titres![i] ? { type: 'piste', p: titres![i], i } : undefined)} onLire={onLire} ici={{ artiste: id }} />
        </section>
      )}
      {albums.length > 0 && (
        <section className="mu-section" aria-label="Albums">
          <Entete titre="Albums" />
          <Grille nom={`Albums de ${a.nom}`} total={albums.length} at={(i) => albums[i]} />
        </section>
      )}
      {!data.titres.length && !albums.length && <Vide dessin={a.nom} titre="Rien de cet artiste pour l’instant" />}
    </Defile>
  )
}
