/**
 * Horaires cron : prochaines exécutions (cron-parser) et fréquence en clair, en français.
 * Le cron du serveur tourne en UTC ; l’utilisateur lit tout à l'heure du Québec (America/Toronto).
 */
import { CronExpressionParser } from 'cron-parser'

export const QUEBEC = 'America/Toronto'

const MACROS: Record<string, string | null> = {
  '@reboot': null,
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
}

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const NOMS_MOIS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const NOMS_JOURS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

type Champ = { nom: string; min: number; max: number; noms?: string[]; base?: number }
const CHAMPS: Champ[] = [
  { nom: 'minute', min: 0, max: 59 },
  { nom: 'heure', min: 0, max: 23 },
  { nom: 'jour', min: 1, max: 31 },
  { nom: 'mois', min: 1, max: 12, noms: NOMS_MOIS, base: 1 },
  { nom: 'jour de semaine', min: 0, max: 7, noms: NOMS_JOURS, base: 0 },
]

/** '@daily' → '0 0 * * *' ; '@reboot' → null ; une expression à 5 champs reste telle quelle. */
export function expression(horaire: string): string | null {
  const h = horaire.trim()
  if (h.startsWith('@')) return MACROS[h.toLowerCase()] ?? null
  return h
}

class HoraireInvalide extends Error {}

function valeur(s: string, c: Champ): number {
  const i = c.noms ? c.noms.indexOf(s.toLowerCase()) : -1
  const n = i >= 0 ? i + (c.base ?? 0) : /^\d+$/.test(s) ? Number(s) : NaN
  if (!Number.isInteger(n)) throw new HoraireInvalide(`Horaire invalide : « ${s} » dans le champ ${c.nom}.`)
  if (n < c.min || n > c.max) throw new HoraireInvalide(`Horaire invalide : ${c.nom} hors limites (${c.min} à ${c.max}).`)
  return n
}

/** Les valeurs d'un champ cron ('*', '1-5', '*\/15', '7,22', noms). Jour de semaine : 7 devient 0. */
function valeurs(f: string, c: Champ): number[] {
  const out = new Set<number>()
  for (const part of f.split(',')) {
    const [plage, pasS] = part.split('/')
    const pas = pasS === undefined ? 1 : Number(pasS)
    if (!Number.isInteger(pas) || pas < 1) throw new HoraireInvalide(`Horaire invalide : pas « ${pasS} » dans le champ ${c.nom}.`)
    let a: number
    let b: number
    if (plage === '*') [a, b] = [c.min, c.max === 7 ? 6 : c.max]
    else if (plage.includes('-')) {
      const [x, y] = plage.split('-')
      ;[a, b] = [valeur(x, c), valeur(y, c)]
      if (b < a) throw new HoraireInvalide(`Horaire invalide : plage « ${plage} » à l'envers dans le champ ${c.nom}.`)
    } else {
      a = valeur(plage, c)
      b = pasS === undefined ? a : c.max
    }
    for (let v = a; v <= b; v += pas) out.add(c.max === 7 ? v % 7 : v)
  }
  return [...out].sort((x, y) => x - y)
}

/** null si l'horaire est bon pour le cron du serveur (Debian), sinon un message pour l’utilisateur. */
export function valideHoraire(horaire: string): string | null {
  const h = horaire.trim()
  if (!h) return 'Écris un horaire.'
  if (h.startsWith('@')) return h.toLowerCase() in MACROS ? null : `Raccourci inconnu : « ${h} ».`
  const f = h.split(/\s+/)
  if (f.length !== 5) return 'Un horaire cron a 5 champs (minute heure jour mois jour-de-semaine).'
  for (let i = 0; i < 5; i++) {
    const c = CHAMPS[i]
    const sansNoms = c.noms ? f[i].replace(new RegExp(`\\b(${c.noms.join('|')})\\b`, 'gi'), '0') : f[i]
    const bad = sansNoms.match(/[^0-9*,/-]/)
    if (bad) return `Caractère non permis par le cron du serveur : « ${bad[0]} ».`
    try {
      valeurs(f[i], c)
    } catch (e) {
      return (e as Error).message
    }
  }
  try {
    CronExpressionParser.parse(h, { tz: 'UTC' })
  } catch (e) {
    return `Horaire invalide : ${(e as Error).message}`
  }
  return null
}

/** Les exécutions dans [from, to[, au plus `max`. */
export function occurrences(horaire: string, from: number, to: number, tz: string, max = 500): number[] {
  const e = expression(horaire)
  if (!e || valideHoraire(horaire)) return []
  try {
    const it = CronExpressionParser.parse(e, { currentDate: new Date(from), endDate: new Date(to), tz })
    const out: number[] = []
    while (out.length < max && it.hasNext()) {
      const t = it.next().getTime()
      if (t >= to) break
      out.push(t)
    }
    return out
  } catch {
    return []
  }
}

export function prochaine(horaire: string, now: number, tz: string): number | null {
  return occurrences(horaire, now, now + 400 * 86_400_000, tz, 1)[0] ?? null
}

/** La dernière exécution prévue avant `now`. */
export function precedente(horaire: string, now: number, tz: string): number | null {
  const e = expression(horaire)
  if (!e || valideHoraire(horaire)) return null
  try {
    return CronExpressionParser.parse(e, { currentDate: new Date(now), tz }).prev().getTime()
  } catch {
    return null
  }
}

/** L'intervalle habituel entre deux exécutions (médiane, en minutes). */
export function intervalleMin(horaire: string, now: number, tz: string): number | null {
  const e = expression(horaire)
  if (!e) return null
  const t = occurrences(horaire, now, now + 400 * 86_400_000, tz, 9)
  if (t.length < 2) return null
  const gaps = t.slice(1).map((x, i) => (x - t[i]) / 60_000).sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)]
}

/* ---------- Fréquence en clair ---------- */

const parts = new Map<string, Intl.DateTimeFormat>()
/** Décalage (minutes) d'un fuseau par rapport à l'UTC à l'instant t. */
export function decalage(tz: string, t: number): number {
  let f = parts.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    parts.set(tz, f)
  }
  const p: Record<string, number> = {}
  for (const x of f.formatToParts(new Date(t))) if (x.type !== 'literal') p[x.type] = Number(x.value)
  const mur = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute)
  return Math.round((mur - Math.floor(t / 60_000) * 60_000) / 60_000)
}

const deux = (n: number) => String(n).padStart(2, '0')
const et = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} et ${xs[xs.length - 1]}`)

function joursPhrase(js: number[]): string {
  const s = [...new Set(js)].sort((a, b) => a - b)
  if (s.length === 7) return 'chaque jour'
  if (s.join() === '1,2,3,4,5') return 'du lundi au vendredi'
  if (s.join() === '0,6') return 'la fin de semaine'
  if (s.length === 1) return `chaque ${JOURS[s[0]]}`
  const contigu = s.every((v, i) => i === 0 || v === s[i - 1] + 1)
  if (contigu && s.length >= 3) return `du ${JOURS[s[0]]} au ${JOURS[s[s.length - 1]]}`
  return et(s.map((j) => JOURS[j]))
}

function datesPhrase(ds: number[]): string {
  const n = (d: number) => (d === 1 ? '1er' : String(d))
  const contigu = ds.every((v, i) => i === 0 || v === ds[i - 1] + 1)
  if (ds.length === 1) return `le ${n(ds[0])}`
  if (contigu && ds.length >= 3) return `du ${n(ds[0])} au ${ds[ds.length - 1]}`
  return `les ${et(ds.map(n))}`
}

/**
 * La fréquence en clair : « aux 2 min », « chaque jour à 02:30 », « chaque dimanche à 05:00 ».
 * Les heures sont converties du fuseau du cron (`tz`) à celui du Québec, avec le décalage de la prochaine exécution.
 */
export function frequence(horaire: string, o: { tz: string; now: number }): string {
  const brut = horaire.trim()
  if (brut.toLowerCase() === '@reboot') return 'au démarrage'
  const e = expression(brut)
  const repli = `selon « ${brut} »`
  if (!e || valideHoraire(brut)) return repli
  const [m, h, dom, mon, dow] = e.split(/\s+/)
  let mv: number[], hv: number[], domv: number[], monv: number[], dowv: number[]
  try {
    ;[mv, hv, domv, monv, dowv] = [m, h, dom, mon, dow].map((f, i) => valeurs(f, CHAMPS[i]))
  } catch {
    return repli
  }
  const tous = (f: string) => f === '*'
  const pas = (f: string) => f.match(/^\*\/(\d+)$/)?.[1]

  // Plusieurs fois par heure, toutes les heures
  if (tous(h) && tous(dom) && tous(mon) && tous(dow)) {
    if (tous(m)) return 'chaque minute'
    if (pas(m)) return `aux ${pas(m)} min`
    const delta = (decalage(QUEBEC, o.now) - decalage(o.tz, o.now)) % 60
    const mins = mv.map((x) => (((x + delta) % 60) + 60) % 60).sort((a, b) => a - b)
    return `chaque heure à ${et(mins.map((x) => ':' + deux(x)))}`
  }
  if (pas(h) && mv.length === 1 && tous(dom) && tous(mon) && tous(dow)) return `aux ${pas(h)} h, à :${deux(mv[0])}`

  if (tous(h) || mv.length * hv.length > 6) return repli
  const suivante = prochaine(brut, o.now, o.tz)
  if (suivante === null) return repli
  const delta = decalage(QUEBEC, suivante) - decalage(o.tz, suivante)
  const heures: Array<{ min: number; jour: number }> = []
  for (const hh of hv)
    for (const mm of mv) {
      const t = hh * 60 + mm + delta
      heures.push({ min: ((t % 1440) + 1440) % 1440, jour: Math.floor(t / 1440) })
    }
  const decal = new Set(heures.map((x) => x.jour))
  const mins = [...new Set(heures.map((x) => x.min))].sort((a, b) => a - b)
  const quand = mins.length <= 4 ? et(mins.map((x) => `${deux(Math.floor(x / 60))}:${deux(x % 60)}`)) : null
  const a = quand ? ` à ${quand}` : ''
  const fois = quand ? '' : `${mins.length} fois par jour`

  if (tous(dom) && tous(mon) && tous(dow)) return quand ? `chaque jour${a}` : fois
  if (decal.size !== 1 || !quand) return repli
  const j = [...decal][0]

  if (tous(dom) && tous(mon)) return `${joursPhrase(dowv.map((d) => (((d + j) % 7) + 7) % 7))}${a}`
  if (!tous(dom) && tous(dow)) {
    const ds = domv.map((d) => d + j)
    if (ds.some((d) => d < 1 || d > 31)) return repli
    if (tous(mon)) return `${datesPhrase(ds)} de chaque mois${a}`
    if (ds.length === 1 && monv.length === 1) return `le ${ds[0] === 1 ? '1er' : ds[0]} ${MOIS[monv[0] - 1]}${a}`
    return `${datesPhrase(ds)} de ${et(monv.map((x) => MOIS[x - 1]))}${a}`
  }
  return repli
}
