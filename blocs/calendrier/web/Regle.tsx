/**
 * « Prochaines 12 h » : une règle graduée posée sur l'eau, les tâches accrochées dessous,
 * et un petit bateau en pixels qui flotte à « maintenant » (fidèle à maquettes/lagon.html).
 */
import { useEffect, useRef, useState } from 'react'
import { formatHour, quebecNow, useCanvasLoop } from '@orbite/core'
import { debutHeure } from './temps.ts'
import type { Tache } from './types.ts'

const H = 3_600_000
const HEURES = 12
const L = 8
const NIVEAUX = [72, 90, 108]
const CAR = 6.3 // largeur moyenne d'un caractère de 10,5 px en Geist Mono

export type Etiquette = { x: number; y: number; texte: string; fin: boolean; forte: boolean; at: number }
export type Disposition = {
  largeur: number
  heures: Array<{ x: number; texte?: string; grande: boolean }>
  traits: number[]
  frequentes: string | null
  etiquettes: Etiquette[]
  /** Passages sans place pour leur étiquette : une borne seule. */
  bornes: number[]
  bateau: number
}

/** Où va chaque chose sur la règle (pur : testé sans navigateur). */
export function disposer(toutes: Tache[], now: number, largeur = 760): Disposition {
  // Les timers du système (apt, motd, fwupd…) sont l'entretien d'Ubuntu : ils restent dans la liste complète.
  const taches = toutes.filter((t) => t.source !== 'systeme')
  const R = largeur - 8
  const debut = debutHeure(now)
  const fin = debut + HEURES * H
  const X = (t: number) => L + ((t - debut) / (HEURES * H)) * (R - L)
  const h0 = quebecNow(new Date(debut)).h

  const heures = Array.from({ length: HEURES + 1 }, (_, h) => ({
    x: X(debut + h * H),
    grande: h % 3 === 0,
    ...(h % 3 === 0 ? { texte: `${String((h0 + h) % 24).padStart(2, '0')}h` } : {}),
  }))

  // Les tâches fréquentes : des petits traits réguliers sous l'eau, et une ligne de texte.
  const freq = taches.filter((t) => t.frequente && t.prochaine !== null)
  const traits = new Set<number>()
  for (const t of freq) {
    const pas = (t.intervalleMin ?? 0) * 60_000
    if (pas <= 0) continue
    let at = t.prochaine!
    while (at - pas >= now) at -= pas
    for (; at < fin && traits.size < 2000; at += pas) if (at >= now) traits.add(Math.round(X(at) * 2) / 2)
  }
  let frequentes: string | null = null
  if (freq.length) {
    const cron = freq.filter((t) => t.intervalleMin !== null)
    const min = Math.min(...cron.map((t) => t.intervalleMin!))
    const plus = cron.filter((t) => t.intervalleMin === min)
    const autres = freq.length - plus.length
    frequentes = plus.length
      ? `${plus.map((t) => t.nom).join(' · ')} — ${plus[0].frequence}${autres ? ` · ${autres} autre${autres > 1 ? 's' : ''} plus espacée${autres > 1 ? 's' : ''}` : ''}`
      : `${freq.length} tâche${freq.length > 1 ? 's' : ''} fréquente${freq.length > 1 ? 's' : ''}`
  }

  // Les autres : une étiquette par minute (les tâches de la même minute partagent la leur).
  const parMinute = new Map<number, Tache[]>()
  for (const t of taches) {
    if (t.frequente) continue
    for (const at of t.prochaines) {
      if (at < now || at >= fin) continue
      const k = Math.floor(at / 60_000) * 60_000
      parMinute.set(k, [...(parMinute.get(k) ?? []), t])
    }
  }
  // Placement : les importantes d'abord, puis dans l'ordre ; une étiquette qui ne trouve aucune place libre
  // sur les trois niveaux reste une simple borne (le calendrier complet les montre toutes).
  const occupe: Array<Array<[number, number]>> = NIVEAUX.map(() => [])
  const groupes = [...parMinute.entries()].map(([at, ts]) => ({ at, ts, forte: ts.some((t) => t.importante) }))
  const ordre = [...groupes].sort((a, b) => Number(b.forte) - Number(a.forte) || a.at - b.at)
  const etiquettes: Etiquette[] = []
  const bornes: number[] = []
  for (const g of ordre) {
    const noms = g.ts.map((t) => t.nom)
    const texte = `${formatHour(g.at)} ${noms.length > 2 ? `${noms.slice(0, 2).join(' · ')} +${noms.length - 2}` : noms.join(' · ')}`
    const x = X(g.at)
    const w = 7 + texte.length * CAR
    const fin_ = x + w > R
    const [a, b] = fin_ ? [x - w, x + 3] : [x - 3, x + w]
    const i = occupe.findIndex((o) => o.every(([c, d]) => b + 6 < c || a - 6 > d))
    if (i < 0) {
      bornes.push(x)
      continue
    }
    occupe[i].push([a, b])
    etiquettes.push({ x, y: NIVEAUX[i], texte, fin: fin_, forte: g.forte, at: g.at })
  }
  etiquettes.sort((a, b) => a.at - b.at)

  return { largeur, heures, traits: [...traits], frequentes, etiquettes, bornes, bateau: X(now) }
}

const COQUE = ['....#......', '....##.....', '....###....', '....####...', '....#......', '###########', '.#########.']
const P = 1.6

function Bateau({ x }: { x: number }) {
  const ref = useRef<SVGGElement>(null)
  // 12 images/s au plus, immobile si l'appareil demande moins de mouvement (t reste à 0).
  useCanvasLoop((t) => {
    ref.current?.setAttribute('transform', `translate(${(x - 5 * P).toFixed(1)} ${(Math.round(Math.sin(t * 2.2) * 2) / 2).toFixed(1)})`)
  })
  return (
    <g ref={ref} className="cal-bateau" transform={`translate(${(x - 5 * P).toFixed(1)} 0)`} aria-hidden="true">
      {COQUE.flatMap((row, y) =>
        [...row].map((c, i) =>
          c === '#' ? <rect key={`${y}-${i}`} x={i * P} y={6 + y * P} width={P} height={P} className={y < 5 ? 'voile' : 'coque'} /> : null,
        ),
      )}
    </g>
  )
}

/** La règle des 12 prochaines heures. */
export function Regle({ taches, now }: { taches: Tache[]; now: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [largeur, setLargeur] = useState(760)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const fit = () => setLargeur(Math.max(320, Math.round(el.clientWidth)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const d = disposer(taches, now, largeur)
  const R = largeur - 8
  let eau = ''
  for (let x = L; x <= R; x += 4) eau += `${x === L ? 'M' : 'L'}${x} ${(22 + Math.sin(x * 0.12) * 1.2).toFixed(1)}`
  // Écran étroit (téléphone) : la ligne des fréquentes et « +N autres » ne doivent jamais se chevaucher.
  const autres = d.bornes.length > 0 ? `+${d.bornes.length} autre${d.bornes.length > 1 ? 's' : ''} au calendrier` : ''
  const place = R - (L + 22)
  let freqTexte = d.frequentes
  let montrerAutres = !!autres
  if (freqTexte && autres && (freqTexte.length + autres.length) * CAR + 14 > place) montrerAutres = false
  if (freqTexte && freqTexte.length * CAR > place) freqTexte = freqTexte.slice(0, Math.max(8, Math.floor(place / CAR) - 1)) + '…'
  const label = d.etiquettes.length
    ? `Tâches planifiées des 12 prochaines heures : ${d.etiquettes.map((e) => e.texte).join(', ')}.`
    : 'Aucune tâche planifiée dans les 12 prochaines heures.'
  return (
    <div className="cal-regle" ref={box}>
      <svg viewBox={`0 0 ${largeur} 120`} preserveAspectRatio="xMinYMin meet" role="img" aria-label={label}>
        <path d={eau} className="eau" />
        {d.heures.map((h, i) => (
          <g key={i}>
            <line x1={h.x} x2={h.x} y1={h.grande ? 12 : 17} y2={21} className="trait" />
            {h.texte && (
              <text x={h.x} y={9} textAnchor={i ? 'middle' : 'start'} className="heure">
                {h.texte}
              </text>
            )}
          </g>
        ))}
        {d.traits.map((x) => (
          <rect key={x} x={x} y={31} width={1.2} height={5} className="freq" />
        ))}
        {freqTexte && (
          <text x={L + 22} y={48} className="heure">
            {freqTexte}
          </text>
        )}
        {montrerAutres && (
          <text x={R} y={48} textAnchor="end" className="heure">
            {autres}
          </text>
        )}
        {d.bornes.map((x) => (
          <line key={`b${x}`} x1={x} x2={x} y1={23} y2={40} className="tige" />
        ))}
        {d.etiquettes.map((e) => (
          <g key={e.at} className={e.forte ? 'tache forte' : 'tache'}>
            <line x1={e.x} x2={e.x} y1={23} y2={e.y - 9} className="tige" />
            <rect x={e.x - 3} y={e.y - 9} width={6} height={6} className="borne" />
            <text x={e.fin ? e.x - 7 : e.x + 7} y={e.y - 2} textAnchor={e.fin ? 'end' : 'start'}>
              {e.texte}
            </text>
          </g>
        ))}
        {!d.etiquettes.length && (
          <text x={L + 22} y={80} className="heure">
            Rien de prévu d’ici {formatHour(debutHeure(now) + HEURES * H)}.
          </text>
        )}
        <Bateau x={d.bateau} />
      </svg>
    </div>
  )
}
