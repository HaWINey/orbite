/** Chaque projet est une petite planète en pixels, toujours la même pour le même projet ; ses lunes sont ses sessions ouvertes. */
import { useMemo } from 'react'

const N = 16
/** Du clair (côté soleil) au sombre. Le corail reste réservé à ce qui attend l’utilisateur. */
const PALETTES = [
  ['light', 'mid', 'deep'],
  ['sun', 'caution', 'night'],
  ['foam', 'stripe', 'deep'],
  ['light', 'calm', 'night'],
  ['sky', 'stripe', 'night'],
]

export function graine(s: string): number {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return h >>> 0
}

type Pixel = { x: number; y: number; c: string }
export function pixels(id: string): Pixel[] {
  const g = graine(id)
  const pal = PALETTES[g % PALETTES.length]
  const bandes = 2 + ((g >>> 4) % 3)
  const vague = 1 + ((g >>> 7) % 3)
  const phase = (g >>> 10) % 8
  const crateres = (g >>> 14) % 2 === 1
  const out: Pixel[] = []
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const [dx, dy] = [x - 7.5, y - 7.5]
      const r = Math.hypot(dx, dy)
      if (r > 7.9) continue
      const damier = (x + y) % 2 === 0
      const sol = crateres
        ? (Math.imul(g ^ ((x >> 1) * 73 + (y >> 1) * 151), 2654435761) >>> 28) < 5
        : Math.floor((y + phase + Math.round(Math.sin((x + phase) / vague))) / bandes) % 2 === 0
      const ombre = dx + dy
      let c = sol ? pal[1] : pal[0]
      if (ombre > 7 || (ombre > 4 && damier)) c = pal[2]
      if (r > 7.1) c = 'line'
      out.push({ x, y, c })
    }
  return out
}

export type Lune = 'travaille' | 'attend' | 'repos'

export function Planete({ id, lunes = [] }: { id: string; lunes?: Lune[] }) {
  const px = useMemo(() => pixels(id), [id])
  return (
    <span className="pj-planete" aria-hidden="true">
      <svg viewBox={`0 0 ${N} ${N}`} shapeRendering="crispEdges">
        {px.map((p) => (
          <rect key={`${p.x}-${p.y}`} x={p.x} y={p.y} width="1.02" height="1.02" style={{ fill: `var(--${p.c})` }} />
        ))}
      </svg>
      {lunes.slice(0, 4).map((l, i, t) => (
        <i key={i} className={`pj-lune ${l}`} style={{ ['--a' as string]: `${(360 / t.length) * i - 40}deg` }} />
      ))}
    </span>
  )
}
