/**
 * « Claude réfléchit » : une petite mer, et quelqu'un qui la traverse. Chaque traversée pige dans un sac mélangé, commun
 * à toute la page : tout le monde passe avant qu'un personnage revienne, et deux sessions n'ont pas le même en même temps.
 * Ajouter un personnage : une entrée dans TRAVERSEES (dessins de 7 pixels de haut au plus, l'eau est à y = 0).
 */
import { dither, type Tokens } from './pixels.ts'

type G = CanvasRenderingContext2D
type Couleur = keyof Tokens
/** Les lettres des dessins : seulement des jetons du thème. */
const ENCRE: Record<string, Couleur> = { f: 'foam', r: 'flag', s: 'sun', i: 'ink', g: 'ink3', m: 'mid', l: 'light', d: 'deep', c: 'calm', o: 'caution' }

/** Ce qu'un personnage reçoit pour se dessiner. x = 0 à sa gauche, y = 0 à la surface (négatif : au-dessus). */
export type Scene = {
  /** Secondes depuis le début de la traversée. */
  t: number
  /** Le grand dessin (conversation) a de la place pour les sauts ; le petit (tuiles) non. */
  grand: boolean
  /** Pose un dessin ; y est la ligne de la dernière rangée. */
  pose(dessin: string[], x: number, y?: number): void
  point(x: number, y: number, c: Couleur, w?: number, h?: number): void
}

export type Traversee = {
  nom: string
  largeur: number
  /** Pixels par seconde. */
  vitesse: number
  /** Le tangage sur les vagues (défaut 0.6). */
  roulis?: number
  /** Une bosse dans l'eau qui avance avec lui : hauteur en pixels, à la position x. */
  houle?: { x: number; large: number; haut: number }
  /** Derrière l'eau : ce qui plonge ou dépasse à moitié. */
  sous?(s: Scene): void
  /** Devant l'eau. */
  sur?(s: Scene): void
}

const VOILIER = ['..l....', '..ll...', '..lll..', '..i....', 'rrrrrrr', '.rrrrr.']
const SURFEUR = [
  ['...ss..', '.s.rr.s', '..srrs.', '...ii..', '..i..i.', 'ooooooo'],
  ['...ss..', '...rr..', '.ssrrss', '...ii..', '..i..i.', 'ooooooo'],
]
const KAYAK = [
  ['....ss..r.', '....cc.i.r', '....cci...', '...ici....', '.oioooooo.', 'r.ooooooo.'],
  ['....ss....', '....cc....', 'r..iccii.r', '.ii.cc..i.', '.oooooooo.', '..ooooooo.'],
  ['r...ss....', 'ri..cc....', '..i.cc....', '...iici...', '.oooooioo.', '..oooooor.'],
  ['....ss....', '....cc....', 'r.iicci..r', '.i..cc.ii.', '.oooooooo.', '..ooooooo.'],
]
const VITE = ['....ss...', '...grr...', 'rrrrrrrff', '.rrrrrff.']
const SKIEUR = ['.ss..', '.cc.i', '.ccii', '.i...', 'ii.r.', 'rrrr.']
const REMORQUEUR = ['..ii.....', '..rr.fff.', '..rr.fdf.', '.ffffffff', 'rrrrrrrrr', 'grrrrrrg.']
const BARGE = ['.oo.cc.rr', '.oo.cc.rr', 'ggggggggg', '.ggggggg.']
const BALEINE = ['...mmmmmm..', '..mmmmmmmmm', '.mmmmmmmimm', 'mmmmmmmmmmm', 'mmmffffffff']
const QUEUE = ['m.m', 'mmm', '.m.', '.m.']
const DAUPHIN = [
  ['....gg.', '..ggggg', '.gggg..', 'ggg....', 'g......'],
  ['...g....', '.gggggg.', 'gggffggg', 'g.......'],
  ['g......', 'ggg....', '.gggg..', '..ggggg', '....gg.'],
]
const SOUSMARIN = ['....ii...', '....i....', '...sss...', '.sssssss.', 'ssdsdsdss', '.sssssss.']
const CANARD = ['..ss.', '..sio', 's.ss.', 'sssss', '.sss.']
const CANETON = ['.s.', 'sso', 'ss.']
const TETE = ['.ccc.', 'ccic.', '.cccc', '.cc..', '.cc..', '.cc..', '.cc..']
const BOSSE = ['.ccc.', 'ccccc', 'ccccc']
const AILERON = ['..g.', '.gg.', 'gggg']
const NAGEUR = [
  ['...ss', 's..ss', '.sss.'],
  ['...ss', '.s.ss', 'ssss.'],
]
const CANOT = ['.s..s..s...', '.r..o..c...', 'orroorroorr', '.rrrrrrrrr.']
const PIEUVRE = ['.rrr.', 'rfrfr', 'ririr', 'rrrrr', 'r.r.r']

const alterne = (t: number, parSeconde: number, n: number) => Math.floor(t * parSeconde) % n
/** Des gouttes qui partent vers l'arrière et retombent. */
function embruns(s: Scene, x: number, n: number, force: number) {
  for (let i = 0; i < n; i++) {
    const v = (s.t * 2.6 + i / n) % 1
    s.point(x - v * force, -Math.sin(v * Math.PI) * (1.5 + (i % 3)) , i % 2 ? 'light' : 'foam')
  }
}
/** Des ronds de fumée (ou d'air) qui montent. */
function bouffees(s: Scene, x: number, y: number, c: Couleur) {
  for (let i = 0; i < 3; i++) {
    const v = (s.t * 0.7 + i / 3) % 1
    const w = v > 0.5 ? 2 : 1
    s.point(x - v * 7, y - v * 4, c, w, w)
  }
}

export const TRAVERSEES: Traversee[] = [
  { nom: 'voilier', largeur: 7, vitesse: 9, sur: (s) => s.pose(VOILIER, 0, 0) },
  {
    nom: 'surfeur', largeur: 13, vitesse: 15, roulis: 0.3, houle: { x: 3, large: 9, haut: 2.6 },
    sur(s) {
      s.pose(SURFEUR[alterne(s.t, 2.5, 2)], 4, -0.5)
      embruns(s, 4, 4, 5)
    },
  },
  {
    nom: 'kayakeur', largeur: 10, vitesse: 10,
    sur(s) {
      const k = alterne(s.t, 6, 4)
      s.pose(KAYAK[k], 0, 0)
      if (k === 0) s.point(10, -1, 'foam')
      if (k === 2) s.point(0, -1, 'foam')
    },
  },
  {
    nom: 'speedboat et skieur', largeur: 29, vitesse: 30, roulis: 1,
    sur(s) {
      const saut = Math.max(0, Math.sin(s.t * 2.6)) * (s.grand ? 2.4 : 0.8)
      for (let x = 5; x < 20; x++) s.point(x, -3 - saut * (1 - (x - 5) / 15), 'ink3', 1, 0.34)
      s.pose(SKIEUR, 0, -saut)
      if (saut < 0.5) embruns(s, 0, 3, 4)
      s.pose(VITE, 20, -0.4)
      embruns(s, 20, 6, 9)
    },
  },
  {
    nom: 'remorqueur et sa barge', largeur: 24, vitesse: 6, roulis: 0.4,
    sur(s) {
      s.pose(BARGE, 0, 0)
      for (let x = 9; x < 15; x++) s.point(x, -1.3 + Math.sin(((x - 9) / 5) * Math.PI) * 0.7, 'ink', 1, 0.34)
      s.pose(REMORQUEUR, 15, 0)
      bouffees(s, 17, -6, 'ink3')
    },
  },
  {
    nom: 'baleine', largeur: 15, vitesse: 8, roulis: 0.3,
    sous(s) {
      const monte = Math.sin(s.t * 1.1) * 1.2
      s.pose(BALEINE, 3, 1.2 - monte)
      s.pose(QUEUE, 0, 1 + Math.sin(s.t * 3) * 1.2)
      if (Math.sin(s.t * 1.1) > 0.1) {
        const y = -2 - monte
        for (let i = 0; i < 5; i++) {
          const v = (s.t * 1.5 + i / 5) % 1
          s.point(9 + (i % 2 ? 1 : -1) * v * 2.4, y - Math.sin(v * Math.PI) * 4.5, i % 2 ? 'light' : 'ink3')
        }
      }
    },
  },
  {
    nom: 'dauphins', largeur: 22, vitesse: 17, roulis: 0,
    sous(s) {
      for (const [x, retard] of [[14, 0], [0, 0.42]] as const) {
        const v = (s.t * 0.85 + retard) % 1
        const haut = Math.sin(v * Math.PI * 2) * (s.grand ? 8 : 5) // sous l'eau la moitié du temps
        s.pose(DAUPHIN[v < 0.17 ? 0 : v < 0.33 ? 1 : 2], x, 4 - haut)
        if (Math.abs(v - 0.5) < 0.07) for (const e of [-1, 2, 5]) s.point(x + e + 2, -1 - (e === 2 ? 1.5 : 0), 'foam')
      }
    },
  },
  {
    nom: 'sous-marin', largeur: 10, vitesse: 8, roulis: 0.2,
    sous(s) {
      const plonge = Math.max(0, Math.sin(s.t * 1.2)) * 4
      s.pose(SOUSMARIN, 0, 1 + plonge)
      if (plonge > 2) bouffees(s, 1, 0, 'foam')
    },
  },
  {
    nom: 'cane et ses canetons', largeur: 21, vitesse: 7,
    sur(s) {
      s.pose(CANARD, 16, 0)
      for (let i = 0; i < 3; i++) s.pose(CANETON, 11 - i * 5, Math.sin(s.t * 5 + i * 1.7) * 0.5)
    },
  },
  {
    nom: 'Memphré, le monstre du lac', largeur: 23, vitesse: 9, roulis: 0,
    sous(s) {
      for (let i = 0; i < 3; i++) s.pose(BOSSE, i * 6, 1 + Math.sin(s.t * 3.4 + i * 1.3) * 1.4)
      s.pose(TETE, 18, 1 + Math.sin(s.t * 1.7) * 0.8)
    },
  },
  {
    nom: 'nageur et requin', largeur: 18, vitesse: 11, roulis: 0.3,
    sous: (s) => s.pose(AILERON, Math.sin(s.t * 1.6) * 2.5, 0.6),
    sur(s) {
      s.pose(NAGEUR[alterne(s.t, 7, 2)], 13, 0)
      embruns(s, 13, 4, 3)
    },
  },
  {
    nom: 'chasse-galerie', largeur: 17, vitesse: 13, roulis: 0,
    sur(s) {
      const vol = -2.4 - Math.sin(s.t * 2) * (s.grand ? 1.6 : 0.4)
      s.pose(CANOT, 6, vol)
      for (let i = 0; i < 3; i++) {
        const v = (s.t * 1.6 + i / 3) % 1
        s.point(9 + i * 3 - v * 2, vol - 0.5 + v * 1.5, 'ink3', 1, 1)
      }
      for (let i = 0; i < 6; i++) {
        const v = (s.t * 1.2 + i / 6) % 1
        s.point(5 - v * 9, vol - 1 + Math.sin(i * 2.3 + v * 3) * 1.4, i % 2 ? 'sun' : 'flag', v > 0.6 ? 0.67 : 1, v > 0.6 ? 0.67 : 1)
      }
    },
  },
  {
    nom: 'pieuvre curieuse', largeur: 7, vitesse: 12, roulis: 0,
    sous(s) {
      // Elle sort la tête, regarde, replonge, et ressort plus loin.
      const v = Math.sin(s.t * 2)
      s.pose(PIEUVRE, 1, 5 - Math.max(0, v + 0.6) * 3.4)
      if (v > 0.7) s.point(6 + Math.sin(s.t * 9), -4, 'flag', 1, 3)
    },
  },
]

/* ---------- Le sac mélangé ---------- */

let sac: number[] = []
let derniers: number[] = []
/** Le prochain à passer : chacun une fois, dans un ordre au hasard, jamais deux fois de suite. */
export function piger(hasard: () => number = Math.random): Traversee {
  if (!sac.length) {
    sac = TRAVERSEES.map((_, i) => i)
    for (let i = sac.length - 1; i > 0; i--) {
      const j = Math.floor(hasard() * (i + 1))
      ;[sac[i], sac[j]] = [sac[j], sac[i]]
    }
    // Ceux qui viennent de passer (ou passent encore ailleurs) attendent la fin du nouveau sac.
    sac = [...sac.filter((i) => derniers.includes(i)), ...sac.filter((i) => !derniers.includes(i))]
  }
  const i = sac.pop()!
  derniers = [...derniers, i].slice(-4)
  return TRAVERSEES[i]
}

export const dureeDe = (p: Traversee, W: number) => (W + p.largeur + 4) / p.vitesse

/** Dessine la mer et le personnage. Le canevas a `z` points par pixel du dessin : le mouvement est fluide, le dessin reste en gros pixels. */
export function drawTraversee(cv: HTMLCanvasElement, temps: number, k: Tokens, p: Traversee, t: number, W: number, H: number): void {
  const g = cv.getContext('2d') as G | null
  if (!g) return
  const z = cv.width / W
  g.clearRect(0, 0, cv.width, cv.height)
  const rect = (x: number, y: number, c: Couleur, w = 1, h = 1) => {
    const X = Math.round(x * z), Y = Math.round(y * z)
    g.fillStyle = k[c]
    g.fillRect(X, Y, Math.max(1, Math.round(w * z)), Math.max(1, Math.round(h * z)))
  }
  const grand = H > 10
  const base = grand ? Math.round(H * 0.68) : H - 2
  const gauche = t * p.vitesse - p.largeur - 2
  const houle = (x: number) => {
    if (!p.houle) return 0
    const d = Math.abs(x - gauche - p.houle.x) / p.houle.large
    return d < 1 ? (0.5 + 0.5 * Math.cos(d * Math.PI)) * p.houle.haut * (grand ? 1 : 0.4) : 0
  }
  const roulis = Math.sin(temps * 4) * (p.roulis ?? 0.6)
  const y0 = base + roulis - (p.houle ? houle(gauche + p.houle.x + 4) : 0)
  const scene: Scene = {
    t, grand,
    point: (x, y, c, w, h) => rect(gauche + x, y0 + y, c, w, h),
    pose(dessin, x, y = 0) {
      // Un seul arrondi pour tout le dessin : ses pixels ne se décollent jamais.
      const X = Math.round((gauche + x) * z), Y = Math.round((y0 + y - dessin.length + 1) * z)
      dessin.forEach((rang, j) => {
        for (let i = 0; i < rang.length; i++) {
          const c = ENCRE[rang[i]]
          if (!c) continue
          let n = 1
          while (rang[i + n] === rang[i]) n++
          g.fillStyle = k[c]
          g.fillRect(X + Math.round(i * z), Y + Math.round(j * z), Math.round(n * z), Math.round(z))
          i += n - 1
        }
      })
    },
  }
  p.sous?.(scene)
  for (let x = 0; x < W; x++) {
    const s = base + Math.round(Math.sin(x * 0.4 + temps * 3) * 0.6 - houle(x))
    rect(x, s, 'foam')
    rect(x, s + 1, 'light')
    if (s + 2 < H) rect(x, s + 2, 'deep', 1, H - s - 2)
    for (let y = s + 2; y < H; y++) if (dither(x, y)) rect(x, y, 'mid')
  }
  p.sur?.(scene)
  if (W > 60) for (let i = 0; i < 3; i++) rect(W - 10 + i * 3, 1, Math.floor(temps * 3) % 3 === i ? 'ink' : 'ink3', 2, 2)
}
