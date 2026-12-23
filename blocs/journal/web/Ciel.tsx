import { PixelCanvas, px, type Tokens } from '@orbite/core'

const L = 240, H = 72
const hasard = (n: number) => ((Math.sin(n * 127.1) * 43758.5453) % 1 + 1) % 1

/** Québec en pixels : le Château, le cap, le fleuve et la planète d'Orbite. Les couleurs suivent le moment de la journée. */
export function dessinerQuebec(cv: HTMLCanvasElement, t: number, k: Tokens): void {
  const g = cv.getContext('2d')
  if (!g) return
  const bandes = [k.deep, k.deep, k.mid, k.sky, k.sky, k.sky2]
  bandes.forEach((c, i) => px(g, 0, i * 11, c, L, 17))
  for (let i = 0; i < 46; i++) if ((i + Math.floor(t)) % 9) px(g, hasard(i) * L, hasard(i + 99) * 26, k.foam)
  // La planète et son anneau.
  for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) if (x * x + y * y < 82) px(g, 44 + x, 20 + y, x + y < -5 ? k.foam : x + y < 5 ? k.light : k.mid)
  for (let i = 0; i < 160; i++) {
    const a = (i / 160) * Math.PI * 2
    const x = Math.round(Math.cos(a) * 17), y = Math.round(Math.sin(a) * 4 - x * 0.25)
    if (Math.sin(a) > 0 || x * x + y * y > 85) px(g, 44 + x, 20 + y, k.sun)
  }
  for (let x = 0; x < L; x++) {
    const y = x < 70 ? 66 - Math.floor(x / 14) : x < 205 ? 60 : 60 + Math.floor((x - 205) / 6)
    px(g, x, y, k.night, 1, H - y)
  }
  let n = 0
  const mur = (x: number, y: number, w: number, h: number) => {
    px(g, x, y, k.night, w, h)
    for (let j = y + 2; j < y + h - 1; j += 3) for (let i = x + 2; i < x + w - 1; i += 3) if (hasard(++n) > 0.3) px(g, i, j, k.sun)
  }
  const toit = (x: number, y: number, w: number, h: number) => {
    for (let i = 0; i < h; i++) {
      const m = Math.floor((i * w) / 2 / h)
      px(g, x + Math.floor(w / 2) - m - 1, y - h + i, k.calm, 2 * m + 2)
    }
  }
  mur(98, 42, 86, 18)
  px(g, 97, 38, k.calm, 88, 4)
  mur(132, 22, 20, 38)
  toit(132, 22, 20, 14)
  px(g, 142, 5, k.sun, 1, 4)
  for (const x of [95, 116, 159, 178]) {
    mur(x, 36, 9, 24)
    toit(x, 36, 9, 10)
  }
  ;[[14, 8], [24, 7], [33, 9], [44, 8], [54, 9], [66, 8], [76, 9], [208, 8], [218, 9], [229, 8]].forEach(([x, w], i) => {
    const y = i < 7 ? 56 - (i % 3) : 58 + (i % 2)
    mur(x, y, w, 14)
    px(g, x - 1, y - 2, i % 2 ? k.flag : k.calm, w + 2, 2)
  })
  px(g, 0, 69, k.deep, L, 3)
  for (let i = 0; i < 30; i++) px(g, (hasard(i + 300) * L + t * 1.5) % L, 69 + (i % 3), k.light, 3)
}

export const Ciel = () => <PixelCanvas className="jr-ciel" width={L} height={H} draw={dessinerQuebec} label="Le Vieux-Québec en pixels, avec une planète dans le ciel" />
