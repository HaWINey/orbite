/**
 * La traversée : la journée est une mer. Le bateau est à l'heure qu'il est, chaque rendez-vous est une île,
 * l'eau libre est du temps libre, et le ciel est celui du bloc météo.
 */
import { useEffect, useRef } from 'react'
import { PixelCanvas, dither, px, useTopic, type PixelDraw } from '@orbite/core'
import { H, instant } from '../temps.ts'
import { heure, type Item } from './outils.ts'

const DE = 6, A = 24
const HAUT = 56, MER = 40
type Ciel = { heures?: Array<{ at: number; ciel: string; prob: number }>; jours?: Array<{ lever: number; coucher: number }> }

/** Un nombre stable par île (la même forme à chaque image). */
const graine = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)

export function Traversee({ jour, items, now, ouvrir }: { jour: string; items: Item[]; now: number; ouvrir: (i: Item) => void }) {
  const meteo = useTopic<Ciel>('meteo:etat')
  const boite = useRef<HTMLDivElement>(null)
  const de = instant(jour) + DE * H, a = de + (A - DE) * H
  const f = (ms: number) => Math.max(0, Math.min(1, (ms - de) / (a - de)))
  const iles = items.filter((i) => !i.journee && i.fin > de && i.debut < a)
  const ici = now >= de && now < a
  const soleil = meteo?.jours?.find((j) => j.lever >= de - 6 * H && j.lever < a)

  // Sur le téléphone la mer est plus large que l'écran : on arrive au bateau.
  useEffect(() => {
    const b = boite.current
    if (b && ici) b.scrollLeft = f(now) * b.scrollWidth - b.clientWidth / 3
  }, [jour])

  const draw: PixelDraw = (cv, t, k) => {
    const g = cv.getContext('2d')
    if (!g) return
    const W = cv.width
    g.clearRect(0, 0, W, HAUT)
    const X = (ms: number) => Math.round(f(ms) * (W - 1))
    // Le ciel, plus sombre avant le lever et après le coucher
    for (let x = 0; x < W; x++) {
      const ms = de + (x / W) * (a - de)
      const nuit = soleil ? ms < soleil.lever || ms > soleil.coucher : ms < de + 1 * H || ms > de + 12 * H
      px(g, x, 0, nuit ? k.night : k.sky, 1, MER + 2)
      for (let y = 0; y < MER; y++) if (!nuit && y > 22 && dither(x, y)) px(g, x, y, k.sky2)
      if (nuit && x && (x * 7919) % 53 === 0) px(g, x, (x * 31) % 24, (x + Math.floor(t)) % 7 ? k.foam : k.night)
    }
    // Le soleil à sa place, ou la lune
    if (ici) {
      const jourLa = soleil ? now > soleil.lever && now < soleil.coucher : true
      const p = soleil && jourLa ? (now - soleil.lever) / (soleil.coucher - soleil.lever) : 0.5
      const sx = X(now), sy = Math.round(24 - Math.sin(p * Math.PI) * 16)
      for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (x * x + y * y <= 17 && (jourLa || (x - 2) ** 2 + (y + 1) ** 2 > 13)) px(g, sx + x, sy + y, jourLa ? k.sun : k.foam)
    }
    // Nuages, pluie, neige : l'heure qu'il fera
    for (const h of meteo?.heures ?? []) {
      if (h.at < de || h.at >= a || h.ciel === 'soleil') continue
      const x0 = X(h.at), w = Math.max(6, X(h.at + H) - x0)
      if (h.prob < 30 && h.ciel === 'variable' && (h.at / H) % 2) continue
      const y0 = 6 + ((h.at / H) % 3)
      px(g, x0 + 1, y0 + 2, k.foam, w - 2, 3)
      px(g, x0 + 2, y0, k.foam, Math.ceil(w / 2), 2)
      if (h.prob >= 40 && ['pluie', 'neige', 'verglas', 'melange', 'orage'].includes(h.ciel)) {
        const neige = h.ciel === 'neige'
        for (let i = 0; i < w / 2; i++) {
          const y = y0 + 6 + ((i * 11 + Math.floor(t * (neige ? 4 : 14))) % (MER - y0 - 8))
          px(g, x0 + i * 2 + (neige ? Math.round(Math.sin(t + i)) : 0), y, neige ? k.foam : k.mid, 1, neige ? 1 : 2)
        }
      }
    }
    // Les îles
    for (const it of iles) {
      const x0 = X(it.debut), x1 = Math.max(x0 + 7, X(it.fin)), n = graine(it.cle), m = (x0 + x1) >> 1
      const sol = it.sorte === 'crm' || it.sorte === 'chantier' ? k.ink3 : it.sorte === 'tache' ? k.light : k.sun
      const h = it.sorte === 'tache' ? 3 : 5 + (n % 3)
      for (let x = x0; x <= x1; x++) {
        const y = Math.round(h * Math.sin((Math.PI * (x - x0 + 0.5)) / (x1 - x0 + 1)) ** 0.6)
        px(g, x, MER - y + 1, sol, 1, y + 4)
        if (it.sorte === 'perso' && y > 3) px(g, x, MER - y + 1, k.calm, 1, 2)
      }
      if (it.sorte === 'perso' || it.sorte === 'travail') {
        // un palmier
        px(g, m, MER - h - 7, k.caution, 1, 8)
        for (const [dx, dy] of [[-3, 1], [-2, 0], [-1, -1], [0, -1], [1, -1], [2, 0], [3, 1]]) px(g, m + dx, MER - h - 7 + dy, k.calm, 1, 2)
      } else if (it.sorte === 'crm') {
        // un phare, allumé pendant le rendez-vous
        px(g, m - 1, MER - h - 8, k.foam, 3, 9)
        px(g, m - 1, MER - h - 5, k.fault, 3, 2)
        px(g, m - 1, MER - h - 10, now >= it.debut && now < it.fin && Math.floor(t * 2) % 2 ? k.sun : k.ink, 3, 2)
      } else {
        // une bouée
        px(g, m, MER - h - 3, k.ink, 1, 4)
        px(g, m + 1, MER - h - 3, k.deep, 3, 2)
      }
    }
    // La mer
    for (let x = 0; x < W; x++) {
      const y0 = MER + Math.round(Math.sin(x * 0.14 + t * 1.3) * 0.9 + Math.sin(x * 0.05 - t * 0.6) * 0.8)
      for (let y = y0; y < HAUT; y++) {
        const d = y - y0
        px(g, x, y, d === 0 ? k.foam : d < 3 ? k.light : d < 6 ? (dither(x, y) ? k.light : k.mid) : d < 10 ? k.mid : dither(x, y) ? k.mid : k.deep)
      }
    }
    // Le sillage et le bateau
    if (ici) {
      const bx = X(now), by = MER - 1 + Math.round(Math.sin(bx * 0.14 + t * 1.3) * 0.9)
      for (let x = Math.max(0, bx - 26); x < bx - 5; x += 2) if ((x + Math.floor(t * 4)) % 3) px(g, x, by + 3, k.foam)
      px(g, bx - 5, by, k.ink, 11, 1)
      px(g, bx - 4, by + 1, k.ink, 9, 2)
      px(g, bx, by - 11, k.ink, 1, 11)
      for (let i = 0; i < 9; i++) px(g, bx + 1, by - 10 + i, k.foam, Math.ceil(i * 0.6) + 1, 1)
      for (let i = 0; i < 6; i++) px(g, bx - 1 - Math.ceil(i * 0.5), by - 7 + i, k.foam, Math.ceil(i * 0.5) + 1, 1)
      px(g, bx + 1, by - 12, k.rim2, 3, 2)
    }
  }

  // Les noms sur deux hauteurs pour ne pas se marcher dessus.
  let avant = -1, rang = 0
  return (
    <div className="agenda-mer" ref={boite} tabIndex={0} role="group" aria-label="La traversée : la journée d’un coup d’œil">
      <div className="agenda-mer-in">
        <PixelCanvas draw={draw} scale={3} height={HAUT} className="agenda-cv" />
        {iles.map((it) => {
          const g = f(it.debut) * 100
          rang = g - avant < 14 ? (rang + 1) % 3 : 0
          avant = g
          return (
            <button key={it.cle} type="button" className={`agenda-nom ${it.sorte}`} style={{ left: `${Math.min(g, 88)}%`, top: `calc(100% - ${72 - rang * 18}px)` }} onClick={() => ouvrir(it)} title={`${heure(it.debut)} ${it.titre}`}>
              <b>{heure(it.debut)}</b> {it.titre}
            </button>
          )
        })}
        <div className="agenda-heures" aria-hidden="true">
          {[6, 9, 12, 15, 18, 21].map((h) => (
            <span key={h} style={{ left: `${((h - DE) / (A - DE)) * 100}%` }}>{h} h</span>
          ))}
        </div>
      </div>
    </div>
  )
}
