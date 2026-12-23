/**
 * La main sur le disque : tenir, tourner dans les deux sens, lancer, ou taper pour faire bégayer.
 * Un tour de disque vaut 1,8 s de musique, comme un vrai 33 tours.
 */
import { useEffect, useRef, useState, type PointerEvent as Pointeur, type RefObject } from 'react'
import { begayer, chansonPrete, effacer, lacher, poser, preparer, reveiller, suivre } from './aiguille.ts'
import { glisserA, lireEtat, positionVive, relacher, tenir } from './moteur.ts'
import { TOUR_MS } from './tour.ts'

const TOUR = TOUR_MS / 1000
/** Un toucher plus court et plus immobile que ça est une tape. */
const TAPE_MS = 220
const TAPE_S = 0.03
/** Durée du bégaiement, en secondes. */
export const GLITCH = 0.88
/** Vitesse (secondes de musique par seconde) à partir de laquelle le disque continue sur son élan. */
const ELAN = 2.5
const ELAN_MAX = 14

/** L'écart entre deux angles, par le plus court chemin (-π à π). */
export const ecart = (de: number, vers: number) => {
  const d = (vers - de) % (2 * Math.PI)
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d
}
export const enSecondes = (radians: number) => (radians / (2 * Math.PI)) * TOUR

type Prise = { pointeur: number; angle: number | null; pos: number; depart: number; chemin: number; t0: number; t: number; v: number }

/** `tourner(s)` place le disque comme si la chanson était à `s` secondes. */
export function useMain(zone: RefObject<HTMLElement>, tourner: (s: number) => void) {
  const [tenu, setTenu] = useState(false)
  const [glitch, setGlitch] = useState(false)
  const prise = useRef<Prise | null>(null)
  /** Ce qui continue après la main : élan, bégaiement, reprise du lecteur. */
  const suite = useRef<(() => void) | null>(null)
  /** Où l'aiguille est rendue, au centième (l'état du lecteur, lui, avance par secondes). */
  const rendu = useRef(0)

  const aller = (s: number) => {
    const p = Math.max(0, Math.min(s, lireEtat().duree - 0.5))
    rendu.current = p
    tourner(p)
    glisserA(p)
    return p
  }
  const angle = (e: { clientX: number; clientY: number }) => {
    const r = zone.current!.getBoundingClientRect()
    const x = e.clientX - r.left - r.width / 2
    const y = e.clientY - r.top - r.height / 2
    // Au centre, le moindre pixel ferait un demi-tour.
    return Math.hypot(x, y) < r.width * 0.05 ? null : Math.atan2(y, x)
  }
  const boucle = (pas: (dt: number) => boolean) => {
    let avant = performance.now()
    let id = requestAnimationFrame(function image(t) {
      const dt = Math.min(0.05, Math.max(0, (t - avant) / 1000))
      avant = t
      if (pas(dt)) id = requestAnimationFrame(image)
    })
    suite.current = () => cancelAnimationFrame(id)
  }

  /** Rend la chanson au vrai lecteur ; l'aiguille couvre le temps qu'il reparte. */
  const rendre = (pos: number) => {
    suite.current = null
    setTenu(false)
    setGlitch(false)
    if (!relacher(pos)) return effacer()
    if (!chansonPrete()) return effacer()
    lacher()
    let reste = 1.5
    boucle((dt) => {
      reste -= dt
      const ici = positionVive()
      if (ici <= pos + 0.02 && reste > 0) return true
      suite.current = null
      effacer(reste > 0 ? ici : undefined)
      return false
    })
  }

  const prendre = (e: Pointeur) => {
    if (e.button > 0 || prise.current) return
    e.preventDefault()
    // Rattrapé pendant l'élan ou le bégaiement : on repart d'où le disque est rendu.
    const encore = !!suite.current && tenu
    suite.current?.()
    suite.current = null
    const pos = encore ? rendu.current : positionVive()
    if (!encore && !tenir()) return
    const { piste, duree } = lireEtat()
    void preparer(piste!.id, duree)
    reveiller()
    poser(pos)
    rendu.current = pos
    try {
      zone.current?.setPointerCapture?.(e.pointerId)
    } catch {
      /* le doigt est déjà reparti */
    }
    const t = performance.now()
    prise.current = { pointeur: e.pointerId, angle: angle(e), pos, depart: pos, chemin: 0, t0: t, t, v: 0 }
    setGlitch(false)
    setTenu(true)
    tourner(pos)
  }

  const bouger = (e: Pointeur) => {
    const p = prise.current
    if (!p || e.pointerId !== p.pointeur) return
    const a = angle(e)
    if (a === null) return void (p.angle = null)
    if (p.angle !== null) {
      const d = enSecondes(ecart(p.angle, a))
      const t = performance.now()
      const dt = Math.max(0.004, (t - p.t) / 1000)
      p.v += (d / dt - p.v) * Math.min(1, dt / 0.03)
      p.t = t
      p.chemin += Math.abs(d)
      p.pos = aller(p.pos + d)
      suivre(p.pos)
    }
    p.angle = a
  }

  const laisser = (e: Pointeur) => {
    const p = prise.current
    if (!p || e.pointerId !== p.pointeur) return
    prise.current = null
    reveiller()
    const t = performance.now()
    const joue = lireEtat().enLecture
    if (e.type === 'pointerup' && t - p.t0 < TAPE_MS && p.chemin < TAPE_S && joue) {
      setGlitch(true)
      begayer(GLITCH)
      const debut = p.pos
      let passe = 0
      return boucle((dt) => {
        passe += dt
        // Le disque saute sur place pendant que la chanson bégaie.
        tourner(debut + (passe % 0.11))
        if (passe < GLITCH) return true
        rendre(aller(debut + GLITCH))
        return false
      })
    }
    // Immobile depuis un moment avant de lâcher : aucun élan.
    let v = t - p.t > 80 ? 0 : Math.max(-ELAN_MAX, Math.min(ELAN_MAX, p.v))
    if (Math.abs(v) < ELAN) return rendre(p.pos)
    const but = joue ? 1 : 0
    let pos = p.pos
    boucle((dt) => {
      v = but + (v - but) * Math.exp(-dt / 0.28)
      pos = aller(pos + v * dt)
      suivre(pos)
      if (Math.abs(v - but) > 0.25) return true
      rendre(pos)
      return false
    })
  }

  // La page se ferme pendant qu'on tient le disque : la chanson repart d'où elle est rendue.
  useEffect(
    () => () => {
      const encore = prise.current || suite.current
      prise.current = null
      suite.current?.()
      suite.current = null
      if (!encore) return
      relacher(rendu.current)
      effacer()
    },
    [],
  )

  return {
    tenu,
    glitch,
    gestes: { onPointerDown: prendre, onPointerMove: bouger, onPointerUp: laisser, onPointerCancel: laisser, onLostPointerCapture: laisser },
  }
}
