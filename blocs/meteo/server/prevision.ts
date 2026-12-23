import type { Ciel, Episode, Etat, Heure, Jour, Precip } from '../types.ts'

const H = 3_600_000
/** En dessous, on n'annonce rien : une trace ou une chance trop faible. */
const MM_MIN = 0.1
const PROB_MIN = 15

/** Code météo WMO → ciel. */
export function cielDe(code: number): Ciel {
  if (code <= 1) return 'soleil'
  if (code === 2) return 'variable'
  if (code === 3) return 'nuages'
  if (code === 45 || code === 48) return 'brume'
  if ([56, 57, 66, 67].includes(code)) return 'verglas'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'neige'
  if (code >= 95) return 'orage'
  if (code >= 51) return 'pluie'
  return 'nuages'
}

/** Le ciel d'une journée : le code du jour garde le plus « grave », pas ce qui tombe le plus. On regarde les quantités. */
export function cielDuJour(code: number, mm: number, cm: number): Ciel {
  const c = cielDe(code)
  if (!['pluie', 'neige'].includes(c) || mm + cm < 0.1) return c
  // 1 cm de neige vaut à peu près 1 mm d'eau
  return mm > cm * 4 ? 'pluie' : cm > mm * 4 ? 'neige' : 'melange'
}

type Brute = Heure & { type: Precip | null; mm: number; cm: number }

/** Regroupe les heures de même type ; une seule heure sèche ne coupe pas un épisode. */
export function episodesDe(heures: Brute[]): Episode[] {
  const out: Episode[] = []
  for (const h of heures) {
    if (!h.type) continue
    const d = out.at(-1)
    if (d && d.type === h.type && h.at - d.a <= H) {
      d.a = h.at + H
      d.mm += h.mm
      d.cm += h.cm
      d.prob = Math.max(d.prob, h.prob)
    } else out.push({ type: h.type, de: h.at, a: h.at + H, mm: h.mm, cm: h.cm, prob: h.prob })
  }
  const r = (x: number) => Math.round(x * 10) / 10
  return out.map((e) => ({ ...e, mm: r(e.mm), cm: r(e.cm) }))
}

/** Lit la réponse d'Open-Meteo (timeformat=unixtime). Lance une erreur si elle n'a pas la forme attendue. */
export function lirePrevision(j: any, now: number): Pick<Etat, 'actuel' | 'heures' | 'episodes' | 'jours'> {
  const h = j?.hourly, d = j?.daily, c = j?.current
  if (!Array.isArray(h?.time) || !Array.isArray(d?.time) || typeof c?.temperature_2m !== 'number') throw new Error('réponse inattendue')
  const n = (a: any, i: number) => Number(a?.[i] ?? 0)
  const heures: Brute[] = []
  // Open-Meteo donne à l'heure T ce qui est tombé de T-1 h à T : la précipitation d'une heure se lit à l'indice suivant.
  for (let i = 0; i + 1 < h.time.length; i++) {
    const at = h.time[i] * 1000
    if (at + H <= now) continue
    const p = i + 1
    const mm = n(h.rain, p) + n(h.showers, p), cm = n(h.snowfall, p), prob = n(h.precipitation_probability, p)
    const code = n(h.weather_code, p)
    const mouille = n(h.precipitation, p) >= MM_MIN && prob >= PROB_MIN
    const type: Precip | null = !mouille ? null : cielDe(code) === 'verglas' ? 'verglas' : cm > 0 ? (mm >= MM_MIN ? 'melange' : 'neige') : 'pluie'
    const sec = cielDe(n(h.weather_code, i))
    const ciel: Ciel = type
      ? cielDe(code) === 'orage' ? 'orage' : type
      : ['soleil', 'variable', 'brume'].includes(sec) ? sec : 'nuages'
    heures.push({ at, temp: Math.round(n(h.temperature_2m, i)), ciel, prob, type, mm, cm })
  }
  const jours: Jour[] = d.time.map((t: number, i: number) => ({
    at: t * 1000,
    ciel: cielDuJour(n(d.weather_code, i), n(d.rain_sum, i) + n(d.showers_sum, i), n(d.snowfall_sum, i)),
    min: Math.round(n(d.temperature_2m_min, i)),
    max: Math.round(n(d.temperature_2m_max, i)),
    lever: n(d.sunrise, i) * 1000,
    coucher: n(d.sunset, i) * 1000,
    mm: Math.round((n(d.rain_sum, i) + n(d.showers_sum, i)) * 10) / 10,
    cm: Math.round(n(d.snowfall_sum, i) * 10) / 10,
    prob: n(d.precipitation_probability_max, i),
  }))
  return {
    actuel: {
      temp: Math.round(c.temperature_2m),
      ressenti: Math.round(c.apparent_temperature ?? c.temperature_2m),
      vent: Math.round(c.wind_speed_10m ?? 0),
      ciel: cielDe(Number(c.weather_code ?? 3)),
    },
    heures: heures.slice(0, 48).map(({ at, temp, ciel, prob }) => ({ at, temp, ciel, prob })),
    episodes: episodesDe(heures.slice(0, 72)),
    jours,
  }
}
