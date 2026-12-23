/** Les pochettes en pixels : un petit tableau de 24 sur 24, toujours le même pour le même nom, aux couleurs du moment. */

export const N = 24
/** Fond clair, fond 2, forme claire, forme, forme sombre, détail. Jamais le corail : il est réservé à ce qui attend l’utilisateur. */
const PALETTES = [
  ['sky-2', 'sky', 'light', 'mid', 'deep', 'foam'],
  ['sky', 'sky-2', 'sun', 'caution', 'night', 'foam'],
  ['deep', 'night', 'foam', 'light', 'mid', 'sun'],
  ['light', 'sky', 'foam', 'calm', 'night', 'sun'],
  ['sun', 'sky-2', 'foam', 'stripe', 'deep', 'night'],
  ['mid', 'deep', 'sky-2', 'sun', 'night', 'foam'],
  ['foam', 'sky-2', 'mid', 'stripe', 'night', 'sun'],
  ['night', 'deep', 'foam', 'mid', 'light', 'sun'],
]

export function graine(s: string): number {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h ^= h >>> 15
  h = Math.imul(h, 2246822519)
  return (h ^ (h >>> 13)) >>> 0
}

/** Trame ordonnée 4 × 4 (Bayer), pour des dégradés qui restent des pixels. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const trame = (x: number, y: number, v: number) => v * 16 > BAYER[(y & 3) * 4 + (x & 3)] + 0.5

type Motif = (x: number, y: number, r: (n: number) => number, p: string[]) => string
/** r(n) : un nombre de 0 à 1, propre au nom, toujours le même pour le même n. */
const MOTIFS: Motif[] = [
  // Le soleil qui se couche dans l'eau
  (x, y, r, p) => {
    const mer = 14 + Math.floor(r(1) * 3), cx = 7 + r(2) * 10, cy = mer - 1 - r(3) * 5, R = 5 + r(4) * 2.5
    if (y >= mer) {
      const reflet = Math.abs(x - cx) < 5 - (y - mer) * 0.35 && (y + Math.round(Math.sin(x * 1.3 + r(5) * 6))) % 3 === 0
      return reflet ? p[2] : y === mer ? p[5] : trame(x, y, (y - mer) / 7) ? p[4] : p[3]
    }
    if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < R) return y > cy && (y & 1) === 0 && y > cy + 1 ? p[0] : p[2]
    return trame(x, y, y / mer) ? p[0] : p[1]
  },
  // La lune sur les montagnes
  (x, y, r, p) => {
    const crete = (b: number, a: number, f: number, n: number) => b + Math.abs(((x * f + r(n) * 20) % 12) - 6) * a
    if (y > crete(16, 0.7, 0.8, 1)) return p[4]
    if (y > crete(10, 0.9, 1.1, 2)) return trame(x, y, 0.35 + (y - 10) / 16) ? p[3] : p[2]
    const cx = 5 + r(3) * 14, d = Math.hypot(x + 0.5 - cx, y + 0.5 - 6)
    if (d < 3.6) return Math.hypot(x + 0.5 - cx - 1.6, y - 5) < 3 && r(4) > 0.45 ? p[0] : p[5]
    if (((x * 73 + y * 151 + Math.floor(r(5) * 999)) * 2654435761) >>> 27 === 0) return p[5]
    return trame(x, y, 0.75 - y / 20) ? p[1] : p[0]
  },
  // Le disque
  (x, y, r, p) => {
    const d = Math.hypot(x - 11.5, y - 11.5), a = Math.atan2(y - 11.5, x - 11.5)
    if (d < 1) return p[0]
    if (d < 4.6) return d < 3.6 ? p[2] : p[3]
    // Deux reflets en face l'un de l'autre, un sillon au milieu
    if (d < 10.3) return Math.abs(Math.sin(a - 0.8 - r(1))) > 0.95 ? (trame(x, y, 0.5) ? p[3] : p[4]) : d > 7 && d < 7.9 ? p[3] : p[4]
    return trame(x, y, (x + y) / 52 + r(2) * 0.3) ? p[1] : p[0]
  },
  // Le masque : des formes en miroir
  (x, y, r, p) => {
    const mx = Math.floor((x < 12 ? x : 23 - x) / 2), my = Math.floor(y / 2)
    if (mx < 1 || my < 1 || my > 10) return trame(x, y, 0.25) ? p[1] : p[0]
    const v = r(mx * 13 + my * 7 + 3)
    return v > 0.68 ? p[4] : v > 0.46 ? p[3] : v > 0.4 ? p[2] : trame(x, y, 0.25) ? p[1] : p[0]
  },
  // Les ondes qui partent d'un coin
  (x, y, r, p) => {
    const cx = r(1) > 0.5 ? -1 : 24, cy = r(2) > 0.4 ? 24 : -1, pas = 3 + Math.floor(r(3) * 2)
    const d = Math.hypot(x - cx, y - cy), b = Math.floor(d / pas)
    if (d < pas * 1.6) return p[5]
    return b % 3 === 0 ? p[4] : b % 3 === 1 ? (trame(x, y, (d % pas) / pas) ? p[4] : p[3]) : trame(x, y, 0.3) ? p[2] : p[0]
  },
  // La planète et son anneau
  (x, y, r, p) => {
    const dx = x - 11.5, dy = y - 11.5, d = Math.hypot(dx, dy), R = 6 + r(1) * 1.6, inc = 0.35 + r(2) * 0.3
    const u = dx * Math.cos(inc) + dy * Math.sin(inc), v = -dx * Math.sin(inc) + dy * Math.cos(inc), an = Math.hypot(u, v * 3.6)
    if (an > R + 2 && an < R + 4.2 && (v > 0 || d > R)) return p[5]
    if (d < R) return dx + dy > 5 || (dx + dy > 1 && trame(x, y, 0.5)) ? p[4] : Math.floor((y + x * 0.3 + r(3) * 5) / 2) % 2 ? p[3] : p[2]
    if (((x * 131 + y * 57 + Math.floor(r(4) * 999)) * 2654435761) >>> 27 === 0) return p[5]
    return trame(x, y, 0.2 + y / 40) ? p[1] : p[0]
  },
  // Les barres du son
  (x, y, r, p) => {
    const b = Math.floor((x - 1) / 3), bord = (x - 1) % 3 === 2 || x < 1 || x > 21
    const h = 4 + r(b + 1) * 9 * (0.6 + 0.4 * Math.sin((b / 6) * Math.PI)) + (b > 1 && b < 5 ? 3 : 0)
    const haut = 12 - h / 1.35, bas = 12 + h / 1.35
    if (!bord && y >= haut && y < bas) return y < haut + 1 ? p[5] : trame(x, y, (y - haut) / (bas - haut)) ? p[4] : p[3]
    return trame(x, y, y / 40) ? p[1] : p[0]
  },
  // Les grands blocs, comme une affiche
  (x, y, r, p) => {
    const a = 6 + Math.floor(r(1) * 10), b = 6 + Math.floor(r(2) * 10)
    const cx = r(3) > 0.5 ? 17 : 7, cy = r(4) > 0.5 ? 16 : 8
    if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < 5) return p[5]
    if (x < a && y < b) return p[3]
    if (x >= a && y >= b) return trame(x, y, 0.5) ? p[4] : p[3]
    if (x >= a) return p[0]
    return y > 20 - x * r(5) ? p[4] : p[2]
  },
]

const faits = new Map<string, Array<{ c: string; d: string }>>()

/** Un tracé par couleur : quelques éléments au lieu de 576 carrés, et les couleurs suivent le moment de la journée. */
export function dessin(nom: string): Array<{ c: string; d: string }> {
  const cle = nom.trim().toLowerCase()
  const deja = faits.get(cle)
  if (deja) return deja
  const g = graine(cle)
  const p = PALETTES[g % PALETTES.length]
  const motif = MOTIFS[(g >>> 8) % MOTIFS.length]
  const r = (n: number) => (Math.imul(g ^ Math.imul(n + 1, 374761393), 668265263) >>> 8) / 16777216
  const d = new Map<string, string>()
  for (let y = 0; y < N; y++) {
    let debut = 0
    let c = motif(0, y, r, p)
    for (let x = 1; x <= N; x++) {
      const suite = x < N ? motif(x, y, r, p) : ''
      if (suite === c) continue
      d.set(c, `${d.get(c) ?? ''}M${debut} ${y}h${x - debut}v1h-${x - debut}z`)
      debut = x
      c = suite
    }
  }
  const out = [...d].map(([c, t]) => ({ c, d: t }))
  if (faits.size > 600) faits.clear()
  faits.set(cle, out)
  return out
}
