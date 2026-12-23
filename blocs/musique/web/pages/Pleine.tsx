/** La vue pleine page : le menu du bloc à gauche (une rangée sur téléphone), la page à droite. */
import { useMemo, type ReactNode } from 'react'
import { Icon, useSessionTitle } from '@orbite/core'
import type { Playlist } from '../../types.ts'
import { PleinEcran } from '../lecteur/index.ts'
import { useLire, useTourPlaylists, vers } from '../api.ts'
import { Accueil } from './Accueil.tsx'
import { useNouvellePlaylist } from './ajouter.tsx'
import { Aimes, Albums, Artistes, Playlists, TousTitres } from './Bibliotheque.tsx'
import { CatAlbum, CatArtiste } from './Catalogue.tsx'
import { Defile, ouvrirPage } from './defile.tsx'
import { enRoute, useDemandes } from './demandes.tsx'
import { PageDAlbum, PageDArtiste } from './Details.tsx'
import { Vide } from './etats.tsx'
import { PageDemande } from './iaDemande.tsx'
import { Icone } from './icones.tsx'
import { AvecMenu } from './menu.tsx'
import { PageMix } from './Mix.tsx'
import { PagePlanete } from './Planete.tsx'
import { PageDePlaylist } from './Playlist.tsx'
import { Pochette } from './Pochette.tsx'
import { Recherche } from './Recherche.tsx'
import { Telechargements } from './Telechargements.tsx'
import { useTelephone } from './taille.ts'
import '../pages.css'

type Lien = { id: string; nom: string; icon?: string; icone?: string }
const LIENS: Lien[] = [
  { id: 'accueil', nom: 'Accueil', icon: 'home' },
  { id: 'playlists', nom: 'Playlists', icone: 'liste' },
  { id: 'recherche', nom: 'Chercher', icon: 'search' },
  { id: 'demande', nom: 'Sur demande', icon: 'spark' },
  { id: 'artistes', nom: 'Artistes', icone: 'artiste' },
  { id: 'albums', nom: 'Albums', icone: 'disque' },
  { id: 'titres', nom: 'Titres', icon: 'music' },
  { id: 'aimes', nom: 'Aimés', icone: 'coeur' },
  { id: 'planete', nom: 'Planète', icone: 'planete' },
  { id: 'telechargements', nom: 'Téléchargements', icon: 'down' },
]
export const TITRES: Record<string, string> = { ...Object.fromEntries(LIENS.map((l) => [l.id, l.nom])), lecture: 'Lecture', recherche: 'Chercher', aimes: 'Titres aimés', demande: 'Fais-moi une playlist', mix: 'Mix du matin' }

/** « album:abc » → ['album', 'abc'] */
export function lirePage(id: string): [string, string] {
  const i = id.indexOf(':')
  return i < 0 ? [id || 'accueil', ''] : [id.slice(0, i), id.slice(i + 1)]
}
const PARENT: Record<string, string> = { artiste: 'artistes', album: 'albums', playlist: 'playlists', 'cat-album': 'recherche', 'cat-artiste': 'recherche', mix: 'accueil' }

function page(p: string, arg: string): ReactNode {
  if (arg)
    switch (p) {
      case 'artiste': return <PageDArtiste id={arg} />
      case 'album': return <PageDAlbum id={arg} />
      case 'playlist': return <PageDePlaylist id={arg} />
      case 'cat-album': return <CatAlbum cat={arg} />
      case 'cat-artiste': return <CatArtiste cat={arg} />
    }
  switch (p) {
    case 'accueil': return <Defile id="accueil"><Accueil /></Defile>
    case 'artistes': return <Artistes />
    case 'albums': return <Albums />
    case 'titres': return <TousTitres />
    case 'aimes': return <Aimes />
    case 'playlists': return <Playlists />
    case 'recherche': return <Recherche />
    case 'demande': return <PageDemande />
    case 'mix': return <PageMix />
    case 'planete': return <PagePlanete />
    case 'telechargements': return <Telechargements />
  }
  return (
    <Vide dessin="perdu" titre="Cette page n’existe pas">
      <a className="btn" href={vers('accueil')}>Retour à la musique</a>
    </Vide>
  )
}

export function Pleine({ id }: { id: string }) {
  const [p, arg] = lirePage(id)
  useSessionTitle(TITRES[p])
  const corps = useMemo(() => page(p, arg), [p, arg])
  return (
    <AvecMenu>
      {p === 'lecture' ? (
        <PleinEcran />
      ) : (
        <div className="mu">
          <Menu ici={PARENT[p] && (arg || p === 'mix') ? PARENT[p] : arg ? undefined : p} playlist={p === 'playlist' ? arg : undefined} />
          <main className="mu-page" key={id || 'accueil'}>
            {corps}
          </main>
        </div>
      )}
    </AvecMenu>
  )
}

function Menu({ ici, playlist }: { ici?: string; playlist?: string }) {
  const { liste } = useDemandes()
  const n = liste?.filter((d) => enRoute(d.etat)).length ?? 0
  const tel = useTelephone()
  return (
    <nav className="mu-nav" aria-label="Musique">
      <div className="mu-liens">
        {LIENS.map((l) => (
          <a
            key={l.id}
            href={vers(l.id)}
            aria-current={ici === l.id ? 'page' : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return
              e.preventDefault()
              // Déjà sur la page : remonter en haut, comme partout sur l'iPhone.
              if (ici === l.id && !location.hash.includes('%3A')) document.querySelector('.mu-defile')?.scrollTo({ top: 0 })
              else ouvrirPage(l.id)
            }}
            ref={(el) => void (el && ici === l.id && tel && el.scrollIntoView?.({ inline: 'center', block: 'nearest' }))}
          >
            {l.icone ? <Icone nom={l.icone} /> : <Icon name={l.icon!} />}
            <span>{l.nom}</span>
            {l.id === 'telechargements' && n > 0 && <small aria-label={`${n} en route`}>{n}</small>}
          </a>
        ))}
      </div>
      {!tel && <MesPlaylists ici={playlist} />}
    </nav>
  )
}

function MesPlaylists({ ici }: { ici?: string }) {
  const { data } = useLire<Playlist[]>('playlists', useTourPlaylists())
  const nouvelle = useNouvellePlaylist()
  if (!data) return null
  return (
    <div className="mu-mes">
      <header>
        <h2 className="disp">Tes playlists</h2>
        <button type="button" className="mu-ic" aria-label="Nouvelle playlist" title="Nouvelle playlist" onClick={nouvelle}>
          <Icon name="plus" />
        </button>
      </header>
      {data.map((p) => (
        <a key={p.id} href={vers(`playlist:${p.id}`)} aria-current={ici === p.id ? 'page' : undefined} title={p.nom}>
          <Pochette nom={p.nom} image={p.image} taille={96} classe="mini" />
          <span>{p.nom}</span>
          <small>{p.pistes}</small>
        </a>
      ))}
    </div>
  )
}
