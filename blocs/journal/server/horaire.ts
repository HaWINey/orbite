/** L'horaire, toujours à l'heure du Québec. Jours : 0 = dimanche. */
const FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

export function quebec(ms: number): { id: string; jour: number; min: number } {
  const p = Object.fromEntries(FMT.formatToParts(ms).map((x) => [x.type, x.value]))
  const id = `${p.year}-${p.month}-${p.day}`
  return { id, jour: new Date(`${id}T12:00:00Z`).getUTCDay(), min: Number(p.hour) * 60 + Number(p.minute) }
}

/** « 6:30 » → 390 ; illisible : 6 h 30. */
export function lireHeure(x: unknown): number {
  const m = /^(\d{1,2})[:h](\d{2})$/.exec(String(x ?? ''))
  const v = m ? Number(m[1]) * 60 + Number(m[2]) : 390
  return v < 1440 ? v : 390
}

/** On commence avant l'heure : il faut quelques minutes pour tout lire et écrire. */
export const AVANCE = 25
/** Serveur éteint le matin : on se rattrape jusqu'à 20 h. */
const FIN = 20 * 60

export const doitFaire = (now: number, jours: number[], heure: number) => {
  const q = quebec(now)
  return jours.includes(q.jour) && q.min >= Math.max(0, heure - AVANCE) && q.min < FIN
}

/** Le prochain numéro, en ms ; `fait` : ce jour a déjà le sien. */
export function prochain(now: number, jours: number[], heure: number, fait: (id: string) => boolean): number | null {
  for (let j = 0; j < 9; j++) {
    const q = quebec(now + j * 86_400_000)
    if (!jours.includes(q.jour) || fait(q.id) || (j === 0 && q.min >= FIN)) continue
    // Partir du midi de ce jour : juste aussi les jours de changement d'heure.
    const midi = Date.parse(`${q.id}T17:00:00Z`)
    return midi + (heure - quebec(midi).min) * 60_000
  }
  return null
}
