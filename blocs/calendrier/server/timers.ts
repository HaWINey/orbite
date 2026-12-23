/**
 * Les timers systemd (système et --user) : `systemctl list-timers --all --output=json`, puis un seul
 * `systemctl show` pour la fréquence (OnCalendar, OnUnitActiveSec…) et le résultat du dernier passage.
 */
import type { Run } from '../../../server/src/types.ts'
import { QUEBEC, decalage } from './horaire.ts'

export type Portee = 'systeme' | 'utilisateur'
export type Timer = {
  unite: string
  active: string
  portee: Portee
  prochaine: number | null
  derniere: number | null
  frequence: string
  resultat: 'ok' | 'erreur' | 'inconnu'
  detail?: string
}

type Brut = { unit: string; activates: string; next: number | null; last: number | null }

const us = (v: unknown) => (typeof v === 'number' && v > 0 ? Math.floor(v / 1000) : null)

export function lireListe(json: string): Brut[] {
  const a = JSON.parse(json) as Array<Record<string, unknown>>
  if (!Array.isArray(a)) return []
  return a
    .filter((x) => typeof x.unit === 'string')
    .map((x) => ({ unit: String(x.unit), activates: String(x.activates ?? ''), next: us(x.next), last: us(x.last) }))
}

/** Les blocs « Clé=valeur » de `systemctl show a b c`, séparés par une ligne vide, rangés par Id. */
export function lireShow(sortie: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>()
  for (const bloc of sortie.split(/\n\s*\n/)) {
    const p: Record<string, string> = {}
    for (const l of bloc.split('\n')) {
      const i = l.indexOf('=')
      if (i <= 0) continue
      const k = l.slice(0, i)
      p[k] = p[k] ? `${p[k]} ${l.slice(i + 1)}` : l.slice(i + 1)
    }
    if (p.Id) out.set(p.Id, p)
  }
  return out
}

const UNITES: Array<[RegExp, string]> = [
  [/(\d+)\s*(?:us|usec)\b/g, '$1 µs'],
  [/(\d+)\s*(?:ms|msec)\b/g, '$1 ms'],
  [/(\d+)\s*(?:s|sec|second|seconds)\b/g, '$1 s'],
  [/(\d+)\s*(?:m|min|minute|minutes)\b/g, '$1 min'],
  [/(\d+)\s*(?:h|hr|hour|hours)\b/g, '$1 h'],
  [/(\d+)\s*(?:d|day|days)\b/g, '$1 j'],
  [/(\d+)\s*(?:w|week|weeks)\b/g, '$1 sem.'],
  [/(\d+)\s*(?:month|months|M)\b/g, '$1 mois'],
  [/(\d+)\s*(?:y|year|years)\b/g, '$1 an'],
]
export const duree = (s: string) => UNITES.reduce((acc, [re, r]) => acc.replace(re, r), s.trim())

const JOURS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const JOURS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']

const CAL: Record<string, string> = {
  minutely: 'chaque minute',
  hourly: 'chaque heure',
  daily: 'chaque jour',
  weekly: 'chaque semaine',
  monthly: 'chaque mois',
  yearly: 'chaque année',
  annually: 'chaque année',
  quarterly: 'chaque trimestre',
  semiannually: 'deux fois par année',
}

/** « { OnCalendar=*-*-* 06,18:00:00 ; next_elapse=… } » et « { OnUnitActiveSec=15min ; … } » en clair. */
export function frequenceTimer(calendrier: string, monotone: string, o: { tz: string; now: number } = { tz: 'UTC', now: Date.now() }): string {
  const phrases: string[] = []
  const delta = decalage(QUEBEC, o.now) - decalage(o.tz, o.now)
  const hhmm = (h: number, m: number) => {
    const t = (((h * 60 + m + delta) % 1440) + 1440) % 1440
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
  }
  for (const m of calendrier.matchAll(/OnCalendar=([^;}]+)/g)) {
    const e = m[1].trim().replace(/^\*-\*-\*\s+/, '')
    const mots = e.toLowerCase()
    let r: RegExpMatchArray | null
    if (CAL[mots]) phrases.push(CAL[mots])
    else if ((r = e.match(/^\*:\d{1,2}\/(\d+)(?::\d{2})?$/))) phrases.push(`aux ${Number(r[1])} min`)
    else if ((r = e.match(/^\*:(\d{1,2})(?::\d{2})?$/))) phrases.push(`chaque heure à :${r[1].padStart(2, '0')}`)
    else if ((r = e.match(/^([\d,]+):(\d{1,2})(?::\d{2})?$/))) {
      const hs = r[1].split(',').map(Number)
      const ts = [...new Set(hs.map((h) => hhmm(h, Number(r![2]))))].sort()
      phrases.push(`chaque jour à ${ts.length > 1 ? `${ts.slice(0, -1).join(', ')} et ${ts[ts.length - 1]}` : ts[0]}`)
    } else if ((r = e.match(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(?:\*-\*-\*\s+)?(\d{1,2}):(\d{1,2})(?::\d{2})?$/))) {
      const t = Number(r[2]) * 60 + Number(r[3]) + delta
      const j = (((JOURS_EN.indexOf(r[1]) + Math.floor(t / 1440)) % 7) + 7) % 7
      phrases.push(`chaque ${JOURS_FR[j]} à ${hhmm(Number(r[2]), Number(r[3]))}`)
    } else phrases.push(`OnCalendar ${m[1].trim()}`)
  }
  for (const m of monotone.matchAll(/(On\w+?)U?Sec=([^;}]+)/g)) {
    const [k, v] = [m[1] + 'Sec', duree(m[2])]
    if (k === 'OnUnitActiveSec' || k === 'OnUnitInactiveSec') phrases.push(`aux ${v}`)
    else if (k === 'OnBootSec' || k === 'OnStartupSec') phrases.push(`${v} après le démarrage`)
    else phrases.push(`${k} ${v}`)
  }
  return [...new Set(phrases)].join(' · ') || 'à la demande'
}

async function portee(run: Run, p: Portee, o: { tz: string; now: number }): Promise<Timer[]> {
  const base = p === 'utilisateur' ? ['--user'] : []
  const liste = await run('systemctl', [...base, 'list-timers', '--all', '--output=json', '--no-pager'])
  if (liste.code !== 0) throw new Error(liste.stderr.trim() || `systemctl list-timers a échoué (code ${liste.code})`)
  const bruts = lireListe(liste.stdout || '[]')
  if (!bruts.length) return []
  const unites = bruts.flatMap((b) => [b.unit, b.activates].filter(Boolean))
  const show = await run('systemctl', [
    ...base, 'show', '--no-pager', '-p', 'Id,TimersCalendar,TimersMonotonic,Result,ExecMainStatus', ...unites,
  ])
  const infos = lireShow(show.stdout)
  return bruts.map((b) => {
    const t = infos.get(b.unit) ?? {}
    const s = infos.get(b.activates) ?? {}
    const res = s.Result
    const code = s.ExecMainStatus
    const resultat: Timer['resultat'] = !b.last || !res ? 'inconnu' : res === 'success' && (!code || code === '0') ? 'ok' : 'erreur'
    return {
      unite: b.unit,
      active: b.activates,
      portee: p,
      prochaine: b.next,
      derniere: b.last,
      frequence: frequenceTimer(t.TimersCalendar ?? '', t.TimersMonotonic ?? '', o),
      resultat,
      ...(resultat === 'erreur' ? { detail: code && code !== '0' ? `code ${code}` : res } : {}),
    }
  })
}

/** Tous les timers, système puis utilisateur. Les erreurs (systemctl absent…) sont rendues à part. */
export async function lireTimers(run: Run, o: { tz: string; now: number }): Promise<{ timers: Timer[]; erreurs: string[] }> {
  const timers: Timer[] = []
  const erreurs: string[] = []
  for (const p of ['systeme', 'utilisateur'] as const) {
    try {
      timers.push(...(await portee(run, p, o)))
    } catch (e) {
      erreurs.push(`Timers ${p === 'systeme' ? 'du système' : 'de l’utilisateur'} illisibles : ${(e as Error).message}`)
    }
  }
  return { timers, erreurs }
}
