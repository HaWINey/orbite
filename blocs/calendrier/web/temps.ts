/**
 * Le temps du calendrier, toujours à l'heure du Québec : découpage « aujourd'hui / cette nuit / cette semaine »,
 * dates courtes, et conversion d'une heure du Québec en horaire cron (le cron du serveur compte en UTC).
 */
import { TZ, formatHour, formatSpan, quebecNow } from '@orbite/core'

const H = 3_600_000

/** Le début de l'heure en cours (heure du Québec). */
export function debutHeure(now: number): number {
  const q = quebecNow(new Date(now))
  return now - (q.m * 60 + q.s) * 1000 - (now % 1000)
}

/** Minuit (heure du Québec) du jour en cours. */
export function debutJour(now: number): number {
  const q = quebecNow(new Date(now))
  return now - ((q.h * 60 + q.m) * 60 + q.s) * 1000 - (now % 1000)
}

export type Periode = { cle: 'jour' | 'nuit' | 'semaine'; titre: string; de: number; a: number }

/**
 * Les trois moments de la vue pleine page. Aujourd'hui : jusqu'à 22 h. Cette nuit : 22 h → 7 h.
 * Cette semaine : le reste des 7 prochains jours. Avant 7 h, la nuit en cours vient d'abord.
 */
export function periodes(now: number): Periode[] {
  const j = debutJour(now)
  const q = quebecNow(new Date(now))
  const fin = now + 7 * 24 * H
  if (q.h < 7) {
    return [
      { cle: 'nuit', titre: 'Cette nuit', de: now, a: j + 7 * H },
      { cle: 'jour', titre: "Aujourd'hui", de: j + 7 * H, a: j + 22 * H },
      { cle: 'semaine', titre: 'Cette semaine', de: j + 22 * H, a: fin },
    ]
  }
  if (q.h >= 22) {
    return [
      { cle: 'nuit', titre: 'Cette nuit', de: now, a: j + 31 * H },
      { cle: 'semaine', titre: 'Cette semaine', de: j + 31 * H, a: fin },
    ]
  }
  return [
    { cle: 'jour', titre: "Aujourd'hui", de: now, a: j + 22 * H },
    { cle: 'nuit', titre: 'Cette nuit', de: j + 22 * H, a: j + 31 * H },
    { cle: 'semaine', titre: 'Cette semaine', de: j + 31 * H, a: fin },
  ]
}

const jourFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, weekday: 'short', day: 'numeric' })

/** « lun. 21 » */
export const jourCourt = (ms: number) => jourFmt.format(new Date(ms)).replace(/\s+/g, ' ')

/** « 14:05 », « demain 02:30 », « lun. 22 · 02:30 » selon la distance. */
export function quand(ms: number, now: number): string {
  const j = debutJour(now)
  const d = Math.floor((ms - j) / (24 * H))
  if (d === 0) return formatHour(ms)
  if (d === 1) return `demain ${formatHour(ms)}`
  if (d === -1) return `hier ${formatHour(ms)}`
  return `${jourCourt(ms)} · ${formatHour(ms)}`
}

/** « il y a 3 min », « dans 1 h 05 » */
export function relatif(ms: number, now: number): string {
  const d = ms - now
  if (Math.abs(d) < 60_000) return "à l'instant"
  return d < 0 ? `il y a ${formatSpan(-d)}` : `dans ${formatSpan(d)}`
}

/* ---------- Formulaire : du Québec vers le cron ---------- */

/** Décalage du Québec par rapport à l'UTC, en minutes (−300 l'hiver, −240 l'été). */
export function decalageQuebec(now: number): number {
  const q = quebecNow(new Date(now))
  const d = new Date(now)
  let diff = q.h * 60 + q.m - (d.getUTCHours() * 60 + d.getUTCMinutes())
  if (diff > 720) diff -= 1440
  if (diff < -720) diff += 1440
  return diff
}

export type Mode = 'minutes' | 'heures' | 'jour' | 'semaine' | 'mois' | 'avance'
export type Saisie = {
  mode: Mode
  /** minutes / heures : l'intervalle */
  n: number
  /** heures : la minute ; jour, semaine, mois : HH:MM à l'heure du Québec */
  minute: number
  heure: string
  /** semaine : 0 = dimanche */
  jour: number
  /** mois : 1 à 31 */
  date: number
  /** avancé : l'horaire tel quel (UTC) */
  brut: string
}

/**
 * L'horaire cron (UTC, `tzCron`) qui correspond à la saisie faite à l'heure du Québec.
 * Renvoie { horaire } ou { erreur }.
 */
export function versCron(s: Saisie, now: number, tzCron = 'UTC'): { horaire: string } | { erreur: string } {
  if (s.mode === 'avance') return { horaire: s.brut.trim().replace(/\s+/g, ' ') }
  if (s.mode === 'minutes') return { horaire: s.n === 1 ? '* * * * *' : `*/${s.n} * * * *` }
  if (s.mode === 'heures') return { horaire: `${s.minute} ${s.n === 1 ? '*' : `*/${s.n}`} * * *` }
  const m = s.heure.match(/^(\d{1,2}):(\d{2})$/)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return { erreur: 'Écris l’heure comme 02:30.' }
  const local = Number(m[1]) * 60 + Number(m[2])
  const dec = tzCron === 'UTC' ? decalageQuebec(now) : 0
  const t = local - dec
  const decal = Math.floor(t / 1440)
  const u = ((t % 1440) + 1440) % 1440
  const [hh, mm] = [Math.floor(u / 60), u % 60]
  if (s.mode === 'jour') return { horaire: `${mm} ${hh} * * *` }
  if (s.mode === 'semaine') return { horaire: `${mm} ${hh} * * ${(((s.jour + decal) % 7) + 7) % 7}` }
  const d = s.date + decal
  if (d < 1 || d > 31) return { erreur: 'À cette heure-là, le serveur (en UTC) change de mois : choisis une autre heure ou passe en mode avancé.' }
  return { horaire: `${mm} ${hh} ${d} * *` }
}

export const SAISIE_VIDE: Saisie = { mode: 'jour', n: 15, minute: 0, heure: '03:00', jour: 1, date: 1, brut: '' }
