/** Les pochettes en cartes : sur une étagère (une rangée qui glisse) ou dans une grille. */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { Icon } from '@orbite/core'
import type { Album, AlbumCat, Artiste, ArtisteCat, PageAlbum, PageArtiste, PagePlaylist, Playlist, Source } from '../../types.ts'
import { jouer } from '../lecteur/index.ts'
import { lireCache, vers } from '../api.ts'
import { useLargeur, Virtuel, type Prise } from './defile.tsx'
import { Lire } from './icones.tsx'
import { useFaire } from './menu.tsx'
import { pl } from './mots.ts'
import { Pochette } from './Pochette.tsx'
import { useTelephone } from './taille.ts'

/** Ce qu'une carte montre, d'où qu'elle vienne. */
export type Fiche = { cle: string; href: string; nom: string; sous?: string; image?: string; url?: string; rond?: boolean; lire?: () => Promise<unknown> }

async function lireTout(chemin: string, source: Source) {
  const p = await lireCache<PageAlbum | PagePlaylist | PageArtiste>(chemin)
  const pistes = 'pistes' in p ? p.pistes : p.titres
  if (!pistes.length) throw new Error('Rien à jouer ici pour l’instant.')
  jouer(pistes, { source })
}

export const ficheAlbum = (a: Album, sous?: string): Fiche => ({
  cle: a.id, href: vers(`album:${a.id}`), nom: a.titre, sous: sous ?? [a.artiste, a.annee].filter(Boolean).join(' · '), image: a.image,
  lire: () => lireTout(`album/${a.id}`, { type: 'album', id: a.id, nom: a.titre }),
})
export const ficheArtiste = (a: Artiste): Fiche => ({
  cle: a.id, href: vers(`artiste:${a.id}`), nom: a.nom, sous: a.albums ? pl(a.albums, 'album') : 'Artiste', image: a.image, rond: true,
  lire: () => lireTout(`artiste/${a.id}`, { type: 'artiste', id: a.id, nom: a.nom }),
})
export const fichePlaylist = (p: Playlist): Fiche => ({
  cle: p.id, href: vers(`playlist:${p.id}`), nom: p.nom, sous: [pl(p.pistes, 'titre'), p.manquants && pl(p.manquants, 'manquant')].filter(Boolean).join(' · '), image: p.image,
  lire: () => lireTout(`playlist/${p.id}`, { type: 'playlist', id: p.id, nom: p.nom }),
})
const GENRE: Record<string, string> = { single: 'Single', ep: 'EP', compile: 'Compilation', compilation: 'Compilation' }
export const ficheAlbumCat = (a: AlbumCat, sansArtiste?: boolean): Fiche => ({
  cle: `c${a.cat}`, href: vers(`cat-album:${a.cat}`), nom: a.titre, sous: [!sansArtiste && a.artiste, a.annee, GENRE[a.genre ?? '']].filter(Boolean).join(' · '), url: a.image ?? '',
})
export const ficheArtisteCat = (a: ArtisteCat): Fiche => ({
  cle: `c${a.cat}`, href: vers(`cat-artiste:${a.cat}`), nom: a.nom, sous: a.albums ? pl(a.albums, 'album') : 'Artiste', url: a.image ?? '', rond: true,
})

export function Carte({ f }: { f: Fiche }) {
  const faire = useFaire()
  return (
    <div className={f.rond ? 'mu-carte rond' : 'mu-carte'}>
      <a href={f.href} title={f.nom} draggable={false}>
        <Pochette nom={f.nom} image={f.image} url={f.url || undefined} />
        <b>{f.nom}</b>
        <span>{f.sous || '\u00a0'}</span>
      </a>
      {f.lire && (
        <button type="button" className="mu-carte-lire" aria-label={`Lire ${f.nom}`} onClick={() => void faire(f.lire!)}>
          <Lire />
        </button>
      )}
    </div>
  )
}

const CarteVide = () => (
  <div className="mu-carte attente" aria-hidden="true">
    <span className="mu-pochette" />
    <i style={{ width: '80%' }} />
    <i style={{ width: '50%' }} />
  </div>
)

/** Une rangée qui glisse, avec ses flèches sur Mac. */
export function Etagere({ titre, fiches, lien, vide }: { titre: string; fiches: Fiche[] | undefined; lien?: { nom: string; href: string }; vide?: ReactNode }) {
  const rang = useRef<HTMLDivElement>(null)
  const [bouts, setBouts] = useState<[boolean, boolean]>([false, false])
  const voir = useCallback(() => {
    const el = rang.current
    if (!el) return
    const n: [boolean, boolean] = [el.scrollLeft > 4, el.scrollLeft + el.clientWidth < el.scrollWidth - 4]
    setBouts((b) => (b[0] === n[0] && b[1] === n[1] ? b : n))
  }, [])
  useEffect(() => {
    voir()
    if (!rang.current || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(voir)
    ro.observe(rang.current)
    return () => ro.disconnect()
  }, [voir, fiches])
  const pousser = (s: number) => rang.current?.scrollBy({ left: s * rang.current.clientWidth * 0.8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  if (fiches && !fiches.length && !vide) return null
  return (
    <section className="mu-section" aria-label={titre}>
      <Entete titre={titre} lien={lien}>
        {(bouts[0] || bouts[1]) && (
          <span className="mu-fleches">
            <button type="button" className="mu-ic" aria-label={`${titre} : reculer`} disabled={!bouts[0]} onClick={() => pousser(-1)}>
              <Icon name="back" />
            </button>
            <button type="button" className="mu-ic" aria-label={`${titre} : avancer`} disabled={!bouts[1]} onClick={() => pousser(1)}>
              <Icon name="chev" />
            </button>
          </span>
        )}
      </Entete>
      {fiches && !fiches.length ? (
        vide
      ) : (
        <div className="mu-etagere" ref={rang} onScroll={voir}>
          {fiches ? fiches.map((f) => <Carte key={f.cle} f={f} />) : Array.from({ length: 8 }, (_, i) => <CarteVide key={i} />)}
        </div>
      )}
    </section>
  )
}

export function Entete({ titre, lien, children }: { titre: string; lien?: { nom: string; href: string }; children?: ReactNode }) {
  return (
    <header className="mu-entete">
      <h2>{titre}</h2>
      {children}
      {lien && <a href={lien.href}>{lien.nom}</a>}
    </header>
  )
}

/** Une grille aussi longue qu'il faut : seules les pochettes à l'écran existent. */
export function Grille(props: { total: number; at: (i: number) => Fiche | undefined; nom: string; onVoir?: (de: number, a: number) => void; onPremier?: (i: number) => void; prise?: MutableRefObject<Prise | null> }) {
  const { total, at, nom, ...reste } = props
  const tel = useTelephone()
  const [ref, largeur] = useLargeur<HTMLDivElement>()
  const espace = tel ? 12 : 20
  const colonnes = Math.max(2, Math.floor((largeur + espace) / ((tel ? 150 : 164) + espace)))
  const cote = (largeur - espace * (colonnes - 1)) / colonnes
  return (
    <div ref={ref} className="mu-grille" role="list" aria-label={nom}>
      <Virtuel
        total={total}
        colonnes={colonnes}
        hauteur={Math.round(cote + (tel ? 62 : 66))}
        classe="mu-cases"
        rendre={(i) => {
          const f = at(i)
          return (
            <div key={i} role="listitem" aria-setsize={total} aria-posinset={i + 1} style={{ height: Math.round(cote + (tel ? 62 : 66)) }}>
              {f ? <Carte f={f} /> : <CarteVide />}
            </div>
          )
        }}
        {...reste}
      />
    </div>
  )
}
