/**
 * Les paroles, par-dessus le vinyle ou le visualiseur.
 * La ligne en cours vient de la position réelle du son : on ne redessine que quand elle change, jamais à chaque image.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from 'react'
import type { Paroles as Texte } from '../../types.ts'
import { useLire } from '../api.ts'
import { Icone } from '../icones.tsx'
import './paroles.css'
import { chercherA, positionVive, useLecteurPart } from './moteur.ts'
import { calme, sansFocus } from './vue.ts'

export type Ligne = { t: number; mot: string }

/** La ligne s'allume un souffle avant d'être chantée : l'œil a le temps d'y arriver. */
const AVANT = 0.15
/** Une intro plus longue que ça a droit à ses trois points. */
const INTRO = 4

/** Les lignes à l'horloge, dans l'ordre, avec un silence au début si la voix se fait attendre. */
export function horloge(p: Texte): Ligne[] {
  if (p.etat !== 'synchro') return []
  const l = p.lignes.filter((x): x is Ligne => typeof x.t === 'number').sort((a, b) => a.t - b.t)
  return l.length && l[0].mot && l[0].t > INTRO ? [{ t: 0, mot: '' }, ...l] : l
}

/** L'indice de la dernière ligne commencée à `s` secondes, ou -1. */
export function ligneA(l: Ligne[], s: number): number {
  let a = 0
  let b = l.length
  while (a < b) {
    const m = (a + b) >> 1
    if (l[m].t <= s + AVANT) a = m + 1
    else b = m
  }
  return a - 1
}

/** La ligne en cours. Le lecteur prévient des sauts et des pauses ; entre deux, un réveil sonne à la ligne suivante. */
function useLigne(l: Ligne[]): number {
  const enLecture = useLecteurPart((e) => e.enLecture)
  const n = useLecteurPart(() => ligneA(l, positionVive()))
  const [, reveil] = useReducer((x: number) => x + 1, 0)
  useEffect(() => {
    if (!enLecture) return
    let h: ReturnType<typeof setTimeout>
    const dormir = () => {
      const s = positionVive()
      if (ligneA(l, s) !== n) return reveil()
      const suite = l[n + 1]
      // Au plus une seconde : le son peut attendre le réseau, l'horloge du téléphone non.
      if (suite) h = setTimeout(dormir, Math.max(30, Math.min(1000, (suite.t - AVANT - s) * 1000 + 10)))
    }
    dormir()
    // De retour d'arrière-plan, sans attendre le prochain réveil.
    const retour = () => {
      if (document.hidden) return
      clearTimeout(h)
      dormir()
    }
    document.addEventListener('visibilitychange', retour)
    return () => {
      clearTimeout(h)
      document.removeEventListener('visibilitychange', retour)
    }
  }, [l, n, enLecture])
  return n
}

export function Paroles({ id }: { id: string }) {
  const { data, erreur, relire } = useLire<Texte>(`paroles/${encodeURIComponent(id)}`)
  const lignes = useMemo(() => (data ? horloge(data) : []), [data])
  const texte = data && (data.etat === 'texte' || data.etat === 'synchro') && data.lignes.some((l) => l.mot)
  return (
    <div className={texte ? 'musl-paroles' : 'musl-paroles court'}>
      {!data ? (
        erreur ? (
          <div className="musl-pmot" role="alert">
            <b>{erreur}</b>
            <button type="button" className="musl-suivre" onClick={relire}>Réessayer</button>
          </div>
        ) : (
          <div className="musl-pmot" role="status">
            <Silence />
            <b>Je cherche les paroles</b>
          </div>
        )
      ) : lignes.length && texte ? (
        <Synchro key={id} lignes={lignes} />
      ) : texte ? (
        <div className="musl-pzone libre" tabIndex={0} role="region" aria-label="Paroles">
          <p className="musl-pnote">Ces paroles ne suivent pas la musique. Fais-les défiler à ton rythme.</p>
          {data.lignes.map((l, i) => <p key={i}>{l.mot || '\u00a0'}</p>)}
        </div>
      ) : (
        <div className="musl-pmot">
          <Note />
          <b>{data.etat === 'instrumentale' ? 'Aucun mot ici, que de la musique.' : 'Pas de paroles pour cette chanson. Fredonne, ça compte.'}</b>
        </div>
      )}
    </div>
  )
}

const Silence = () => <span className="musl-psilence" aria-hidden="true"><i /><i /><i /></span>
/** Deux croches en pixels. */
const Note = () => (
  <svg className="musl-pcroche" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M4 1h7v8h-1v1H7V9H6V8h1V7h3V4H5v6H4v1H1v-1H0V9h1V8h3z" />
  </svg>
)

/** Un doigt qui bouge moins que ça vise une ligne ; plus, il défile. */
const DEFILE = 6

function Synchro({ lignes }: { lignes: Ligne[] }) {
  const n = useLigne(lignes)
  const zone = useRef<HTMLDivElement>(null)
  const [suivi, setSuivi] = useState(true)
  /** La ligne que Tab atteint quand les flèches ont quitté la ligne en cours. */
  const [ancre, setAncre] = useState<number | null>(null)
  const doigt = useRef<number | null>(null)

  const centrer = useCallback((i: number, doux: boolean) => {
    const z = zone.current
    const el = z?.children[Math.max(0, i)] as HTMLElement | undefined
    if (!z || !el) return
    const haut = Math.round(el.offsetTop + el.offsetHeight / 2 - z.clientHeight / 2)
    // Un grand saut se fait d'un coup : pas de paroles qui filent à toute vitesse.
    const loin = Math.abs(haut - z.scrollTop) > z.clientHeight * 1.5
    if (z.scrollTo) z.scrollTo({ top: haut, behavior: doux && !loin && !calme() ? 'smooth' : 'auto' })
    else z.scrollTop = haut
  }, [])

  const premiere = useRef(true)
  useLayoutEffect(() => {
    if (suivi) centrer(n, !premiere.current)
    premiere.current = false
  }, [n, suivi, centrer])
  // L'écran tourne, la police arrive : la ligne reste au centre.
  useEffect(() => {
    const z = zone.current
    if (!suivi || !z || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => centrer(n, false))
    ro.observe(z)
    return () => ro.disconnect()
  }, [n, suivi, centrer])

  const libre = () => setSuivi(false)
  const suivre = () => {
    setAncre(null)
    setSuivi(true)
  }
  const sauter = useCallback((i: number) => {
    chercherA(lignes[i].t)
    setAncre(null)
    setSuivi(true)
  }, [lignes])

  const place = ancre ?? Math.max(0, n)
  const touche = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const vers = { ArrowDown: place + 1, ArrowUp: place - 1, PageDown: place + 5, PageUp: place - 5, Home: 0, End: lignes.length - 1 }[e.key]
    if (vers === undefined) return
    e.preventDefault()
    const i = Math.max(0, Math.min(lignes.length - 1, vers))
    libre()
    setAncre(i)
    ;(zone.current?.children[i] as HTMLElement | undefined)?.focus({ preventScroll: true })
    centrer(i, true)
  }

  return (
    <>
      <div
        ref={zone} className="musl-pzone" role="group" aria-label="Paroles, touche une ligne pour y aller" onKeyDown={touche}
        onWheel={(e) => e.deltaY && libre()}
        onTouchStart={(e) => void (doigt.current = e.touches[0]?.clientY ?? null)}
        onTouchMove={(e) => doigt.current !== null && Math.abs((e.touches[0]?.clientY ?? doigt.current) - doigt.current) > DEFILE && libre()}
      >
        {lignes.map((l, i) => (
          <Rang key={i} i={i} mot={l.mot} ici={i === n} tab={i === place} sauter={sauter} />
        ))}
      </div>
      {!suivi && (
        <button type="button" className="musl-suivre" onMouseDown={sansFocus} onClick={suivre}>
          <Icone nom="micro" />
          Suivre
        </button>
      )}
    </>
  )
}

/** Une ligne ne se redessine que quand elle s'allume ou s'éteint. */
const Rang = memo(function Rang({ i, mot, ici, tab, sauter }: { i: number; mot: string; ici: boolean; tab: boolean; sauter: (i: number) => void }) {
  return (
    <button
      type="button" className={mot ? 'musl-pl' : 'musl-pl vide'} aria-current={ici || undefined} aria-label={mot ? undefined : 'Passage sans paroles'}
      tabIndex={tab ? 0 : -1} onMouseDown={sansFocus} onClick={() => sauter(i)}
    >
      {mot ? <span>{mot}</span> : <Silence />}
    </button>
  )
})
