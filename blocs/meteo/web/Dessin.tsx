import { PixelCanvas, dither, px, type Tokens } from '@orbite/core'
import type { Ciel } from '../types.ts'

const L = 24, H = 18
const NUAGE = ['.....####.......', '...########.....', '..##########.##.', '.###############', '################', '.##############.']

function disque(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, c: string, lune: boolean) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    if (x * x + y * y > r * r + 1) continue
    if (lune && (x + 2) * (x + 2) + y * y <= r * r * 0.7) continue
    px(g, cx + x, cy + y, c)
  }
}

/** Le ciel en pixels : soleil ou lune, nuage, gouttes ou flocons qui tombent. */
export function dessinerCiel(cv: HTMLCanvasElement, t: number, k: Tokens, ciel: Ciel, nuit: boolean): void {
  const g = cv.getContext('2d')
  if (!g) return
  g.clearRect(0, 0, cv.width, cv.height)
  const astre = nuit ? k.ink3 : k.sun
  if (ciel === 'soleil') {
    disque(g, 12, 9, 4, astre, nuit)
    if (!nuit) {
      const o = Math.floor(t * 1.5) % 2
      for (const [x, y] of [[12, 1], [12, 16], [4, 9], [19, 9], [6, 3], [18, 3], [6, 15], [18, 15]]) px(g, x, y + (x === 12 ? 0 : o), k.sun, 2, 1)
    }
    return
  }
  if (ciel === 'variable') disque(g, 17, 5, 4, astre, nuit)
  if (ciel === 'brume') {
    for (let r = 0; r < 4; r++) for (let x = 2; x < L - 2; x++) if (dither(x + Math.floor(t * 2), r)) px(g, x, 4 + r * 3, k.ink3, 1, 2)
    return
  }
  NUAGE.forEach((l, y) => [...l].forEach((c, x) => c === '#' && px(g, 4 + x, 3 + y, y > 3 && dither(x, y) ? k.mid : k.light)))
  if (ciel === 'variable' || ciel === 'nuages') return
  for (let i = 0; i < 5; i++) {
    const flocon = ciel === 'neige' || (ciel === 'melange' && i % 2 === 1)
    const y = 9 + ((i * 5 + Math.floor(t * (flocon ? 3 : 9))) % 9)
    const x = 6 + i * 3 + (flocon ? Math.round(Math.sin(t * 2 + i)) : 0)
    if (flocon) px(g, x, y, k.ink2, 2, 2)
    else px(g, x, y, ciel === 'verglas' ? k.caution : k.mid, 1, 3)
  }
  if (ciel === 'orage') for (const [x, y] of [[12, 9], [11, 11], [13, 12], [12, 14]]) px(g, x, y, k.caution, 2, 2)
}

export function DessinCiel({ ciel, nuit = false, petit, label }: { ciel: Ciel; nuit?: boolean; petit?: boolean; label?: string }) {
  return (
    <PixelCanvas className={petit ? 'meteo-ciel petit' : 'meteo-ciel'} width={L} height={H} label={label} draw={(cv, t, k) => dessinerCiel(cv, t, k, ciel, nuit)} />
  )
}
