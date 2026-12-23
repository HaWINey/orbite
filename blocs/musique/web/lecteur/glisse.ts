/** Glisser le doigt sur la page de lecture ou la bande du bas : vers la gauche, la prochaine chanson ; vers la droite, celle d'avant. */
import { useRef, type RefObject, type TouchEvent } from 'react'
import { avant, lireEtat, suivant } from './moteur.ts'

/** Assez long pour ne pas partir par accident, assez court pour le pouce. */
export const GLISSE = 60
/** Un petit coup sec suffit : moins long, mais vite (en px par ms) au moment de lâcher. */
const COUP = 24
const COUP_V = 0.25
/** Le doigt choisit son sens après quelques pixels : de côté, ou de haut en bas (la page défile). */
const SEUIL = 8
/** Le bord de l'écran appartient au retour de l'iPhone. */
const BORD = 24
/** Le temps, en ms, pour que les pochettes finissent leur course. */
const COURSE = 300
/** Ces endroits ont déjà leur propre geste. */
const A_EUX = 'input, .musl-prise, .musl-poignee'

type Geste = { x: number; y: number; sens: 0 | 1 | -1; base: number; der: number; t: number; v: number }

/** `tapis` : ce qui suit le doigt, par la variable --dx (sans passer par React, pour rester fluide). */
export function useGlisse(tapis?: RefObject<HTMLElement>) {
  const geste = useRef<Geste | null>(null)

  /** Où est rendue la pochette du centre : rattrapée en pleine course, elle repart de là. */
  const ici = () => {
    const el = tapis?.current?.querySelector('.musl-seule')?.parentElement
    if (!el || typeof DOMMatrix === 'undefined') return 0
    return new DOMMatrix(getComputedStyle(el).transform).m41
  }
  const tirer = (dx: number) => {
    const el = tapis?.current
    if (!el) return
    const { file, index } = lireEtat()
    // Rien de ce côté : ça résiste.
    const x = file[index + (dx < 0 ? 1 : -1)] ? dx : dx / 3
    el.classList.add('tire')
    el.style.setProperty('--dx', `${x}px`)
  }
  /** Les pochettes finissent leur course à la vitesse du doigt. `change` : -1 vers la gauche, 1 vers la droite, 0 on revient. */
  const lacher = (dx: number, v: number, change: number) => {
    const el = tapis?.current
    if (!el) return
    const reste = change ? Math.max(1, el.clientWidth - Math.abs(dx)) : Math.max(1, Math.abs(dx))
    const pente = Math.max(0.8, Math.min(4, (Math.max(0, v * (change || -Math.sign(dx))) * COURSE) / reste))
    el.style.setProperty('--course', `cubic-bezier(.25, ${(pente / 4).toFixed(2)}, .35, 1)`)
    el.classList.remove('tire')
    el.style.setProperty('--dx', '0px')
  }

  return {
    onTouchStart: (e: TouchEvent) => {
      const t = e.touches[0]
      if (geste.current?.sens === 1) lacher(geste.current.base + geste.current.der - geste.current.x, 0, 0)
      const pris = e.touches.length !== 1 || t.clientX < BORD || t.clientX > innerWidth - BORD || (e.target as Element).closest(A_EUX)
      geste.current = pris ? null : { x: t.clientX, y: t.clientY, sens: 0, base: 0, der: t.clientX, t: performance.now(), v: 0 }
    },
    onTouchMove: (e: TouchEvent) => {
      const g = geste.current
      const t = e.touches[0]
      if (!g || !t || g.sens < 0) return
      const dx = t.clientX - g.x
      const dy = t.clientY - g.y
      if (!g.sens) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SEUIL) return
        if (Math.abs(dx) <= Math.abs(dy)) return void (g.sens = -1)
        g.sens = 1
        // Sans le petit saut du seuil.
        g.base = ici() - dx
      }
      const m = performance.now()
      const dt = Math.max(1, m - g.t)
      g.v += ((t.clientX - g.der) / dt - g.v) * Math.min(1, dt / 40)
      g.der = t.clientX
      g.t = m
      tirer(g.base + dx)
    },
    onTouchEnd: () => {
      const g = geste.current
      geste.current = null
      if (!g || g.sens !== 1) return
      const dx = g.der - g.x
      // Immobile avant de lâcher : plus d'élan.
      const v = performance.now() - g.t > 80 ? 0 : g.v
      const coup = Math.abs(dx) >= COUP && Math.abs(v) > COUP_V
      // Un coup dans l'autre sens annule.
      const change = Math.sign(v) === -Math.sign(dx) && Math.abs(v) > COUP_V ? 0 : coup || Math.abs(dx) >= GLISSE ? Math.sign(dx) : 0
      const { file, index } = lireEtat()
      lacher(g.base + dx, v, file[index - change] ? change : 0)
      if (change < 0) suivant()
      else if (change > 0) avant()
    },
    onTouchCancel: () => {
      const g = geste.current
      geste.current = null
      if (g?.sens === 1) lacher(g.base + g.der - g.x, 0, 0)
    },
  }
}
