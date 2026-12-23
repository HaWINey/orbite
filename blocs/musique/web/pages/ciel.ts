/**
 * Le ciel de la planète musicale : la géométrie (pure, testée) et le dessin sur canvas, sans React.
 * Une seule toile est redessinée à chaque image ; l'espace, les orbites et les lunes sont préparés d'avance.
 */
import { readTokens, type Tokens } from '@orbite/core'
import { pochette } from '../api.ts'
import { N as N_DESSIN, dessin } from './dessin.ts'

export type Astre = { id: string; nom: string; image?: string; poids: number }

/* ---------- La géométrie ---------- */

/** Combien de lunes sur chaque orbite, de la plus proche à la plus lointaine. */
export function repartir(n: number): number[] {
  if (n <= 4) return new Array(n).fill(1)
  const places = n <= 12 ? [2, 4, 6] : n <= 24 ? [3, 5, 7, 9] : [3, 6, 8, 10, 13]
  const out: number[] = []
  let reste = n
  for (const p of places) {
    if (reste <= 0) break
    out.push(Math.min(p, reste))
    reste -= p
  }
  if (reste > 0) out[out.length - 1] += reste
  return out
}

/** `a` : rayon de l'orbite, de 0 à 1. `v` : radians par seconde. */
export type Lune = { a: number; r: number; th: number; v: number }
export type Systeme = { W: number; H: number; cx: number; cy: number; /** demi-grand axe */ A: number; /** aplatissement (inclinaison) */ q: number; cos: number; sin: number; /** rayon de la planète */ R: number; orbites: number[]; lunes: Lune[] }

const borne = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
const PRES = 0.12
const GROSSIT = 0.2

/** Place tout le monde dans W × H. Le plan penche pour profiter de l'écran : presque debout sur un téléphone. `poids` va du plus lourd au plus léger. */
export function systeme(poids: number[], W: number, H: number): Systeme {
  const n = poids.length
  const petit = Math.min(W, H)
  const q = W < 620 ? 0.72 : 0.5
  const gros = n <= 6 ? 1.3 : n <= 14 ? 1.12 : 1
  const rMax = borne(petit * 0.074, 23, 50) * gros
  const rMin = borne(petit * 0.034, 12, 22) * gros
  const comptes = repartir(n)
  // Les lunes du bord : la place qu'elles prennent, plus leur cadre.
  const marge = (n ? rMin + (rMax - rMin) * Math.pow(borne(poids[n - comptes[comptes.length - 1]] ?? 0, 0, 1), 0.7) : 0) * (1 + GROSSIT) + 8
  let A = 0
  let penche = 0
  for (let d = 14; d <= 72; d += 2) {
    const t = (d * Math.PI) / 180
    // L'encombrement de la dernière orbite, perspective comprise.
    let [ex, ey] = [0, 0]
    for (let i = 0; i < 48; i++) {
      const [x, z] = [Math.cos((i * Math.PI) / 24), Math.sin((i * Math.PI) / 24)]
      const p = 1 + PRES * z
      ex = Math.max(ex, Math.abs(x * Math.cos(t) + z * q * Math.sin(t)) * p)
      ey = Math.max(ey, Math.abs(z * q * Math.cos(t) - x * Math.sin(t)) * p)
    }
    const a = Math.min((W / 2 - marge) / ex, (H / 2 - marge) / ey)
    if (a > A + 0.5) [A, penche] = [a, t]
  }
  A = Math.max(40, A)
  const orbites = comptes.map((_, i) => (comptes.length === 1 ? 0.7 : 0.46 + (0.54 * i) / (comptes.length - 1)))
  const lunes: Lune[] = []
  comptes.forEach((c, o) => {
    for (let j = 0; j < c; j++) {
      const p = borne(poids[lunes.length] || 0, 0, 1)
      lunes.push({ a: orbites[o], r: rMin + (rMax - rMin) * Math.pow(p, 0.7), th: (j / c) * Math.PI * 2 + o * 2.4 + 0.6, v: 0.07 * Math.pow(orbites[0] / orbites[o], 1.5) })
    }
  })
  return { W, H, cx: W / 2, cy: H / 2, A, q, cos: Math.cos(penche), sin: Math.sin(penche), R: A * (n > 24 ? 0.25 : 0.27), orbites, lunes }
}

export type Place = { x: number; y: number; /** -1 : au fond, 1 : devant */ z: number; r: number }
/** Où est une lune après `t` secondes, le ciel tourné de `d` radians à la main. */
export function placer(s: Systeme, l: Lune, t: number, d: number, out: Place = { x: 0, y: 0, z: 0, r: 0 }): Place {
  const th = l.th + t * l.v + d
  const z = Math.sin(th)
  const p = 1 + PRES * z * l.a
  const x = Math.cos(th) * l.a * s.A * p
  const y = z * s.q * l.a * s.A * p
  out.x = s.cx + x * s.cos + y * s.sin
  out.y = s.cy - x * s.sin + y * s.cos
  out.z = z
  out.r = l.r * (1 + GROSSIT * z)
  return out
}

/** Au moins 44 px sous le doigt. */
const DOIGT = 22
/** La lune sous le doigt : parmi celles à portée, la plus proche ; jamais une lune cachée derrière la planète. */
export function viser(s: Systeme, places: Place[], x: number, y: number): number {
  let mieux = -1
  let min = Infinity
  places.forEach((p, i) => {
    const d = Math.hypot(p.x - x, p.y - y)
    if (d > Math.max(DOIGT, p.r + 4) || d >= min) return
    if (p.z < 0 && Math.hypot(p.x - s.cx, p.y - s.cy) + p.r * 0.5 < s.R) return
    min = d
    mieux = i
  })
  return mieux
}

/* ---------- Les pixels ---------- */

type G = CanvasRenderingContext2D
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const seuil = (x: number, y: number) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16
const toile = (w: number, h = w): [HTMLCanvasElement, G | null] => {
  const cv = document.createElement('canvas')
  cv.width = Math.max(1, Math.round(w))
  cv.height = Math.max(1, Math.round(h))
  return [cv, cv.getContext('2d')]
}
/** Un hasard toujours pareil. */
const hasard = (graine: number) => () => ((graine = (Math.imul(graine, 1664525) + 1013904223) >>> 0), graine / 4294967296)

/** Un relief sur une bande qui se referme sur elle-même (le tour de la planète). */
function relief(graine: number, L: number, H: number, mailles: number[]): Float32Array {
  const out = new Float32Array(L * H)
  let total = 0
  mailles.forEach((m, o) => {
    const h = hasard(graine + o * 977)
    const lignes = m / 2 + 2
    const v = Array.from({ length: m * lignes }, h)
    const force = 1 / (o + 1)
    total += force
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < L; x++) {
        const [fx, fy] = [(x / L) * m, (y / H) * (m / 2)]
        const [ix, iy] = [Math.floor(fx), Math.floor(fy)]
        const lisse = (u: number) => u * u * (3 - 2 * u)
        const [ux, uy] = [lisse(fx - ix), lisse(fy - iy)]
        const a = (i: number, j: number) => v[j * m + (i % m)]
        out[y * L + x] += force * ((a(ix, iy) * (1 - ux) + a(ix + 1, iy) * ux) * (1 - uy) + (a(ix, iy + 1) * (1 - ux) + a(ix + 1, iy + 1) * ux) * uy)
      }
    }
  })
  return out.map((x) => x / total)
}

const TL = 128
const TH = 64
/** La planète : des mers, des îles, des nuages, une nuit avec ses villes. Elle tourne en gros pixels, 12 fois par seconde. */
class Planete {
  cv: HTMLCanvasElement
  private g: G | null
  private im: ImageData | null = null
  private terre = relief(41, TL, TH, [6, 12, 24])
  private ciel = relief(907, TL, TH, [8, 16])
  /** Pour chaque case : longitude, latitude (dans la texture), lumière ; lumière à -2 et moins : hors du disque. */
  private cases: Float32Array
  private rgb: Uint8Array
  /** Le bord du disque : une ligne claire, pour que la face de nuit ne se perde pas dans le ciel. */
  private bord: Uint8Array
  constructor(readonly n: number, k: Tokens) {
    ;[this.cv, this.g] = toile(n)
    this.cases = new Float32Array(n * n * 3)
    this.bord = new Uint8Array(n * n)
    const R = n / 2 - 1
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const [u, v] = [(x + 0.5 - n / 2) / R, (y + 0.5 - n / 2) / R]
        const d = u * u + v * v
        const i = (y * n + x) * 3
        if (d > 1) {
          // Un mince filet d'air autour, du côté du soleil.
          this.cases[i + 2] = Math.sqrt(d) < 1 + 1.1 / R && -u * 0.6 - v * 0.62 > 0.25 ? -2 : -3
          continue
        }
        const w = Math.sqrt(1 - d)
        this.bord[y * n + x] = Math.sqrt(d) > 1 - 1.25 / R ? 1 : 0
        // L'axe penche un peu, comme les orbites.
        const [a, b] = [u * 0.93 + v * 0.37, v * 0.93 - u * 0.37]
        this.cases[i] = (Math.atan2(a, w) / (Math.PI * 2)) * TL + TL
        this.cases[i + 1] = Math.min(TH - 1, (Math.asin(borne(b, -1, 1)) / Math.PI + 0.5) * TH)
        this.cases[i + 2] = -u * 0.6 - v * 0.62 + w * 0.5
      }
    }
    // Les couleurs du thème, lues une fois par le canvas lui-même.
    this.rgb = new Uint8Array(7 * 3)
    const [, g] = toile(7, 1)
    if (!g) return
    ;[k.night, k.deep, k.mid, k.light, k.foam, k.calm, k.sun].forEach((c, i) => {
      g.fillStyle = c
      g.fillRect(i, 0, 1, 1)
    })
    const d = g.getImageData?.(0, 0, 7, 1)?.data
    if (d) for (let i = 0; i < 7; i++) this.rgb.set([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], i * 3)
  }
  dessine(t: number) {
    const { g, n, cases, rgb, bord } = this
    if (!g) return
    this.im ??= g.createImageData(n, n)
    const d = this.im.data
    for (let i = 0; i < n * n; i++) {
      const l = cases[i * 3 + 2]
      let c = -1
      if (l > -2) {
        const [x, y] = [i % n, Math.floor(i / n)]
        const s = seuil(x, y)
        const tx = cases[i * 3]
        const ty = Math.floor(cases[i * 3 + 1])
        const m = ty * TL + (Math.floor(tx + t * 2.2) % TL)
        const h = this.terre[m]
        const nuage = this.ciel[ty * TL + (Math.floor(tx + t * 3.4) % TL)]
        // 0 : nuit, 3 : plein soleil, en trame entre les deux.
        const jour = borne(l * 3.1 + 0.25, 0, 3)
        const cran = Math.min(3, Math.floor(jour) + (jour % 1 > s ? 1 : 0))
        if (nuage > 0.62 && cran > 0) c = cran === 1 ? 2 : cran === 2 ? 3 : 4
        else if (h > 0.55) c = cran === 0 ? ((m * 2654435761) >>> 0) % 11 === 0 ? 6 : 0 : cran === 1 ? 1 : h > 0.66 && cran === 3 ? 6 : 5
        else if (h > 0.525 && cran > 1) c = 3
        else c = cran === 3 ? (l > 0.93 && s > 0.6 ? 3 : 2) : cran === 2 ? 2 : cran
        // La face de nuit : un reste de lumière, et son bord.
        if (c === 0) c = bord[i] ? 2 : s < 0.2 ? 1 : 0
      } else if (l === -2) c = 3
      const o = i * 4
      if (c < 0) d[o + 3] = 0
      else {
        d[o] = rgb[c * 3]
        d[o + 1] = rgb[c * 3 + 1]
        d[o + 2] = rgb[c * 3 + 2]
        d[o + 3] = l === -2 ? 150 : 255
      }
    }
    g.putImageData(this.im, 0, 0)
  }
}

/** Les cases d'un rond en marches : [début, longueur] par rangée. */
const rond = (n: number): Array<[number, number]> =>
  Array.from({ length: n }, (_, y) => {
    const w = Math.round(Math.sqrt(Math.max(0, (n / 2) ** 2 - (y + 0.5 - n / 2) ** 2)) * 2)
    const pair = w % 2 === n % 2 ? w : w - 1
    return [(n - pair) / 2, pair]
  })

/* ---------- Le ciel ---------- */

type Corps = { astre: Astre; image: CanvasImageSource | null; sprite: HTMLCanvasElement; voile: HTMLCanvasElement; dore: boolean }
const CASES = 18

export class Ciel {
  s: Systeme = systeme([], 300, 300)
  places: Place[] = []
  /** Le temps des orbites, et l'angle donné à la main. */
  t = 0
  d = 0
  elan = 0
  choisi = -1
  vise = -1
  joue = -1
  enLecture = false
  private vitesse = 1
  private horloge = 0
  private corps: Corps[] = []
  private ordre: number[] = []
  private astres: Astre[] = []
  private k: Tokens = readTokens()
  private police = ''
  private dpr = 1
  private cellule = 3
  private planete: Planete | null = null
  private imagePlanete = -1
  private devant: { cv: HTMLCanvasElement; x: number; y: number; l: number } | null = null
  private fini = false
  private images = new Map<string, HTMLImageElement>()

  /** `redessine` : appelé quand une image arrive et que rien ne bouge. */
  constructor(private fond: HTMLCanvasElement, private scene: HTMLCanvasElement, private redessine: () => void) {}

  fermer() {
    this.fini = true
  }

  /** À appeler quand la liste, la taille ou le thème change. */
  poser(astres: Astre[], W: number, H: number) {
    if (W < 40 || H < 40) return
    this.k = readTokens()
    this.police = getComputedStyle(document.documentElement).getPropertyValue('--fd').trim()
    this.astres = astres
    this.s = systeme(astres.map((a) => a.poids), W, H)
    this.dpr = Math.min(devicePixelRatio || 1, W < 760 ? 3 : 2)
    this.cellule = W < 620 ? 2 : 3
    this.scene.width = Math.round(W * this.dpr)
    this.scene.height = Math.round(H * this.dpr)
    this.places = this.s.lunes.map((l) => placer(this.s, l, this.t, this.d))
    this.ordre = this.places.map((_, i) => i)
    const cote = this.s.R > 90 ? 4 : 3
    this.planete = new Planete(Math.round((this.s.R * 2) / cote) + 2, this.k)
    this.imagePlanete = -1
    this.espace()
    this.corps = astres.map((a, i) => this.lune(a, this.s.lunes[i].r))
  }

  /** L'espace : la nuit, une nébuleuse en trame, des étoiles et les orbites comme les sillons d'un disque. */
  private espace() {
    const { s, k, cellule: c } = this
    const [L, H] = [Math.ceil(s.W / c), Math.ceil(s.H / c)]
    this.fond.width = L
    this.fond.height = H
    this.fond.style.width = `${L * c}px`
    this.fond.style.height = `${H * c}px`
    const g = this.fond.getContext('2d')
    if (!g) return
    g.fillStyle = k.night
    g.fillRect(0, 0, L, H)
    const brume = relief(5, 128, 64, [5, 10, 20])
    g.fillStyle = k.deep
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < L; x++) {
        // Une traînée dans l'axe des orbites, plus dense vers la planète.
        const [dx, dy] = [(x * c - s.cx) / s.A, (y * c - s.cy) / s.A]
        const travers = Math.abs(dx * s.sin + dy * s.cos)
        const b = brume[Math.floor((y / H) * 63) * 128 + Math.floor((x / L) * 127)]
        if ((b - 0.3) * 1.25 * Math.max(0, 1 - travers * 1.15) > seuil(x, y)) g.fillRect(x, y, 1, 1)
      }
    }
    const h = hasard(20261222)
    for (let i = 0; i < (L * H) / 190; i++) {
      g.globalAlpha = i % 5 ? 0.28 + h() * 0.3 : 0.95
      g.fillStyle = i % 11 ? k.foam : i % 2 ? k.sun : k.light
      const [x, y] = [Math.floor(h() * L), Math.floor(h() * H)]
      g.fillRect(x, y, 1, 1)
      if (i % 60 === 0) {
        g.globalAlpha = 0.45
        g.fillRect(x - 1, y, 3, 1)
        g.fillRect(x, y - 1, 1, 3)
      }
    }
    const trace = (g: G, ox: number, oy: number, devant: boolean) => {
      g.fillStyle = k.light
      s.orbites.forEach((a, o) => {
        const pas = Math.round((a * s.A * 6) / (c * 3))
        const vus = new Set<string>()
        for (let i = 0; i < pas; i++) {
          const p = placer(s, { a, r: 0, th: (i / pas) * Math.PI * 2, v: 0 }, 0, 0)
          if (devant && p.z < 0) continue
          const [x, y] = [Math.floor(p.x / c) - ox, Math.floor(p.y / c) - oy]
          if (vus.has(`${x} ${y}`)) continue
          vus.add(`${x} ${y}`)
          g.globalAlpha = (0.26 + 0.24 * p.z) * (1 - o * 0.06) + 0.1
          g.fillRect(x, y, 1, 1)
        }
      })
      g.globalAlpha = 1
    }
    trace(g, 0, 0, false)
    // Le bout des orbites qui passe devant la planète.
    const x = Math.floor((s.cx - s.R) / c)
    const y = Math.floor((s.cy - s.R) / c)
    const l = Math.ceil((s.R * 2) / c) + 1
    const [cv, gd] = toile(l)
    if (gd) trace(gd, x, y, true)
    this.devant = { cv, x: x * c, y: y * c, l: l * c }
  }

  private lune(astre: Astre, r: number): Corps {
    const cote = Math.ceil(r * 2 * (1 + GROSSIT) * this.dpr)
    const corps: Corps = { astre, image: null, sprite: toile(cote)[0], voile: toile(CASES)[0], dore: false }
    this.peindre(corps)
    const v = corps.voile.getContext('2d')
    if (v) {
      v.fillStyle = this.k.night
      rond(CASES).forEach(([x, w], y) => v.fillRect(x, y, w, 1))
    }
    if (astre.image) {
      const src = pochette(astre.image, cote > 110 ? 300 : 96)
      const pose = (im: HTMLImageElement) => {
        if (this.fini || !this.corps.includes(corps)) return
        corps.image = im
        this.peindre(corps)
        this.redessine()
      }
      const deja = this.images.get(src)
      if (deja) {
        if (deja.complete && deja.naturalWidth) {
          corps.image = deja
          this.peindre(corps)
        } else deja.addEventListener('load', () => pose(deja))
      } else {
        const im = new Image()
        this.images.set(src, im)
        im.addEventListener('load', () => pose(im))
        im.src = src
      }
    }
    return corps
  }

  /** L'image de l'artiste (ou son dessin en pixels) dans un rond en marches, ombré vers le bas. */
  private peindre({ astre, image, sprite }: Corps) {
    const g = sprite.getContext('2d')
    if (!g) return
    const S = sprite.width
    const u = S / CASES
    const cases = rond(CASES)
    const boite = (x: number, y: number, w: number) => {
      const [a, b] = [Math.round(x * u), Math.round(y * u)]
      g.fillRect(a, b, Math.round((x + w) * u) - a, Math.round((y + 1) * u) - b)
    }
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.globalCompositeOperation = 'source-over'
    g.clearRect(0, 0, S, S)
    g.fillStyle = this.k.deep
    cases.forEach(([x, w], y) => boite(x, y, w))
    g.globalCompositeOperation = 'source-atop'
    if (image) {
      const { naturalWidth: w, naturalHeight: h } = image as HTMLImageElement
      const c = Math.min(w, h)
      g.drawImage(image, (w - c) / 2, (h - c) / 4, c, c, 0, 0, S, S)
    } else if (typeof Path2D !== 'undefined') {
      g.save()
      g.scale(S / N_DESSIN, S / N_DESSIN)
      const css = getComputedStyle(document.documentElement)
      for (const t of dessin(astre.nom)) {
        g.fillStyle = css.getPropertyValue(`--${t.c}`).trim()
        g.fill(new Path2D(t.d))
      }
      g.restore()
    }
    // L'ombre, puis un liseré clair.
    for (let y = 0; y < CASES; y++) {
      const [x0, w] = cases[y]
      for (let x = x0; x < x0 + w; x++) {
        const o = (x + y) / (CASES * 2) - 0.56
        g.fillStyle = this.k.night
        g.globalAlpha = 0.42
        if (o * 3.2 > seuil(x, y)) boite(x, y, 1)
        const bord = x === x0 || x === x0 + w - 1 || !cases[y - 1] || !cases[y + 1] || x < cases[y - 1][0] || x >= cases[y - 1][0] + cases[y - 1][1] || x < cases[y + 1][0] || x >= cases[y + 1][0] + cases[y + 1][1]
        if (!bord) continue
        g.globalAlpha = 1
        g.fillStyle = x + y > CASES * 1.15 ? this.k.mid : this.k.foam
        boite(x, y, 1)
      }
    }
    g.globalAlpha = 1
  }

  /** Avance de `dt` secondes et dessine. dt = 0 : une image fixe. */
  dessiner(dt: number) {
    const g = this.scene.getContext('2d')
    const { s, k, planete } = this
    if (!g || !planete) return
    // Une lune choisie ou visée : le ciel ralentit pour qu'on ait le temps.
    this.vitesse += ((this.choisi >= 0 || this.vise >= 0 ? 0.18 : 1) - this.vitesse) * Math.min(1, dt * 3)
    this.t += dt * this.vitesse
    this.horloge += dt
    this.d += this.elan * dt
    this.elan *= Math.exp(-dt * 2.2)
    const h = this.horloge

    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    g.clearRect(0, 0, s.W, s.H)
    // Quelques étoiles qui clignent.
    for (let i = 0; i < 14; i++) {
      const f = Math.sin(h * (0.7 + (i % 5) * 0.23) + i * 2.1)
      if (f < 0.3) continue
      g.globalAlpha = f > 0.8 ? 1 : 0.5
      g.fillStyle = k.foam
      const c = this.cellule
      g.fillRect(Math.floor((((i * 0.618 + 0.07) % 1) * s.W) / c) * c, Math.floor((((i * 0.381 + 0.13) % 1) * s.H) / c) * c, c, c)
    }
    g.globalAlpha = 1

    for (let i = 0; i < this.places.length; i++) placer(s, s.lunes[i], this.t, this.d, this.places[i])
    this.ordre.sort((a, b) => this.places[a].z - this.places[b].z)
    let i = 0
    for (; i < this.ordre.length && this.places[this.ordre[i]].z < 0; i++) this.corpsA(g, this.ordre[i], h)

    const tour = Math.floor(h * 12)
    if (tour !== this.imagePlanete) {
      this.imagePlanete = tour
      planete.dessine(tour / 12)
    }
    g.imageSmoothingEnabled = false
    const cote = (s.R * 2 * planete.n) / (planete.n - 2)
    g.drawImage(planete.cv, s.cx - cote / 2, s.cy - cote / 2, cote, cote)
    if (this.devant) {
      g.save()
      g.beginPath()
      g.arc(s.cx, s.cy, s.R, 0, Math.PI * 2)
      g.clip()
      g.drawImage(this.devant.cv, this.devant.x, this.devant.y, this.devant.l, this.devant.l)
      g.restore()
    }
    g.imageSmoothingEnabled = true

    if (this.joue >= 0) this.signal(g, h)
    const devant: number[] = []
    for (; i < this.ordre.length; i++) {
      const j = this.ordre[i]
      if (j === this.joue || j === this.vise || j === this.choisi) devant.push(j)
      else this.corpsA(g, j, h)
    }
    // Celles qui comptent ne se font pas cacher par une voisine.
    for (const j of devant) this.corpsA(g, j, h)

    // Les noms par-dessus tout.
    const noms = new Set<number>()
    if (this.places.length <= 6) this.places.forEach((_, j) => noms.add(j))
    for (const j of [this.joue, this.vise, this.choisi]) if (j >= 0) noms.add(j)
    noms.forEach((j) => this.nom(g, j))
  }

  private corpsA(g: G, i: number, h: number) {
    const p = this.places[i]
    const c = this.corps[i]
    if (!c) return
    if (i === this.joue) this.halo(g, p, h)
    g.drawImage(c.sprite, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2)
    // Loin derrière : la nuit la voile.
    const voile = i === this.choisi || i === this.vise || i === this.joue ? 0 : (1 - p.z) * 0.29
    if (voile > 0.02) {
      g.imageSmoothingEnabled = false
      g.globalAlpha = voile
      g.drawImage(c.voile, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2)
      g.globalAlpha = 1
      g.imageSmoothingEnabled = true
    }
    if (i === this.choisi || i === this.vise) this.cadre(g, p, h, i === this.choisi)
  }

  /** L'artiste qui joue : une couronne de pixels qui bat. */
  private halo(g: G, p: Place, h: number) {
    const c = Math.max(3, Math.round(p.r / 7))
    g.fillStyle = this.k.calm
    for (let j = 0; j < 16; j++) {
      const a = (j / 16) * Math.PI * 2 + h * 0.35
      const bat = this.enLecture ? Math.max(0, Math.sin(h * 5 + j * 2.4)) * 5 : 0
      const r = p.r + c + 1 + bat
      g.fillRect(Math.round(p.x + Math.cos(a) * r - c / 2), Math.round(p.y + Math.sin(a) * r - c / 2), c, c)
    }
  }

  /** La musique voyage de la lune à la planète. */
  private signal(g: G, h: number) {
    const p = this.places[this.joue]
    const { s, k } = this
    const [dx, dy] = [s.cx - p.x, s.cy - p.y]
    const l = Math.hypot(dx, dy)
    const [de, a] = [p.r + 10, l - s.R - 4]
    if (a - de < 8) return
    const c = this.cellule
    g.fillStyle = k.calm
    for (let x = de + (this.enLecture ? (h * 26) % 12 : 0); x < a; x += 12) {
      const f = (x - de) / (a - de)
      const vague = Math.sin(x * 0.16 + h * 2) * 4 * Math.sin(f * Math.PI)
      g.globalAlpha = 0.3 + 0.7 * Math.sin(f * Math.PI)
      g.fillRect(Math.round((p.x + (dx / l) * x - (dy / l) * vague) / c) * c, Math.round((p.y + (dy / l) * x + (dx / l) * vague) / c) * c, c, c)
    }
    g.globalAlpha = 1
  }

  /** Quatre coins, comme un viseur. */
  private cadre(g: G, p: Place, h: number, plein: boolean) {
    const r = Math.round(p.r + 7 + (plein ? Math.round(Math.sin(h * 3)) : 0))
    const [x, y] = [Math.round(p.x), Math.round(p.y)]
    const l = Math.max(7, Math.round(p.r * 0.42))
    g.fillStyle = this.k.foam
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        g.fillRect(sx < 0 ? x - r : x + r - l, sy < 0 ? y - r : y + r - 3, l, 3)
        g.fillRect(sx < 0 ? x - r : x + r - 3, sy < 0 ? y - r : y + r - l, 3, l)
      }
    }
  }

  private nom(g: G, i: number) {
    const p = this.places[i]
    const { s, k } = this
    if (!p || !this.astres[i]) return
    const fort = i === this.choisi || i === this.vise || i === this.joue
    if (!fort && p.z < -0.3) return
    let t = this.astres[i].nom
    const corps = fort ? 12 : 11
    g.font = [corps + 'px', this.police].join(' ')
    while (t.length > 4 && g.measureText(t).width > Math.min(190, s.W * 0.5)) t = `${t.slice(0, -2).trimEnd()}…`
    const w = Math.ceil(g.measureText(t).width) + 12
    const x = Math.round(borne(p.x - w / 2, 4, s.W - w - 4))
    const sous = p.y + p.r + 12
    const y = Math.round(sous + 20 > s.H - 2 ? p.y - p.r - 32 : sous)
    g.fillStyle = i === this.joue ? k.calm : fort ? k.foam : k.night
    g.fillRect(x, y, w, 19)
    g.fillStyle = fort ? k.night : k.foam
    g.textBaseline = 'middle'
    g.fillText(t, x + 6, y + 10)
  }

  /** La lune sous ce point, ou -1. */
  sous(x: number, y: number) {
    return viser(this.s, this.places, x, y)
  }
  /** Le doigt pousse le ciel : les lunes de devant le suivent. */
  pousser(dx: number, dy: number, dt: number) {
    const a = -(dx * this.s.cos - dy * this.s.sin) / (this.s.A * 0.75)
    this.d += a
    if (dt > 0) this.elan = borne(this.elan * 0.5 + (a / dt) * 0.5, -4, 4)
  }
}
