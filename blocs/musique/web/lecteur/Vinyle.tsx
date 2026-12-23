/**
 * La platine : un disque en pixels dont la pochette tourne au centre (33 tours), un bras qui se pose, avance et se lève.
 * Les bords en escalier ne bougent pas ; seuls l'étiquette et les reflets tournent, donc rien ne scintille.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import { readTokens, usePhase, type Tokens } from '@orbite/core'
import { preparer } from './aiguille.ts'
import { useMain } from './main.ts'
import { useLecteurPart } from './moteur.ts'
import './platine.css'
import { Pochette, type PochetteProps } from './Pochette.tsx'
import { TOUR_MS } from './tour.ts'
import { calme, useEnVue } from './vue.ts'

/** Le temps d'enlever un disque et de poser l'autre. */
const CHANGE_MS = 480

/** Un cercle en escalier, en pourcentages, pour clip-path. n = pixels de large. */
export function cerclePixels(n: number): string {
  const r = n / 2
  const pts: Array<[number, number]> = []
  // Quart en haut à droite, puis les trois autres par symétrie.
  const quart: Array<[number, number]> = []
  let avant = -1
  for (let y = 0; y < r; y++) {
    const dy = r - y - 0.5
    const x = Math.round(Math.sqrt(Math.max(0, r * r - dy * dy)))
    if (x === avant) continue
    if (avant >= 0) quart.push([avant, r - y])
    quart.push([x, r - y])
    avant = x
  }
  const q2 = [...quart].reverse()
  pts.push(...quart.map(([x, y]): [number, number] => [r + x, r - y]))
  pts.push(...q2.map(([x, y]): [number, number] => [r + x, r + y]))
  pts.push(...quart.map(([x, y]): [number, number] => [r - x, r + y]))
  pts.push(...q2.map(([x, y]): [number, number] => [r - x, r - y]))
  return `polygon(${pts.map(([x, y]) => `${((x / n) * 100).toFixed(2)}% ${((y / n) * 100).toFixed(2)}%`).join(',')})`
}
const ROND = cerclePixels(64)
const ROND_FIN = cerclePixels(24)

/** Le disque : sillons, plages entre les chansons, reflet en éventail tramé. */
function dessinerDisque(cv: HTMLCanvasElement, k: Tokens) {
  const g = cv.getContext('2d')
  if (!g) return
  const N = cv.width
  const c = N / 2
  g.clearRect(0, 0, N, N)
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = x + 0.5 - c
      const dy = y + 0.5 - c
      const d = Math.hypot(dx, dy)
      if (d > c) continue
      const f = d / c
      g.globalAlpha = 1
      g.fillStyle = k.night
      g.fillRect(x, y, 1, 1)
      if (d > c - 1.1) {
        g.globalAlpha = 0.45
        g.fillStyle = k.foam
        g.fillRect(x, y, 1, 1)
        continue
      }
      const plage = f > 0.94 || f < 0.5 || Math.abs(f - 0.63) < 0.012 || Math.abs(f - 0.79) < 0.012
      const sillon = !plage && Math.round(d) % 3 === 0
      const ang = Math.atan2(dy, dx)
      // Deux éventails de lumière, en haut à gauche et en bas à droite.
      const e = Math.min(Math.abs(ang + 2.25), Math.abs(ang - 0.89))
      const lueur = e < 0.1 ? 0.42 : e < 0.24 ? 0.24 : e < 0.42 ? 0.12 : 0
      const a = (sillon ? 0.13 : 0) + (plage ? lueur * 0.35 : ((x + y) & 1) === 0 || e < 0.1 ? lueur : 0)
      if (a) {
        g.globalAlpha = a
        g.fillStyle = lueur && !sillon ? k.light : k.foam
        g.fillRect(x, y, 1, 1)
      }
    }
  g.globalAlpha = 1
}

/** Fait tourner les « .musl-tourne » d'un disque à 33 tours ; il prend et perd sa vitesse au lieu de partir ou de figer d'un coup. */
type Tourner = (s: number) => void
/** `tenu` : la main mène, par `tourner` (en secondes de musique). */
function useRotation(tourne: boolean, vue: boolean, tenu = false, tourner?: MutableRefObject<Tourner>) {
  const ref = useRef<HTMLSpanElement>(null)
  const anims = useRef<Animation[]>([])
  useEffect(() => {
    if (!ref.current?.animate || calme()) return
    const l = [...ref.current.querySelectorAll('.musl-tourne')].map((el) => {
      const a = el.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: TOUR_MS, iterations: Infinity })
      a.playbackRate = 0
      return a
    })
    anims.current = l
    if (tourner) {
      // L'angle où le disque était quand la main l'a pris, et la seconde qui va avec.
      let prise: { s: number; a: number } | null = null
      tourner.current = (s) => {
        if (l[0].playState !== 'paused' || !prise) {
          l.forEach((a) => a.pause())
          prise = { s, a: Number(l[0].currentTime ?? 0) }
        }
        const t = prise.a + (s - prise.s) * 1000
        l.forEach((a) => (a.currentTime = ((t % TOUR_MS) + TOUR_MS) % TOUR_MS))
      }
    }
    return () => l.forEach((a) => a.cancel())
  }, [])
  useEffect(() => {
    const l = anims.current
    if (!l.length) return
    if (tenu) return l.forEach((a) => (a.pause(), (a.playbackRate = tourne ? 1 : 0)))
    if (!vue) return l.forEach((a) => a.pause())
    l.forEach((a) => a.play())
    const de = l[0].playbackRate
    const vers = tourne ? 1 : 0
    const duree = tourne ? 700 : 1300
    let id = 0
    let t0 = 0
    const pas = (t: number) => {
      t0 ||= t
      const f = Math.min(1, (t - t0) / duree)
      const v = de + (vers - de) * (1 - (1 - f) * (1 - f))
      l.forEach((a) => (a.playbackRate = v))
      if (f < 1) id = requestAnimationFrame(pas)
      else if (!vers) l.forEach((a) => a.pause())
    }
    id = requestAnimationFrame(pas)
    return () => cancelAnimationFrame(id)
  }, [tourne, vue, tenu])
  return ref
}

type Etiquette = Pick<PochetteProps, 'id' | 'src' | 'nom'>

function Disque({ pochette, tourne, vue, etat, petit, tenu, tourner }: { pochette: Etiquette; tourne: boolean; vue: boolean; etat: 'entre' | 'sort' | 'glitch' | ''; petit?: boolean; tenu?: boolean; tourner?: MutableRefObject<Tourner> }) {
  const phase = usePhase()
  const cv = useRef<HTMLCanvasElement>(null)
  const rot = useRotation(tourne, vue, tenu, tourner)
  useEffect(() => {
    if (cv.current) dessinerDisque(cv.current, readTokens())
  }, [phase])
  const n = petit ? 44 : 156
  return (
    <span className={`musl-disque ${etat}`} ref={rot}>
      <canvas ref={cv} width={n} height={n} aria-hidden="true" />
      {!petit && <span className="musl-tourne musl-lueurs" />}
      <span className="musl-etiquette" style={{ clipPath: petit ? ROND_FIN : ROND }}>
        <span className="musl-tourne"><Pochette {...pochette} taille={petit ? 96 : 800} /></span>
      </span>
      <span className="musl-trou" style={{ clipPath: ROND_FIN }} />
    </span>
  )
}

/* Géométrie du bras, en centièmes de la platine : pivot (88, 15), longueur 50, disque de rayon 38 centré en (43, 50). */
const DEBUT = 13.5
const FIN = 31.5
const REPOS = -3
/** L'angle du bras selon l'avancement (0 à 1). */
export const angleBras = (f: number) => DEBUT + (FIN - DEBUT) * Math.max(0, Math.min(1, f))

function Bras({ angle, leve }: { angle: number; leve: boolean }) {
  return (
    <>
      <svg className="musl-socle" viewBox="0 0 100 100" shapeRendering="crispEdges" aria-hidden="true">
        <path d="M84 8h8v1h2v2h1v8h-1v2h-2v1h-8v-1h-2v-2h-1v-8h1V9h2z" />
        <path className="clair" d="M85 11h6v1h1v6h-1v1h-6v-1h-1v-6h1z" />
        <path d="M87 46h1v4h4v-4h1v6h-6z" />
      </svg>
      <svg className={`musl-bras${leve ? ' leve' : ''}`} style={{ '--angle': `${angle.toFixed(2)}deg` } as CSSProperties} viewBox="0 0 100 100" shapeRendering="geometricPrecision" aria-hidden="true">
        <path className="fonce" d="M85.5 3.5h5v6h-5z" />
        <path className="tube" d="M87 9h2v44h-2z" />
        <path className="fonce" d="M86 13h4v4h-4z" />
        <path className="fonce" d="M85.7 53h4.6v8.5h-4.6z" />
        <path className="tube" d="M86.6 54.2h1v5h-1z" />
        <path className="pointe" d="M87.2 61.5h1.6v2.5h-1.6z" />
      </svg>
    </>
  )
}

/** Le disque en cours, et celui qu'on enlève pendant le changement. */
function useDisques(cle: string, pochette: Etiquette) {
  const [d, setD] = useState<{ cle: string; pochette: Etiquette; sortant?: { cle: string; pochette: Etiquette }; change: boolean }>({ cle, pochette, change: false })
  let vu = d
  if (d.cle !== cle) {
    // La fin d'un extrait vers la vraie chanson ou la chanson suivante : même geste.
    vu = { cle, pochette, sortant: { cle: d.cle, pochette: d.pochette }, change: true }
    setD(vu)
  }
  useEffect(() => {
    if (!d.change) return
    const h = setTimeout(() => setD((x) => ({ ...x, sortant: undefined, change: false })), CHANGE_MS)
    return () => clearTimeout(h)
  }, [d.cle, d.change])
  return vu
}

export function Platine({ cle, pochette, enLecture, fraction }: { cle: string; pochette: Etiquette; enLecture: boolean; fraction: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const vue = useEnVue(ref)
  const { sortant, change } = useDisques(cle, pochette)
  const rien = !cle
  // L'extrait ne se scratche pas ; `cle` est alors « x… » et la piste, celle qu'il interrompt.
  const id = useLecteurPart((e) => (e.extrait ? '' : (e.piste?.id ?? '')))
  const duree = useLecteurPart((e) => e.duree)
  const scratch = !rien && !change && id === cle
  const zone = useRef<HTMLSpanElement>(null)
  const tourner = useRef<Tourner>(() => {})
  const { tenu, glitch, gestes } = useMain(zone, useCallback((s) => tourner.current(s), []))
  // À la souris, la chanson se décode d'avance ; au doigt, au premier toucher (données cellulaires).
  useEffect(() => {
    if (!scratch || !enLecture || !vue || typeof matchMedia !== 'function' || !matchMedia('(hover: hover)').matches) return
    const h = setTimeout(() => void preparer(id, duree), 2500)
    return () => clearTimeout(h)
  }, [scratch, enLecture, vue, id, duree])
  const pose = enLecture && !change && !rien
  // En pause, le bras se lève et recule un peu ; sans disque ou pendant le changement, il retourne à son support.
  const angle = rien || change ? REPOS : pose ? angleBras(fraction) : angleBras(fraction) - 2.5
  return (
    <span className="musl-platine" ref={ref}>
      <span className="musl-plateau" style={{ clipPath: ROND }} />
      <span className="musl-axe" />
      {sortant?.cle && <Disque key={sortant.cle} pochette={sortant.pochette} tourne={false} vue={vue} etat="sort" />}
      {!rien && <Disque key={cle} pochette={pochette} tourne={enLecture} vue={vue} etat={change ? 'entre' : glitch ? 'glitch' : ''} tenu={tenu} tourner={tourner} />}
      {scratch && (
        // Dans le bouton qui change de vue : ce qui se passe sur le disque reste au disque.
        <span ref={zone} className={`musl-prise${tenu ? ' tenu' : ''}`} title="Attrape le disque : tourne pour scratcher, tape pour un glitch" onClick={(e) => (e.preventDefault(), e.stopPropagation())} {...gestes} />
      )}
      <Bras angle={angle} leve={!pose} />
      <span className="musl-reglages">
        <i className={enLecture ? 'on' : ''} />
        33
      </span>
    </span>
  )
}

/** Le petit disque du mini-lecteur. */
export function PetitVinyle({ cle, pochette, enLecture }: { cle: string; pochette: Etiquette; enLecture: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const vue = useEnVue(ref)
  return (
    <span className="musl-petit" ref={ref}>
      <Disque key={cle} pochette={pochette} tourne={enLecture} vue={vue} etat="" petit />
    </span>
  )
}
