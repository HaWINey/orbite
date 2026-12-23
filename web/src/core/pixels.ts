/**
 * Dessins en pixels (port de maquettes/lagon.html et phone.html) : vagues, marée, jauges d'eau, hublot, bateau.
 * Toutes les couleurs viennent des jetons du thème : quand le moment de la journée change, les dessins suivent.
 */
import { useEffect, useRef } from 'react'
import { tokensVersion } from './phase.ts'
import type { Phase } from './time.ts'
import { PHASES } from './time.ts'

export type Tokens = {
  deep: string; mid: string; light: string; foam: string; sky: string; sky2: string; night: string; sun: string
  rim: string; rim2: string; ink: string; ink2: string; ink3: string; line: string; caution: string; fault: string
  calm: string; ground: string; flag: string; panel: string
}

const NAMES: Record<keyof Tokens, string> = {
  deep: '--deep', mid: '--mid', light: '--light', foam: '--foam', sky: '--sky', sky2: '--sky-2', night: '--night',
  sun: '--sun', rim: '--rim', rim2: '--rim-2', ink: '--ink', ink2: '--ink-2', ink3: '--ink-3', line: '--line',
  caution: '--caution', fault: '--fault', calm: '--calm', ground: '--ground', flag: '--flag', panel: '--panel',
}

let cache: { v: number; k: Tokens } | null = null

/** Lit les jetons CSS (mis en cache tant que le moment de la journée ne change pas). */
export function readTokens(el: Element = document.documentElement): Tokens {
  const v = tokensVersion()
  if (cache && cache.v === v) return cache.k
  const cs = getComputedStyle(el)
  const k = {} as Tokens
  for (const [key, name] of Object.entries(NAMES)) k[key as keyof Tokens] = cs.getPropertyValue(name).trim()
  cache = { v, k }
  return k
}

type G = CanvasRenderingContext2D
export const px = (g: G, x: number, y: number, c: string, w = 1, h = 1) => {
  g.fillStyle = c
  g.fillRect(x | 0, y | 0, w, h)
}
/** Trame un pixel sur deux, comme le Mac. */
export const dither = (x: number, y: number) => ((x + y) & 1) === 0

function ctx(cv: HTMLCanvasElement): G | null {
  const g = cv.getContext('2d') as G | null
  if (g) g.clearRect(0, 0, cv.width, cv.height)
  return g
}

/** Bande de vagues : houle du large, vague avant, écume. */
export function drawWaves(cv: HTMLCanvasElement, t: number, k: Tokens): void {
  const g = ctx(cv)
  if (!g) return
  const W = cv.width, H = cv.height
  for (let x = 0; x < W; x++) {
    const a = Math.round(H * 0.42 + Math.sin(x * 0.16 + t * 1.4) * 1.4 + Math.sin(x * 0.05 - t * 0.7) * 1.1)
    const b = Math.round(H * 0.22 + Math.sin(x * 0.11 - t * 0.9 + 2) * 1.2)
    for (let y = 0; y < H; y++) {
      if (y >= b && y < a) {
        px(g, x, y, y === b ? k.light : dither(x, y) ? k.mid : k.light)
        continue
      }
      if (y < a) continue
      const d = y - a
      const c = d === 0 ? k.foam : d < 2 ? k.light : d < 4 ? (dither(x, y) ? k.light : k.mid) : d < 6 ? k.mid : dither(x, y) && d < 7 ? k.mid : k.deep
      px(g, x, y, c)
    }
    if ((x * 7919 + Math.floor(t * 3)) % 97 === 0) px(g, x, a + 3, k.foam)
  }
}

export type TideOptions = {
  /** Ligne de marée haute (ex. 12 cœurs). */
  cap: number
  /** Valeur du haut du dessin (défaut : 16). */
  max?: number
  /** Indice du début d'un épisode élevé : pointillé vertical. */
  onsetIndex?: number
  /** Au-dessus de ce seuil, la crête devient « à surveiller » (défaut : 8). */
  hot?: number
}

/** La marée : une série (ex. la charge sur 24 h) dessinée en eau qui bouge, avec une bouée à « maintenant ». */
export function drawTide(cv: HTMLCanvasElement, t: number, k: Tokens, load: number[], o: TideOptions): void {
  const g = ctx(cv)
  if (!g || load.length === 0) return
  const W = cv.width, H = cv.height, max = o.max ?? 16, hot = o.hot ?? 8
  const lv = (v: number) => H - 2 - (Math.min(v, max) / max) * (H - 5)
  const at = (f: number) => {
    const x = f * (load.length - 1), i = Math.floor(x), r = x - i
    return load[i] * (1 - r) + load[Math.min(i + 1, load.length - 1)] * r
  }
  const cap = Math.round(lv(o.cap))
  for (let x = 0; x < W; x += 3) px(g, x, cap, k.ink3)
  for (let x = 0; x < W; x++) {
    const v = at(W > 1 ? x / (W - 1) : 1)
    const top = Math.round(lv(v) + Math.sin(t * 2.2 + x * 0.42) * 0.7)
    for (let y = top; y < H; y++) {
      const d = y - top
      const c = d === 0 ? (v >= hot ? k.caution : k.foam) : d < 2 ? k.light : d < 5 ? (dither(x, y) ? k.light : k.mid) : d < 9 ? k.mid : dither(x, y) ? k.mid : k.deep
      px(g, x, y, c)
    }
  }
  if (o.onsetIndex !== undefined && load.length > 1) {
    const ox = Math.round((o.onsetIndex / (load.length - 1)) * (W - 1))
    for (let y = 2; y < H - 2; y += 2) px(g, ox, y, k.caution)
  }
  const bx = W - 3
  const by = Math.round(lv(load[load.length - 1]) + Math.sin(t * 2.2 + bx * 0.42) * 0.7) - 3 + Math.round(Math.sin(t * 3) * 0.6)
  px(g, bx, by, k.caution, 2, 2)
  px(g, bx, by + 2, k.fault, 2, 1)
}

/** Jauge remplie d'eau (0 à 100). */
export function drawMeter(cv: HTMLCanvasElement, t: number, k: Tokens, pct: number, tone?: 'bad' | 'warn'): void {
  const g = ctx(cv)
  if (!g) return
  const W = cv.width, H = cv.height, p = Math.max(0, Math.min(100, pct)) / 100
  px(g, 0, 0, k.line, W, H)
  for (let x = 0; x < W; x++) {
    if (x / W >= p) break
    for (let y = 0; y < H; y++) {
      const crest = Math.round(Math.sin(t * 3 + x * 0.5) * 0.5)
      if (tone) px(g, x, y, y <= crest ? k.panel : tone === 'bad' ? k.fault : k.caution)
      else px(g, x, y, y <= crest ? k.light : dither(x, y) ? k.mid : k.deep)
    }
  }
}

function line(g: G, x0: number, y0: number, x1: number, y1: number, c: string, w: number) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1)
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  let e = dx + dy
  for (;;) {
    px(g, x0 - (w > 1 ? 1 : 0), y0 - (w > 1 ? 1 : 0), c, w, w)
    if (x0 === x1 && y0 === y1) break
    const e2 = 2 * e
    if (e2 >= dy) { e += dy; x0 += sx }
    if (e2 <= dx) { e += dx; y0 += sy }
  }
}

/**
 * Horloge hublot : anneau à rivets, ciel selon le moment (jour, coucher, nuit étoilée), soleil ou lune sur son arc,
 * mer animée, aiguilles à l'heure du Québec. `frozen` : le moment est figé, le soleil se place à l'heure du moment.
 */
export function drawPorthole(
  cv: HTMLCanvasElement, t: number, k: Tokens, now: { h: number; m: number; s: number }, phase: Phase, frozen = false,
): void {
  const g = ctx(cv)
  if (!g) return
  const S = cv.width, c = S / 2, R = S / 2 - 1, small = S < 48
  const day = phase === 'matin' || phase === 'midi' || phase === 'aprem'
  const dusk = phase === 'aube' || phase === 'crepuscule'
  const skyTop = day ? k.sky : dusk ? k.sky2 : k.night
  const skyLow = day ? k.sky2 : dusk ? k.sky : k.night
  const ri = R - (small ? 3 : 6), horizon = c + (small ? 2 : 5)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c)
    if (d > R) continue
    if (d > ri) {
      const ang = Math.atan2(y - c, x - c)
      const riv = !small && Math.abs((((ang + Math.PI) / (Math.PI / 4)) % 1) - 0.5) < 0.07 && d > ri + 2 && d < R - 1.5
      px(g, x, y, riv ? k.rim2 : d > R - 1.2 || d < ri + 1 ? k.rim : dither(x, y) ? k.rim : k.rim2)
      continue
    }
    if (y < horizon) {
      px(g, x, y, y < horizon - ri * 0.5 ? skyTop : dither(x, y) ? skyTop : skyLow)
      if (!day && !dusk && (x * 31 + y * 17) % 53 === 0) px(g, x, y, k.foam)
      continue
    }
    const wv = horizon + Math.round(Math.sin(x * 0.35 + t * 2) * (small ? 0.4 : 1)), dd = y - wv
    px(g, x, y, y < wv ? skyLow : dd === 0 ? k.foam : dd < 2 ? k.light : dd < 5 ? (dither(x, y) ? k.light : k.mid) : dither(x, y) ? k.mid : k.deep)
  }
  if (!small) {
    const hf = frozen ? PHASES.find((p) => p.key === phase)!.at : now.h + now.m / 60
    const kk = day || dusk ? (hf - 6) / 13 : ((hf + 24 - 19) % 24) / 11
    const a = Math.PI * (1 - Math.max(0, Math.min(1, kk)))
    const sx = c + Math.cos(a) * ri * 0.62, sy = horizon - Math.sin(a) * ri * 0.62 - 2, r = 4
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (x * x + y * y > r * r) continue
      if (!(day || dusk) && (x + 1.5) * (x + 1.5) + y * y <= r * r * 0.7) continue
      px(g, sx + x, sy + y, day || dusk ? k.sun : k.foam)
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6, r1 = ri - (small ? 1 : 2), big = i % 3 === 0
    px(g, c + Math.sin(a) * r1 - (big ? 1 : 0), c - Math.cos(a) * r1 - (big ? 1 : 0), k.foam, big ? 2 : 1, big ? 2 : 1)
  }
  const ha = (((now.h % 12) + now.m / 60) * Math.PI) / 6, ma = ((now.m + now.s / 60) * Math.PI) / 30, sa = (now.s * Math.PI) / 30
  line(g, c, c, c + Math.sin(ha) * ri * 0.5, c - Math.cos(ha) * ri * 0.5, k.night, small ? 2 : 3)
  line(g, c, c, c + Math.sin(ma) * ri * 0.78, c - Math.cos(ma) * ri * 0.78, k.night, small ? 1 : 2)
  line(g, c, c, c + Math.sin(ha) * ri * 0.5, c - Math.cos(ha) * ri * 0.5, k.foam, 1)
  line(g, c, c, c + Math.sin(ma) * ri * 0.78, c - Math.cos(ma) * ri * 0.78, k.foam, 1)
  if (!small) px(g, c + Math.sin(sa) * (ri - 4) - 1, c - Math.cos(sa) * (ri - 4) - 1, k.caution, 2, 2)
  px(g, c - 1, c - 1, k.rim, 2, 2)
}

/* ---------- Boucles d'animation partagées : 12 images/s au plus (eau, horloge) ou fluide ; figées si prefers-reduced-motion ---------- */

type Drawer = (t: number) => void
type LoopDeps = {
  raf: (f: (ts: number) => void) => number
  caf: (id: number) => void
  reduced: () => boolean
  every?: (f: () => void, ms: number) => unknown
  clear?: (id: unknown) => void
  /** Temps minimum entre deux images, en ms (0 : à la vitesse de l'écran). */
  pas?: number
}

export const FRAME_MS = 83

export function createLoop(deps: LoopDeps) {
  const drawers = new Set<Drawer>()
  const pas = deps.pas ?? FRAME_MS
  let raf = 0
  let last = -Infinity
  let timer: unknown = null
  const frame = (ts: number) => {
    if (ts - last >= pas) {
      last = ts
      for (const d of drawers) d(ts / 1000)
    }
    raf = drawers.size ? deps.raf(frame) : 0
  }
  const start = () => {
    if (deps.reduced()) {
      // Aucun mouvement : t reste à 0 ; on redessine chaque seconde pour l'heure (aiguilles).
      if (timer === null) timer = (deps.every ?? setInterval)(() => drawers.forEach((d) => d(0)), 1000)
    } else if (!raf) raf = deps.raf(frame)
  }
  const stop = () => {
    if (raf) deps.caf(raf)
    raf = 0
    if (timer !== null) (deps.clear ?? ((id: unknown) => clearInterval(id as number)))(timer)
    timer = null
  }
  return {
    add(d: Drawer): () => void {
      drawers.add(d)
      if (deps.reduced()) d(0)
      start()
      return () => {
        drawers.delete(d)
        if (!drawers.size) stop()
      }
    },
  }
}

const reducedQuery = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const shared = new Map<boolean, ReturnType<typeof createLoop>>()
function loop(fluide: boolean) {
  let l = shared.get(fluide)
  if (!l) shared.set(fluide, (l = createLoop({
    pas: fluide ? 0 : FRAME_MS,
    raf: (f) => requestAnimationFrame(f),
    caf: (id) => cancelAnimationFrame(id),
    reduced: reducedQuery,
  })))
  return l
}

/** Appelle draw(t) au rythme de la boucle partagée (12 i/s, ou à la vitesse de l'écran si `fluide` ; figée si l'appareil demande moins de mouvement). */
export function useCanvasLoop(draw: (t: number) => void, fluide = false): void {
  const ref = useRef(draw)
  ref.current = draw
  useEffect(() => loop(fluide).add((t) => ref.current(t)), [fluide])
}
