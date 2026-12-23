/**
 * Lecture (seule) de la crontab de l’utilisateur : sessions tmux lancées au démarrage et watchdogs/workers fréquents.
 * On ne modifie jamais la crontab et on ne lance jamais une de ses tâches.
 */
import { basename, dirname } from 'node:path'

/** Une session tmux créée par une ligne @reboot. `args` recrée la session (toujours détachée). */
export type TmuxSpec = { name: string; args: string[]; cwd?: string; command?: string; line: string }

/** Un watchdog ou un worker cron. `period` en minutes ; `log` = fichier où il écrit (redirection de la ligne). */
export type WorkerSpec = { name: string; period: number; log?: string; command: string; line: string }

export type CronScan = { tmux: TmuxSpec[]; workers: WorkerSpec[] }

export type CronOptions = {
  /** Période maximale (minutes) pour qu'une ligne compte comme worker. Défaut 30. */
  maxPeriod?: number
  /** Motif (insensible à la casse) qui reconnaît un worker. Défaut : watchdog|worker. */
  match?: string
  /** Bouts de commande qui ajoutent une ligne, quelle que soit sa forme ou sa période. */
  extra?: string[]
}

/** Un nom sans danger pour tmux, un nom de fichier ou une étiquette. */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/

/** Découpe une ligne comme le ferait sh (guillemets simples, doubles, barre oblique inverse). */
export function shellWords(s: string): string[] {
  const out: string[] = []
  let cur = ''
  let has = false
  let q: '"' | "'" | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q === "'") {
      if (c === "'") q = null
      else cur += c
    } else if (q === '"') {
      if (c === '"') q = null
      else if (c === '\\' && i + 1 < s.length && '"\\$`'.includes(s[i + 1])) cur += s[++i]
      else cur += c
    } else if (c === "'" || c === '"') {
      q = c
      has = true
    } else if (c === '\\' && i + 1 < s.length) {
      cur += s[++i]
      has = true
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur)
      cur = ''
      has = false
    } else {
      cur += c
    }
  }
  if (has || cur) out.push(cur)
  return out
}

const SPECIAL: Record<string, number> = { '@hourly': 60, '@daily': 1440, '@midnight': 1440, '@weekly': 10080, '@monthly': 43200, '@yearly': 525600, '@annually': 525600 }

/** Période approximative (minutes) d'une ligne cron : sert seulement à juger « vu il y a N min ». */
export function periodMinutes(f: string[]): number {
  const [min, hour, dom, mon, dow] = f
  const everyDay = dom === '*' && mon === '*' && dow === '*'
  if (hour === '*' && everyDay) {
    if (min === '*') return 1
    const step = /^\*\/(\d+)$/.exec(min)
    if (step) return Math.max(1, Number(step[1]))
    if (/^\d+(,\d+)+$/.test(min)) return Math.round(60 / min.split(',').length)
    return 60
  }
  const hstep = /^\*\/(\d+)$/.exec(hour)
  if (hstep && everyDay) return 60 * Number(hstep[1])
  if (everyDay) return 1440
  return 10080
}

/** Le fichier où la commande envoie sa sortie (« >> fichier » ou « > fichier »), s'il y en a un. */
export function redirectTarget(command: string): string | undefined {
  const words = shellWords(command)
  for (let i = 0; i < words.length; i++) {
    const m = /^1?>>?(.*)$/.exec(words[i])
    if (!m) continue
    const target = m[1] || words[i + 1]
    if (target && !target.startsWith('&') && target.startsWith('/')) return target
  }
  return undefined
}

const INTERP = new Set(['bash', 'sh', 'zsh', 'python', 'python3', 'node', 'env', 'nice', 'ionice', 'flock', 'timeout'])
const GENERIC = new Set(['watchdog', 'worker', 'run', 'start', 'main', 'index', 'script', 'cron', 'job'])

/** Un nom lisible : le journal (crm-worker.log → crm-worker), sinon le script, sinon son dossier. */
export function nameOf(command: string, log?: string): string {
  if (log) return basename(log).replace(/\.(log|txt|out)$/i, '')
  const segments = command.split(/&&|;|\|\|/)
  const words = shellWords(segments[segments.length - 1].trim())
  let script = words.find((w) => !INTERP.has(basename(w)) && !w.startsWith('-') && !/^[A-Z_]+=/.test(w)) ?? words[0] ?? 'tache'
  const base = basename(script).replace(/\.[a-z0-9]+$/i, '')
  if (GENERIC.has(base.toLowerCase()) && script.includes('/')) return basename(dirname(script))
  return base
}

/** Lit la ligne « tmux new-session … » d'un @reboot. */
function parseTmux(command: string, line: string): TmuxSpec | null {
  const w = shellWords(command)
  if (!w.length || basename(w[0]) !== 'tmux') return null
  const sub = w.findIndex((x) => x === 'new-session' || x === 'new')
  if (sub < 0) return null
  let name: string | undefined
  let cwd: string | undefined
  let window: string | undefined
  const rest: string[] = []
  for (let i = sub + 1; i < w.length; i++) {
    const a = w[i]
    if (rest.length) {
      rest.push(a)
    } else if (a === '-s') name = w[++i]
    else if (a === '-c') cwd = w[++i]
    else if (a === '-n') window = w[++i]
    else if (a === '-x' || a === '-y' || a === '-t' || a === '-F' || a === '-e' || a === '-f') i++
    else if (/^-[ADEPXd]+$/.test(a)) continue
    else rest.push(a)
  }
  if (!name || !SAFE_NAME.test(name)) return null
  const args = ['new-session', '-d', '-s', name]
  if (window) args.push('-n', window)
  if (cwd) args.push('-c', cwd)
  args.push(...rest)
  return { name, args, cwd, command: rest.length ? rest.join(' ') : undefined, line }
}

/** Trouve les permanentes de la crontab. */
export function parseCrontab(text: string, opts: CronOptions = {}): CronScan {
  const maxPeriod = opts.maxPeriod ?? 30
  let re: RegExp
  try {
    re = new RegExp(opts.match ?? 'watchdog|worker', 'i')
  } catch {
    re = /watchdog|worker/i
  }
  const extra = (opts.extra ?? []).filter((x) => typeof x === 'string' && x.length > 0)
  const tmux: TmuxSpec[] = []
  const workers: WorkerSpec[] = []
  const names = new Set<string>()
  const seenCommands = new Set<string>()

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)) continue
    let period: number
    let command: string
    const at = /^(@\w+)\s+(.+)$/.exec(line)
    if (at) {
      if (at[1] === '@reboot') {
        const t = parseTmux(at[2], line)
        if (t && !tmux.some((x) => x.name === t.name)) tmux.push(t)
        continue
      }
      period = SPECIAL[at[1]] ?? 1440
      command = at[2]
    } else {
      const m = /^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line)
      if (!m || !/^[\d*]/.test(m[1])) continue
      period = periodMinutes(m.slice(1, 6))
      command = m[6]
    }
    const forced = extra.some((x) => command.includes(x))
    if (!forced && !(period <= maxPeriod && re.test(command))) continue
    if (seenCommands.has(command)) continue
    seenCommands.add(command)
    const log = redirectTarget(command)
    let name = nameOf(command, log)
    if (!SAFE_NAME.test(name)) name = 'tache'
    let unique = name
    for (let k = 2; names.has(unique); k++) unique = `${name}-${k}`
    names.add(unique)
    workers.push({ name: unique, period, log, command, line })
  }
  return { tmux, workers }
}
