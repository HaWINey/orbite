/**
 * Le visualiseur : le spectre calculé d'avance, lu à la position exacte de l'audio.
 * Des colonnes d'eau en gros pixels devant le soleil (ou la lune), une crête d'écume qui retombe, et leur reflet dans la mer.
 */
import { useEffect, useRef } from 'react'
import { readTokens, usePhase, type Tokens } from '@orbite/core'
import { positionVive } from './moteur.ts'
import { hauteurs, type EtatOnde } from './onde.ts'
import { calme, useBoucle, useEnVue } from './vue.ts'

export const BANDES = 24
type G = CanvasRenderingContext2D

/** Trame de Bayer 4 × 4 : un dégradé avec deux couleurs seulement. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const trame = (x: number, y: number, f: number) => f * 16 > BAYER[(y & 3) * 4 + (x & 3)] + 0.5
const rect = (g: G, c: string, x: number, y: number, w: number, h: number) => {
  g.fillStyle = c
  g.fillRect(x, y, w, h)
}

/** Hauteurs lissées et crêtes d'une image à l'autre. */
export class Barres {
  h: Float32Array
  crete: Float32Array
  private tient: Float32Array
  constructor(public n: number) {
    this.h = new Float32Array(n)
    this.crete = new Float32Array(n)
    this.tient = new Float32Array(n)
  }
  /** Monte tout de suite, redescend doucement ; la crête tient un moment puis tombe. Rend vrai tant que ça bouge. */
  avance(cible: ArrayLike<number>, dt: number): boolean {
    let bouge = false
    for (let i = 0; i < this.n; i++) {
      const c = cible[i] ?? 0
      this.h[i] = Math.max(c, this.h[i] - dt * 2.4)
      if (this.h[i] >= this.crete[i]) {
        this.crete[i] = this.h[i]
        this.tient[i] = 0.28
      } else if ((this.tient[i] -= dt) < 0) this.crete[i] = Math.max(this.h[i], this.crete[i] - dt * 0.55)
      if (this.h[i] > c + 0.004 || this.crete[i] > this.h[i] + 0.004) bouge = true
    }
    return bouge
  }
}

/** Une houle lente et basse : la mer au repos, pas le son. */
export function houle(sortie: Float32Array, t: number, force = 1): Float32Array {
  for (let i = 0; i < sortie.length; i++) sortie[i] = force * (0.07 + 0.035 * Math.sin(t * 1.3 + i * 0.55) + 0.02 * Math.sin(t * 0.7 - i * 0.3))
  return sortie
}

/** Le décor (ciel, astre, mer), redessiné seulement quand le thème ou la taille change. */
function decor(W: number, H: number, k: Tokens, nuit: boolean): HTMLCanvasElement {
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const g = cv.getContext('2d')
  if (!g) return cv
  const hz = horizon(H)
  for (let y = 0; y < hz; y++) for (let x = 0; x < W; x++) rect(g, trame(x, y, Math.pow(y / hz, 1.4)) ? k.sky2 : k.sky, x, y, 1, 1)
  if (nuit) {
    // Toujours les mêmes étoiles, éparpillées (un simple pas régulier les alignerait).
    let s = 20261221
    const sort = (n: number) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), Math.floor((s / 4294967296) * n))
    for (let i = 0; i < (W * H) / 260; i++) {
      const x = sort(W)
      const y = sort(Math.round(hz * 0.85))
      g.globalAlpha = i % 4 ? 0.4 : 0.9
      rect(g, k.foam, x, y, 1, 1)
    }
    g.globalAlpha = 1
  }
  for (let y = hz; y < H; y++) for (let x = 0; x < W; x++) rect(g, trame(x, y, (y - hz) / (H - hz)) ? k.deep : k.mid, x, y, 1, 1)
  return cv
}
const horizon = (H: number) => Math.round(H * 0.74)

/** L'astre : un disque en pixels, fendu vers le bas comme un coucher de soleil, qui gonfle avec les basses. */
function astre(g: G, W: number, H: number, k: Tokens, nuit: boolean, basses: number) {
  const hz = horizon(H)
  const r = W * (0.235 + basses * 0.035)
  const cx = W / 2
  const cy = hz - W * 0.27
  const c = nuit ? k.foam : k.sun
  for (let dy = -Math.floor(r); dy <= r; dy++) {
    const y = Math.round(cy + dy)
    if (y >= hz) break
    const f = dy / r
    if (f > (nuit ? 0.45 : 0.08) && Math.floor(dy - r * 0.08) % 8 < 1 + Math.floor(f * 4)) continue
    const w = Math.floor(Math.sqrt(r * r - dy * dy))
    rect(g, c, Math.round(cx - w), y, w * 2, 1)
  }
  if (nuit) {
    g.globalAlpha = 0.35
    for (const [x, y, s] of [[-0.4, -0.3, 0.16], [0.25, -0.45, 0.1], [0.3, 0.1, 0.2], [-0.15, 0.2, 0.09]]) {
      const cote = Math.max(2, Math.round(r * s))
      rect(g, k.mid, Math.round(cx + r * x), Math.round(cy + r * y), cote * 2, cote)
      rect(g, k.mid, Math.round(cx + r * x) + 1, Math.round(cy + r * y) - 1, cote * 2 - 2, cote + 2)
    }
    g.globalAlpha = 1
  }
}

/** Où vont les colonnes. */
function mesures(W: number, H: number, n: number) {
  const pas = Math.floor((W - 4) / n)
  const large = pas - Math.max(1, Math.round(pas / 4))
  return { pas, large, x0: Math.round((W - pas * n + (pas - large)) / 2), haut: horizon(H) - Math.round(H * 0.1) }
}

/** Toutes les colonnes à pleine hauteur, peintes une fois : à chaque image, on n'en copie que le bas. */
function colonnes(W: number, H: number, n: number, k: Tokens): HTMLCanvasElement {
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const g = cv.getContext('2d')
  if (!g) return cv
  const hz = horizon(H)
  const { pas, large, x0, haut } = mesures(W, H, n)
  for (let i = 0; i < n; i++)
    for (let y = 0; y < haut; y++) {
      const f = y / haut
      const yy = hz - 1 - y
      for (let x = x0 + i * pas; x < x0 + i * pas + large; x++) rect(g, f > 0.45 ? (trame(x, yy, (f - 0.45) * 2) ? k.light : k.mid) : trame(x, yy, f * 2.2) ? k.mid : k.deep, x, yy, 1, 1)
    }
  return cv
}

export function dessiner(cv: HTMLCanvasElement, fond: HTMLCanvasElement, cols: HTMLCanvasElement, b: Barres, k: Tokens, nuit: boolean, t: number) {
  const g = cv.getContext('2d')
  if (!g) return
  const W = cv.width
  const H = cv.height
  const hz = horizon(H)
  g.drawImage(fond, 0, 0)
  astre(g, W, H, k, nuit, (b.h[0] + b.h[1] + b.h[2]) / 3)
  const { pas, large, x0, haut } = mesures(W, H, b.n)
  for (let i = 0; i < b.n; i++) {
    const x = x0 + i * pas
    const h = Math.max(1, Math.round(b.h[i] * haut))
    if (h > 3) g.drawImage(cols, x, hz - h + 3, large, h - 3, x, hz - h + 3, large, h - 3)
    if (h > 1) rect(g, k.light, x, hz - h + 1, large, Math.min(2, h - 1))
    rect(g, k.foam, x, hz - h, large, 1)
    const cy = hz - 2 - Math.round(b.crete[i] * haut)
    if (b.crete[i] > b.h[i] + 0.012) rect(g, nuit ? k.foam : k.ink, x, cy, large, 1)
    // Le reflet : plus court, une ligne sur deux, qui ondule.
    const rh = Math.min(H - hz - 1, Math.round(h * 0.38))
    for (let y = 1; y < rh; y += 2) {
      const d = Math.round(Math.sin(y * 0.7 + t * 2.2 + i * 0.2) * (0.6 + y * 0.05))
      g.globalAlpha = 0.75 * (1 - y / rh)
      rect(g, y < 4 ? k.foam : k.light, x + d, hz + y, large, 1)
    }
    g.globalAlpha = 1
  }
  for (let x = 0; x < W; x++) if ((x + Math.floor(t * 4)) % 7 !== 0) rect(g, k.foam, x, hz, 1, 1)
}

/** Commun aux deux tailles : la cible à chaque image, la mise au repos en pause, le dessin fixe si on demande le calme. */
function useBarres(n: number, onde: EtatOnde, enLecture: boolean, dessine: (b: Barres, t: number) => void, cle: unknown) {
  const cv = useRef<HTMLCanvasElement>(null)
  const vue = useEnVue(cv)
  const b = useRef<Barres>()
  b.current ??= new Barres(n)
  const plein = useRef(new Float32Array(BANDES))
  const cible = useRef(new Float32Array(n))
  const vise = (t: number, joue: boolean) => {
    const c = cible.current
    if (onde.etat !== 'prete' || !joue) return houle(c, t, joue ? 1 : 0.6)
    hauteurs(onde.onde, positionVive(), plein.current)
    if (n === BANDES) c.set(plein.current)
    else for (let i = 0; i < n; i++) c[i] = Math.max(plein.current[i * 2], plein.current[i * 2 + 1])
    return c
  }
  const immobile = calme()
  useBoucle(vue && enLecture && !immobile, (dt, t) => {
    b.current!.avance(vise(t, true), dt)
    dessine(b.current!, t)
  })
  // En pause : les colonnes retombent, puis la boucle s'arrête.
  useBoucle(vue && !enLecture && !immobile, (dt, t) => {
    const bouge = b.current!.avance(vise(0, false), dt)
    dessine(b.current!, bouge ? t : 0)
    return bouge
  })
  useEffect(() => {
    if (!immobile && enLecture) return
    if (immobile) b.current!.avance(vise(0, enLecture), 1)
    dessine(b.current!, 0)
  }, [immobile, onde.etat, enLecture, cle])
  return cv
}

const estNuit = (p: string) => p === 'soir' || p === 'nuit'

export function Visualiseur({ onde, enLecture, extrait }: { onde: EtatOnde; enLecture: boolean; extrait: boolean }) {
  const phase = usePhase()
  const nuit = estNuit(document.documentElement.dataset.phase ?? String(phase))
  const fond = useRef<{ cle: string; k: Tokens; cv: HTMLCanvasElement; cols: HTMLCanvasElement }>()
  const cv = useBarres(BANDES, onde, enLecture, (b, t) => {
    const c = cv.current
    if (!c) return
    const l = c.clientWidth
    const cote = Math.max(108, Math.round(l / (l > 440 ? 4 : 3)))
    if (l && c.width !== cote) c.width = c.height = cote
    const k = readTokens()
    const cle = `${c.width}`
    if (fond.current?.cle !== cle || fond.current.k !== k) fond.current = { cle, k, cv: decor(c.width, c.height, k, nuit), cols: colonnes(c.width, c.height, BANDES, k) }
    dessiner(c, fond.current.cv, fond.current.cols, b, k, nuit, t)
  }, phase)
  const note = extrait ? 'Extrait : le spectre viendra avec la vraie chanson' : onde.etat === 'calcul' ? 'J’analyse le son…' : onde.etat === 'absente' ? 'Pas de spectre pour cette chanson' : ''
  return (
    <span className="musl-visu">
      <canvas ref={cv} width={150} height={150} aria-hidden="true" />
      {note && <span className="musl-note">{note}</span>}
    </span>
  )
}

/** Douze petites barres pour le mini-lecteur. */
export function MiniVisu({ onde, enLecture }: { onde: EtatOnde; enLecture: boolean }) {
  const phase = usePhase()
  const cv = useBarres(12, onde, enLecture, (b) => {
    const g = cv.current?.getContext('2d')
    if (!g) return
    const k = readTokens()
    g.clearRect(0, 0, 35, 16)
    for (let i = 0; i < 12; i++) {
      const h = Math.max(1, Math.round(b.h[i] * 15))
      rect(g, k.mid, i * 3, 16 - h, 2, h)
      if (h > 5) rect(g, k.deep, i * 3, 16 - Math.round(h / 2), 2, Math.round(h / 2))
      rect(g, k.ink, i * 3, Math.max(0, 15 - Math.round(b.crete[i] * 15)), 2, 1)
    }
  }, phase)
  return <canvas ref={cv} className="musl-minivisu" width={35} height={16} aria-hidden="true" />
}
