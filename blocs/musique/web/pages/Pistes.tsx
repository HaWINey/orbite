/** Les lignes de titres : une seule liste pour la bibliothèque, un album, une playlist ou une recherche. */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode } from 'react'
import { navigate } from '@orbite/core'
import type { Manquant, Piste, Qualite, Source } from '../../types.ts'
import { ajouterFin, ajouterSuite, bascule, jouer, noterAime, radio, useLecteurPart } from '../lecteur/index.ts'
import { basculerAime, estAimee, mmss, useAime, vers } from '../api.ts'
import { pisteAAjouter, useAjouterA } from './ajouter.tsx'
import { useZone, Virtuel, type Prise } from './defile.tsx'
import { Barres, Icone, Lire } from './icones.tsx'
import { useFaire, useMenu, type Choix } from './menu.tsx'
import { QUALITE } from './mots.ts'
import { Pochette } from './Pochette.tsx'
import { useTelephone } from './taille.ts'

export const Etiquette = ({ q }: { q: Qualite }) => (
  <span className={`mu-q q-${q}`} title={QUALITE[q].long}>
    {QUALITE[q].court}
  </span>
)

export function Coeur({ p }: { p: Piste }) {
  const aime = useAime(p)
  const faire = useFaire()
  return (
    <button
      type="button"
      className={aime ? 'mu-ic mu-coeur on' : 'mu-ic mu-coeur'}
      aria-pressed={aime}
      aria-label={aime ? `Ne plus aimer ${p.titre}` : `Aimer ${p.titre}`}
      title={aime ? 'Dans tes titres aimés' : 'Aimer'}
      onClick={(e) => {
        e.stopPropagation()
        void faire(() => basculerCoeur(p))
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Icone nom="coeur" />
    </button>
  )
}
async function basculerCoeur(p: Piste) {
  const veut = !estAimee(p)
  await basculerAime(p)
  noterAime(p.id, veut)
}

/** Les choix du menu d'une piste. `sans` : la page où on est déjà. */
export function useChoixPiste() {
  const { dire } = useMenu()
  const faire = useFaire()
  const ajouter = useAjouterA()
  return useCallback(
    (p: Piste, sans?: { album?: string; artiste?: string }): Choix[] => [
      { nom: 'Jouer ensuite', icone: 'ensuite', faire: () => (ajouterSuite(p), dire('Elle joue juste après')) },
      { nom: 'Ajouter à la file', icone: 'file', faire: () => (ajouterFin(p), dire('Ajoutée à la file')) },
      { nom: 'Radio', icone: 'radio', faire: () => (radio(p), dire(`Radio · ${p.titre}`)) },
      { nom: 'Ajouter à une playlist', icone: 'liste', faire: () => ajouter(pisteAAjouter(p)) },
      { nom: estAimee(p) ? 'Ne plus aimer' : 'Aimer', icone: 'coeur', faire: () => faire(() => basculerCoeur(p)) },
      ...(p.albumId && p.albumId !== sans?.album || p.artisteId && p.artisteId !== sans?.artiste ? (['trait'] as Choix[]) : []),
      ...(p.albumId && p.albumId !== sans?.album ? [{ nom: 'Aller à l’album', icone: 'disque', faire: () => navigate(vers(`album:${p.albumId}`)) }] : []),
      ...(p.artisteId && p.artisteId !== sans?.artiste ? [{ nom: 'Aller à l’artiste', icone: 'artiste', faire: () => navigate(vers(`artiste:${p.artisteId}`)) }] : []),
    ],
    [dire, faire, ajouter],
  )
}

/** Ce qu'une liste modifiable sait faire. L'objet reste le même d'un rendu à l'autre : les lignes ne se redessinent pas. */
export type Ordre = {
  total: () => number
  rang: (cle: string) => number
  /** Met la ligne à ce rang (à partir de 0). Faux : elle y est déjà. */
  placer: (cle: string, rang: number) => boolean
  retirer: (cle: string, titre: string) => void
}
export function choixOrdre(o: Ordre, cle: string, titre: string): Choix[] {
  const i = o.rang(cle)
  return [
    'trait',
    ...(i > 0 ? [{ nom: 'Monter', icone: 'monter', faire: () => o.placer(cle, i - 1) }] : []),
    ...(i < o.total() - 1 ? [{ nom: 'Descendre', icone: 'descendre', faire: () => o.placer(cle, i + 1) }] : []),
    { nom: 'Retirer de la playlist', icon: 'trash', faire: () => o.retirer(cle, titre) },
  ]
}
/** Le bout d'une ligne modifiable : le menu et la poignée (le geste est suivi par la liste). */
export const Fin = ({ titre, menu }: { titre: string; menu: (e: MouseEvent) => void }) => (
  <span className="mu-fin" role="gridcell" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
    <button type="button" className="mu-ic mu-plus" aria-haspopup="menu" aria-label={`Plus de choix pour ${titre}`} onClick={menu}>
      <Icone nom="points" />
    </button>
    <button type="button" className="mu-ic mu-poignee" data-poignee="" aria-label={`Déplacer ${titre} (flèches haut et bas)`} title="Glisser pour déplacer" onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}>
      <Icone nom="poignee" />
    </button>
  </span>
)

const tactile = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

type LigneProps = {
  p: Piste
  i: number
  /** Le numéro montré (rang, ou numéro sur l'album). */
  no?: number
  ici?: { album?: string; artiste?: string }
  /** Sans pochette ni colonne d'album : la page d'un album. */
  nue?: boolean
  premier: boolean
  onLire: (i: number) => void
  /** Dans une playlist : la ligne se déplace et se retire. */
  cle?: string
  ordre?: Ordre
}

const Ligne = memo(function Ligne({ p, i, no, ici, nue, premier, onLire, cle, ordre }: LigneProps) {
  const joue = useLecteurPart((e) => e.piste?.id === p.id)
  const enLecture = useLecteurPart((e) => e.piste?.id === p.id && e.enLecture)
  const { ouvrir } = useMenu()
  const choix = useChoixPiste()
  const menu = (e: MouseEvent) => ouvrir(e, { titre: p.titre, sous: p.artiste, image: <Pochette nom={p.album ?? p.titre} image={p.image} taille={96} />, choix: [...choix(p, ici), ...(ordre && cle ? choixOrdre(ordre, cle, p.titre) : [])] })
  const lire = () => (joue ? bascule() : onLire(i))
  return (
    <div
      className={['mu-ligne', joue && 'joue', nue && 'nue'].filter(Boolean).join(' ')}
      role="row"
      aria-rowindex={i + 1}
      aria-label={`${p.titre}, ${p.artiste}`}
      aria-current={joue || undefined}
      data-i={i}
      tabIndex={premier ? 0 : -1}
      onClick={(e) => (tactile() ? lire() : e.currentTarget.focus())}
      onDoubleClick={() => !tactile() && onLire(i)}
      onContextMenu={menu}
    >
      <span className="mu-no" role="gridcell">
        {joue ? <Barres joue={enLecture} /> : <span className="n">{no ?? i + 1}</span>}
        <button type="button" className="mu-ic mu-play" tabIndex={-1} aria-label={joue && enLecture ? 'Pause' : `Lire ${p.titre}`} onClick={(e) => (e.stopPropagation(), lire())} onDoubleClick={(e) => e.stopPropagation()}>
          {joue && enLecture ? <Icone nom="pause" /> : <Lire />}
        </button>
      </span>
      {!nue && <Pochette nom={p.album ?? p.titre} image={p.image} taille={96} classe="mini" />}
      <span className="mu-titre" role="gridcell">
        <b>{p.titre}</b>
        <span>
          <Etiquette q={p.qualite} />
          {nue && <span className="d">{mmss(p.duree)}</span>}
          {/* Sur la page d'un album, l'artiste n'est redit que si c'est un autre (invité, compilation). */}
          {nue && p.artisteId === ici?.artiste ? null : p.artisteId && p.artisteId !== ici?.artiste ? (
            <a href={vers(`artiste:${p.artisteId}`)} tabIndex={-1} onClick={(e) => (tactile() ? e.preventDefault() : e.stopPropagation())}>
              {p.artiste}
            </a>
          ) : (
            <span>{p.artiste}</span>
          )}
        </span>
      </span>
      {!nue && (
        <span className="mu-alb" role="gridcell">
          {p.albumId ? (
            <a href={vers(`album:${p.albumId}`)} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
              {p.album}
            </a>
          ) : (
            p.album
          )}
        </span>
      )}
      <span className="mu-qual" role="gridcell">
        <Etiquette q={p.qualite} />
      </span>
      <Coeur p={p} />
      <span className="mu-duree" role="gridcell">
        {mmss(p.duree)}
      </span>
      {ordre ? (
        <Fin titre={p.titre} menu={menu} />
      ) : (
        <button type="button" className="mu-ic mu-plus" aria-haspopup="menu" aria-label={`Plus de choix pour ${p.titre}`} onClick={menu} onDoubleClick={(e) => e.stopPropagation()}>
          <Icone nom="points" />
        </button>
      )}
    </div>
  )
})

/** Une ligne pas encore lue : la place est gardée, rien ne saute. */
const Attente = ({ nue }: { nue?: boolean }) => (
  <div className={nue ? 'mu-ligne nue attente' : 'mu-ligne attente'} aria-hidden="true">
    <span className="mu-no" />
    {!nue && <span className="mu-pochette mini" />}
    <span className="mu-titre">
      <i style={{ width: '46%' }} />
      <i style={{ width: '28%' }} />
    </span>
  </div>
)

export type Rangee = { type: 'piste'; p: Piste; i: number; no?: number; cle?: string } | { type: 'disque'; n: number } | { type: 'manquant'; m: Manquant & { cat?: number }; cle: string }

type ListeProps = {
  total: number
  /** Ce qui est au rang i (undefined : pas encore lu). */
  at: (i: number) => Rangee | undefined
  onLire: (i: number) => void
  nom: string
  ici?: LigneProps['ici']
  nue?: boolean
  onVoir?: (de: number, a: number) => void
  onPremier?: (i: number) => void
  prise?: MutableRefObject<Prise | null>
  manquant?: (m: Manquant & { cat?: number }, cle: string, premier: boolean) => ReactNode
  /** La liste se réordonne (chaque rangée porte alors une `cle`). */
  ordre?: Ordre
}

type Glisse = { cle: string; de: number; dy: number }
type Tenue = { cle: string; de: number; y0: number; defile0: number; titre: string }

/**
 * Le glissement d'une ligne par sa poignée (souris ou doigt), comme dans la file d'attente.
 * La liste défile près des bords ; Échap ou un appel qui arrive laisse tout en place.
 */
function useGlisser(ordre: Ordre | undefined, total: number, hauteur: number, dire: (titre: string, rang: number) => void) {
  const zone = useZone()
  const [glisse, setGlisse] = useState<Glisse | null>(null)
  const tenue = useRef<Tenue | null>(null)
  const y = useRef(0)
  const cible = glisse ? Math.max(0, Math.min(total - 1, glisse.de + Math.round(glisse.dy / hauteur))) : -1
  const suivre = useCallback(() => {
    const t = tenue.current
    if (t) setGlisse({ cle: t.cle, de: t.de, dy: y.current - t.y0 + ((zone.current?.scrollTop ?? 0) - t.defile0) })
  }, [zone])
  const tenu = glisse !== null
  useEffect(() => {
    if (!tenu) return
    let im = 0
    const pas = () => {
      const z = zone.current
      if (z) {
        const r = z.getBoundingClientRect()
        const [haut, bas] = [y.current - (r.top + 70), y.current - (r.bottom - 70)]
        // Plus le doigt est près du bord, plus ça va vite : 430 titres se traversent en quelques secondes.
        const v = haut < 0 ? Math.max(-26, haut / 3) : bas > 0 ? Math.min(26, bas / 3) : 0
        if (v) {
          const avant = z.scrollTop
          z.scrollTop += v
          if (z.scrollTop !== avant) suivre()
        }
      }
      im = requestAnimationFrame(pas)
    }
    im = requestAnimationFrame(pas)
    const touche = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      tenue.current = null
      setGlisse(null)
    }
    window.addEventListener('keydown', touche, true)
    return () => {
      cancelAnimationFrame(im)
      window.removeEventListener('keydown', touche, true)
    }
  }, [tenu, zone, suivre])
  const lacher = (garde: boolean) => {
    const t = tenue.current
    tenue.current = null
    if (t && garde && ordre && glisse && cible !== glisse.de && ordre.placer(t.cle, cible)) dire(t.titre, cible)
    setGlisse(null)
  }
  const gestes = ordre && {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-poignee]')
      const l = b?.closest<HTMLElement>('[data-cle]')
      if (!b || !l || e.button || tenue.current) return
      e.preventDefault()
      b.setPointerCapture?.(e.pointerId)
      const cle = l.dataset.cle!
      const de = ordre.rang(cle)
      if (de < 0) return
      y.current = e.clientY
      tenue.current = { cle, de, y0: e.clientY, defile0: zone.current?.scrollTop ?? 0, titre: l.dataset.titre ?? '' }
      setGlisse({ cle, de, dy: 0 })
    },
    onPointerMove: (e: PointerEvent) => {
      if (!tenue.current) return
      y.current = e.clientY
      suivre()
    },
    onPointerUp: () => lacher(true),
    onPointerCancel: () => lacher(false),
  }
  /** De combien la ligne `i` s'écarte pendant le geste. */
  const ecart = (i: number, cle: string | undefined) =>
    !glisse ? 0 : cle === glisse.cle ? glisse.dy : i > glisse.de && i <= cible ? -hauteur : i < glisse.de && i >= cible ? hauteur : 0
  return { glisse, gestes, ecart }
}

export function ListePistes({ total, at, onLire, nom, ici, nue, onVoir, onPremier, prise, manquant, ordre }: ListeProps) {
  const tel = useTelephone()
  const interne = useRef<Prise | null>(null)
  const p = prise ?? interne
  const [actif, setActif] = useState(0)
  const boite = useRef<HTMLDivElement>(null)
  const hauteur = tel ? 60 : nue ? 46 : 54
  const [annonce, setAnnonce] = useState('')
  const annoncer = (titre: string, rang: number) => setAnnonce(`${titre}, place ${rang + 1} sur ${total}`)
  const { glisse, gestes, ecart } = useGlisser(ordre, total, hauteur, annoncer)

  // Une ligne déplacée au clavier garde le focus, même si le navigateur l'a perdu en route.
  const aViser = useRef<{ cle: string; quoi: string } | null>(null)
  useEffect(() => {
    const v = aViser.current
    const l = v && [...(boite.current?.querySelectorAll<HTMLElement>('[data-cle]') ?? [])].find((e) => e.dataset.cle === v.cle)
    if (!l) return
    aViser.current = null
    l.querySelector<HTMLElement>(v.quoi)?.focus({ preventScroll: true })
  })
  /** Les touches d'une liste modifiable. Rend vrai si la touche a servi. */
  const toucheOrdre = (e: KeyboardEvent, cible: HTMLElement): boolean => {
    const l = cible.closest<HTMLElement>('[data-cle]')
    if (!ordre || !l) return false
    const poignee = cible.dataset.poignee !== undefined
    const cle = l.dataset.cle!
    const i = ordre.rang(cle)
    const pas = { ArrowUp: -1, ArrowDown: 1 }[e.key]
    if (pas && (poignee || (e.altKey && cible.dataset.i !== undefined))) {
      e.preventDefault()
      const j = i + pas
      if (i < 0 || j < 0 || j >= total) return true
      aViser.current = { cle, quoi: poignee ? '[data-poignee]' : '[data-i]' }
      if (ordre.placer(cle, j)) annoncer(l.dataset.titre ?? '', j)
      setActif(j)
      p.current?.viser(j)
      return true
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && cible.dataset.i !== undefined && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      const suivante = at(i + 1) ?? at(i - 1)
      if (suivante && suivante.type !== 'disque' && suivante.cle) aViser.current = { cle: suivante.cle, quoi: '[data-i]' }
      setActif(Math.min(i, total - 2))
      ordre.retirer(cle, l.dataset.titre ?? '')
      return true
    }
    return false
  }

  const touche = (e: KeyboardEvent) => {
    const cible = e.target as HTMLElement
    if (toucheOrdre(e, cible)) return
    if (cible.dataset.i === undefined || e.metaKey || e.ctrlKey || e.altKey) return
    const i = Number(cible.closest<HTMLElement>('[data-rang]')?.dataset.rang)
    const pas = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -total, End: total }[e.key]
    if (pas !== undefined) {
      e.preventDefault()
      let j = Math.max(0, Math.min(total - 1, i + pas))
      const sens = pas < 0 ? -1 : 1
      while (j > 0 && j < total - 1 && at(j) && at(j)!.type === 'disque') j += sens
      setActif(j)
      p.current?.viser(j)
      // La ligne visée existe après le prochain rendu.
      requestAnimationFrame(() => requestAnimationFrame(() => boite.current?.querySelector<HTMLElement>(`[data-rang="${j}"] [data-i]`)?.focus({ preventScroll: true })))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const r = at(i)
      if (r?.type === 'piste') onLire(r.i)
    }
  }

  return (
    <div ref={boite} className={['mu-liste', nue && 'nue', ordre && 'ordre', glisse && 'tenue'].filter(Boolean).join(' ')} role="grid" aria-label={nom} aria-rowcount={total} onKeyDown={touche} {...gestes}>
      <div className="mu-colonnes" aria-hidden="true">
        <span>N°</span>
        {!nue && <span />}
        <span>Titre</span>
        {!nue && <span>Album</span>}
        <span>Qualité</span>
        <span />
        <span>Durée</span>
        <span />
      </div>
      <Virtuel
        total={total}
        hauteur={hauteur}
        onVoir={onVoir}
        onPremier={onPremier}
        prise={p}
        garder={glisse ? glisse.de : undefined}
        rendre={(i, haut) => {
          const r = at(i)
          const cle = r && r.type !== 'disque' ? r.cle : undefined
          const dy = ecart(i, cle)
          return (
            <div
              key={cle ?? i} data-rang={i} data-cle={cle} data-titre={ordre && r ? (r.type === 'piste' ? r.p.titre : r.type === 'manquant' ? r.m.titre : undefined) : undefined}
              role="presentation" className={glisse && cle === glisse.cle ? 'moi' : undefined} onFocus={() => setActif(i)}
              style={{ height: hauteur, ...(dy ? { transform: `translateY(${dy}px)` } : {}), ...(haut === undefined ? {} : { position: 'absolute', top: haut, left: 0, right: 0 }) }}
            >
              {!r ? (
                <Attente nue={nue} />
              ) : r.type === 'piste' ? (
                <Ligne p={r.p} i={r.i} no={r.no} ici={ici} nue={nue} premier={i === actif || (actif === 0 && r.i === 0)} onLire={onLire} cle={cle} ordre={ordre} />
              ) : r.type === 'disque' ? (
                <div className="mu-disque disp">Disque {r.n}</div>
              ) : (
                manquant?.(r.m, r.cle, i === actif)
              )}
            </div>
          )
        }}
      />
      {ordre && <span className="sr" role="status">{annonce}</span>}
    </div>
  )
}

/** Une liste courte et complète (recherche, plus jouées). */
export function Pistes({ pistes, source, nom, ici, nue }: { pistes: Piste[]; source: Source; nom: string; ici?: LigneProps['ici']; nue?: boolean }) {
  const lire = useCallback((i: number) => jouer(pistes, { index: i, source }), [pistes, source])
  const rangs = useMemo<Rangee[]>(() => pistes.map((p, i) => ({ type: 'piste', p, i })), [pistes])
  return <ListePistes total={rangs.length} at={(i) => rangs[i]} onLire={lire} nom={nom} ici={ici} nue={nue} />
}
