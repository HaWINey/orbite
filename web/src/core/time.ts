/** L'heure de l’utilisateur : toujours celle du Québec, jamais l'UTC du serveur. */
export const TZ = 'America/Toronto'

export type Phase = 'aube' | 'matin' | 'midi' | 'aprem' | 'crepuscule' | 'soir' | 'nuit'

/** Les 7 moments, du clair au sombre. `at` : heure de dessin quand le moment est figé (soleil, lune). */
export const PHASES: Array<{ key: Phase; label: string; from: number; at: number }> = [
  { key: 'aube', label: 'Aube', from: 5, at: 6 },
  { key: 'matin', label: 'Matin', from: 7, at: 9 },
  { key: 'midi', label: 'Midi', from: 11, at: 12.5 },
  { key: 'aprem', label: 'Après-midi', from: 14, at: 15 },
  { key: 'crepuscule', label: 'Crépuscule', from: 16, at: 17 },
  { key: 'soir', label: 'Soir', from: 18, at: 20 },
  { key: 'nuit', label: 'Nuit', from: 22, at: 1 },
]

export const isPhase = (p: unknown): p is Phase => PHASES.some((x) => x.key === p)

/** nuit < 5 h ≤ aube < 7 h ≤ matin < 11 h ≤ midi < 14 h ≤ aprem < 16 h ≤ crépuscule < 18 h ≤ soir < 22 h ≤ nuit */
export function phaseOf(h: number): Phase {
  return h < 5 ? 'nuit' : h < 7 ? 'aube' : h < 11 ? 'matin' : h < 14 ? 'midi' : h < 16 ? 'aprem' : h < 18 ? 'crepuscule' : h < 22 ? 'soir' : 'nuit'
}

const clockFmt = new Intl.DateTimeFormat('fr-CA', {
  timeZone: TZ,
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
  weekday: 'long',
  hourCycle: 'h23',
})
const dateFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' })

export type QuebecNow = { h: number; m: number; s: number; weekday: string; dateLabel: string }

export function quebecNow(d: Date = new Date()): QuebecNow {
  const p: Record<string, string> = {}
  for (const x of clockFmt.formatToParts(d)) p[x.type] = x.value
  return {
    h: Number(p.hour) % 24,
    m: Number(p.minute),
    s: Number(p.second),
    weekday: p.weekday,
    dateLabel: dateFmt.format(d),
  }
}

export function greeting(h: number): string {
  return h < 5 || h >= 18 ? 'Bonsoir' : h < 12 ? 'Bonjour' : 'Bon après-midi'
}

/** « 14:05 » (ou « 14:05:09 » avec `seconds`) à l'heure du Québec. */
export function formatHour(ms: number, o: { seconds?: boolean } = {}): string {
  const n = quebecNow(new Date(ms))
  const hm = `${String(n.h).padStart(2, '0')}:${String(n.m).padStart(2, '0')}`
  return o.seconds ? `${hm}:${String(n.s).padStart(2, '0')}` : hm
}

/** « 17 h 51 », « 3 j 4 h » : une durée lisible. */
export function formatSpan(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000))
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (d > 0) return `${d} j ${h} h`
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')}`
  return `${m} min`
}

export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
