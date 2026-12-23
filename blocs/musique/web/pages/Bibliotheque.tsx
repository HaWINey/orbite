/** Les grandes listes de la bibliothèque : artistes, albums, titres, aimés, playlists. */
import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Icon } from '@orbite/core'
import type { Album, Artiste, Piste, Playlist, Source } from '../../types.ts'
import { jouer, melanger } from '../lecteur/index.ts'
import { useLire, useTourPlaylists, vers } from '../api.ts'
import { useNouvellePlaylist } from './ajouter.tsx'
import { Defile, type Prise } from './defile.tsx'
import { Erreur, Vide } from './etats.tsx'
import { Grille, ficheAlbum, ficheArtiste, fichePlaylist, type Fiche } from './Grilles.tsx'
import { Icone } from './icones.tsx'
import { LETTRES, lettreDe, useLot, type Lot } from './lots.ts'
import { useFaire } from './menu.tsx'
import { pl } from './mots.ts'
import { ListePistes } from './Pistes.tsx'

/** Le haut d'une grande liste : nom, compte, filtre et réglages. Il reste en place pendant le défilement. */
export function Haut({ titre, compte, children }: { titre: string; compte?: string; children?: ReactNode }) {
  return (
    <header className="mu-haut">
      <h1>{titre}</h1>
      <span className="mu-compte" role="status">{compte}</span>
      <div className="mu-outils">{children}</div>
    </header>
  )
}

export const Effacer = ({ faire }: { faire: () => void }) => (
  <button type="button" className="mu-effacer" aria-label="Effacer" onClick={(e) => (faire(), e.currentTarget.parentElement?.querySelector('input')?.focus())}>
    <Icon name="x" />
  </button>
)

export function Filtre({ valeur, changer, mot }: { valeur: string; changer: (v: string) => void; mot: string }) {
  return (
    <label className="mu-filtre">
      <Icon name="search" />
      <span className="sr">{mot}</span>
      <input type="search" value={valeur} onChange={(e) => changer(e.target.value)} placeholder={mot} enterKeyHint="search" autoComplete="off" spellCheck={false} onKeyDown={(e) => e.key === 'Escape' && valeur && (e.preventDefault(), changer(''))} />
      {valeur && <Effacer faire={() => changer('')} />}
    </label>
  )
}

/** Le texte, après une courte pause dans la frappe. */
export function useCalme(v: string, ms = 220): string {
  const [c, setC] = useState(v)
  useEffect(() => {
    if (v === c) return
    const t = setTimeout(() => setC(v), v ? ms : 0)
    return () => clearTimeout(t)
  }, [v, c, ms])
  return c
}

/** Les filtres restent quand on revient à la liste. */
const gardes = new Map<string, string>()
export const oublierFiltres = () => gardes.clear()
export function useGarde<T extends string>(cle: string, defaut: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (gardes.get(cle) as T) ?? defaut)
  return [v, (x) => (gardes.set(cle, x), setV(x))]
}

/** L'alphabet au bord de la liste : un toucher ou un glissement saute à la lettre. */
function Alphabet({ ici, sauter }: { ici: string; sauter: (l: string) => void }) {
  const [tenue, setTenue] = useState<string | null>(null)
  const der = useRef('')
  const viser = (e: PointerEvent) => {
    const l = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-lettre]')?.dataset.lettre
    if (!l || l === der.current) return
    der.current = l
    setTenue(l)
    sauter(l)
  }
  const lacher = () => ((der.current = ''), setTenue(null))
  return (
    <nav
      className="mu-alphabet"
      aria-label="Aller à la lettre"
      onPointerDown={(e) => (e.currentTarget.setPointerCapture?.(e.pointerId), viser(e))}
      onPointerMove={(e) => e.buttons > 0 && viser(e)}
      onPointerUp={lacher}
      onPointerCancel={lacher}
    >
      {LETTRES.map((l) => (
        // Le clic au clavier seulement (detail 0) : le pointeur est déjà servi au-dessus.
        <button key={l} type="button" data-lettre={l} aria-current={l === (tenue ?? ici) || undefined} aria-label={l === '#' ? 'Chiffres et signes' : l} onClick={(e) => e.detail === 0 && sauter(l)}>
          {l}
        </button>
      ))}
      {tenue && <b className="mu-lettre disp" aria-hidden="true">{tenue}</b>}
    </nav>
  )
}

/** La lettre du premier élément visible, et le saut. */
function useAlphabet<T>(lot: Lot<T>, nom: (x: T) => string) {
  const prise = useRef<Prise | null>(null)
  const [ici, setIci] = useState('#')
  const premier = useRef(0)
  const tour = useRef(0)
  const nomRef = useRef(nom)
  nomRef.current = nom
  const dire = useCallback(() => {
    const x = lot.at(premier.current)
    if (x !== undefined) setIci(lettreDe(nomRef.current(x)))
  }, [lot])
  useEffect(dire, [dire, lot.version])
  const onPremier = useCallback((i: number) => ((premier.current = i), dire()), [dire])
  const sauter = async (l: string) => {
    const t = ++tour.current
    const i = await lot.trouverLettre(l, nomRef.current)
    if (t === tour.current) prise.current?.viser(i, 'haut')
  }
  return { prise, ici, onPremier, sauter: (l: string) => void sauter(l) }
}

type ListeProps<T> = { id: string; titre: string; mot: string; base: string; nom: (x: T) => string; q: string; alphabet: boolean; haut: ReactNode; rendre: (lot: Lot<T>, a: ReturnType<typeof useAlphabet<T>>) => ReactNode; vide: ReactNode }

function Longue<T>({ id, titre, mot, base, nom, q, alphabet, haut, rendre, vide }: ListeProps<T>) {
  const lot = useLot<T>(base)
  const a = useAlphabet(lot, nom)
  // Un autre tri ou un autre filtre repart du haut ; revenir sur la page retrouve sa place.
  const depart = useRef(base)
  const lettres = alphabet && !q && (lot.total ?? 0) > 60
  return (
    <>
      <Haut titre={titre} compte={lot.total === undefined ? '' : pl(lot.total, mot)}>
        {haut}
      </Haut>
      <div className={lettres ? 'mu-corps lettres' : 'mu-corps'}>
        <Defile id={id} pret={lot.total !== undefined} repartir={base !== depart.current} key={base}>
          {lot.erreur && <Erreur mot={lot.erreur} relire={() => lot.reessayer()} />}
          {lot.total === 0 ? (
            q ? (
              <Vide dessin={q} titre={`Rien pour « ${q} » ici`}>
                <p>Tu ne l’as peut-être pas encore.</p>
                <a className="btn" href={vers('recherche')} onClick={() => gardes.set('recherche', q)}>Chercher partout</a>
              </Vide>
            ) : (
              vide
            )
          ) : (
            !(lot.erreur && lot.total === undefined) && rendre(lot, a)
          )}
        </Defile>
        {lettres && <Alphabet ici={a.ici} sauter={a.sauter} />}
      </div>
    </>
  )
}

const avecQ = (base: string, q: string) => (q ? `${base}${base.includes('?') ? '&' : '?'}q=${encodeURIComponent(q)}` : base)

export function Artistes() {
  const [q, setQ] = useGarde<string>('artistes', '')
  const c = useCalme(q.trim())
  const fiches = useFiches<Artiste>(ficheArtiste)
  return (
    <Longue<Artiste>
      id="artistes" titre="Artistes" mot="artiste" base={avecQ('artistes', c)} nom={(x) => x.nom} q={c} alphabet
      haut={<Filtre valeur={q} changer={setQ} mot="Filtrer les artistes" />}
      vide={<Vide dessin="artistes" titre="Pas encore d’artistes" />}
      rendre={(lot, a) => <Grille nom="Artistes" total={lot.total ?? 24} at={(i) => fiches(lot.at(i))} onVoir={(d, f) => lot.voir(d, f)} onPremier={a.onPremier} prise={a.prise} />}
    />
  )
}

/** Une fiche par élément, gardée : la carte ne se redessine pas à chaque rangée qui passe. */
function useFiches<T extends object>(faire: (x: T) => Fiche) {
  const faites = useRef(new WeakMap<T, Fiche>())
  return (x: T | undefined) => {
    if (!x) return undefined
    let f = faites.current.get(x)
    if (!f) faites.current.set(x, (f = faire(x)))
    return f
  }
}

const TRIS = [['nom', 'Nom'], ['ajout', 'Ajout'], ['annee', 'Année']] as const
export function Albums() {
  const [q, setQ] = useGarde<string>('albums', '')
  const [tri, setTri] = useGarde<'nom' | 'ajout' | 'annee'>('albums:tri', 'nom')
  const c = useCalme(q.trim())
  const fiches = useFiches<Album>(ficheAlbum)
  return (
    <Longue<Album>
      id="albums" titre="Albums" mot="album" base={avecQ(`albums?tri=${tri}`, c)} nom={(x) => x.titre} q={c} alphabet={tri === 'nom'}
      haut={
        <>
          <Filtre valeur={q} changer={setQ} mot="Filtrer les albums" />
          <div className="mu-seg" role="group" aria-label="Trier par">
            {TRIS.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={tri === k} onClick={() => setTri(k)}>
                {l}
              </button>
            ))}
          </div>
        </>
      }
      vide={<Vide dessin="albums" titre="Pas encore d’albums" />}
      rendre={(lot, a) => <Grille nom="Albums" total={lot.total ?? 24} at={(i) => fiches(lot.at(i))} onVoir={(d, f) => lot.voir(d, f)} onPremier={a.onPremier} prise={a.prise} />}
    />
  )
}

function Titres({ id, titre, base, source, vide }: { id: string; titre: string; base: string; source: Source; vide: ReactNode }) {
  const aimes = id === 'aimes'
  const [q, setQ] = useGarde<string>(id, '')
  const c = useCalme(q.trim())
  const faire = useFaire()
  return (
    <Longue<Piste>
      id={id} titre={titre} mot="titre" base={avecQ(base, c)} nom={(x) => x.titre} q={c} alphabet={!aimes}
      haut={
        <>
          {!aimes && <Filtre valeur={q} changer={setQ} mot="Filtrer les titres" />}
          <button type="button" className="btn mu-fort" onClick={() => void faire(() => melanger(source))}>
            <Icone nom="melange" />
            Mélanger
          </button>
        </>
      }
      vide={vide}
      rendre={(lot, a) => (
        <ListePistes
          nom={titre}
          total={lot.total ?? 20}
          at={(i) => {
            const p = lot.at(i)
            return p && { type: 'piste', p, i }
          }}
          onLire={(i) => {
            const s = lot.suite(i)
            jouer(s.items, { index: s.index, source: c ? { type: 'liste', nom: `Titres : ${c}` } : source })
          }}
          onVoir={(d, f) => lot.voir(d, f)}
          onPremier={a.onPremier}
          prise={a.prise}
        />
      )}
    />
  )
}
export const TousTitres = () => <Titres id="titres" titre="Titres" base="titres" source={{ type: 'tout' }} vide={<Vide dessin="titres" titre="Pas encore de titres" />} />
export const Aimes = () => (
  <Titres
    id="aimes" titre="Titres aimés" base="aimes" source={{ type: 'aimes' }}
    vide={
      <Vide dessin="aimés" titre="Aucun titre aimé">
        <p>Touche le cœur d’une chanson : elle se retrouve ici, et tu peux mélanger seulement celles-là.</p>
        <a className="btn" href={vers('titres')}>Voir tous les titres</a>
      </Vide>
    }
  />
)

export function Playlists() {
  const { data, erreur, relire } = useLire<Playlist[]>('playlists', useTourPlaylists())
  const nouvelle = useNouvellePlaylist()
  const [q, setQ] = useGarde<string>('playlists', '')
  const m = q.trim().toLowerCase()
  const l = data?.filter((p) => !m || p.nom.toLowerCase().includes(m))
  return (
    <>
      <Haut titre="Playlists" compte={data ? pl(data.length, 'playlist') : ''}>
        <Filtre valeur={q} changer={setQ} mot="Filtrer les playlists" />
        <button type="button" className="btn mu-fort" onClick={nouvelle}>
          <Icon name="plus" />
          Nouvelle<span className="mu-large"> playlist</span>
        </button>
      </Haut>
      <div className="mu-corps">
        <Defile id="playlists" pret={!!data}>
          {erreur && <Erreur mot={erreur} relire={relire} />}
          {l && !l.length ? (
            <Vide dessin="playlists" titre={m ? `Aucune playlist « ${q.trim()} »` : 'Pas encore de playlist'}>
              {!m && <p>Pars de zéro, d’un lien Spotify ou d’une liste de chansons.</p>}
              {!m && <button type="button" className="btn" onClick={nouvelle}>Nouvelle playlist</button>}
            </Vide>
          ) : (
            !(erreur && !data) && <Grille nom="Playlists" total={l?.length ?? 12} at={(i) => l && fichePlaylist(l[i])} />
          )}
        </Defile>
      </div>
    </>
  )
}
