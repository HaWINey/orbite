/**
 * Les sondes : chacune lit un état, sans jamais rien changer. Les programmes sont lancés par `run`
 * (execFile, arguments en tableau) : en test, `run` est un faux.
 */
import { stat } from 'node:fs/promises'
import type { Run } from '../../../server/src/types.ts'
import type { TmuxSpec, WorkerSpec } from './cron.ts'

export type PermKind = 'tmux' | 'worker' | 'container' | 'service'
/** ok = vert · warn = jaune (à surveiller) · bad = rouge (tombée) · unknown = on ne sait pas (gris, jamais une alerte) */
export type PermState = 'ok' | 'warn' | 'bad' | 'unknown'

export type Perm = {
  /** `<kind>:<name>` */
  id: string
  kind: PermKind
  name: string
  state: PermState
  /** L'état en mots, pour l’utilisateur (sans heure : l'écran les met à l'heure du Québec). */
  detail: string
  /** En marche depuis (ms). */
  since?: number
  /** Worker : dernière trace de vie (ms) et période attendue (minutes). */
  seenAt?: number
  period?: number
  /** D'où vient la permanente : ligne cron, fichier de journal, unité… */
  source?: string
  /** Un bouton « Redémarrer » a du sens. */
  restart: boolean
}

/** Une session tmux voulue : de la crontab (@reboot) ou de la config. */
export type TmuxWanted = { name: string; args: string[]; source: string }

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/* ---------- tmux ---------- */

export type TmuxLive = Map<string, { created: number; attached: number }> | null

/** Les sessions tmux en vie (null = tmux injoignable). Aucun serveur tmux = aucune session. */
export async function readTmux(run: Run): Promise<TmuxLive> {
  try {
    const r = await run('tmux', ['list-sessions', '-F', '#{session_name}\t#{session_created}\t#{session_attached}'], { timeout: 5000 })
    const live = new Map<string, { created: number; attached: number }>()
    if (r.code !== 0) return /no server running|error connecting|no sessions/i.test(r.stderr) ? live : null
    for (const l of r.stdout.split('\n')) {
      const [name, created, attached] = l.split('\t')
      if (name) live.set(name, { created: Number(created) * 1000 || 0, attached: Number(attached) || 0 })
    }
    return live
  } catch {
    return null
  }
}

export function tmuxPerms(wanted: TmuxWanted[], live: TmuxLive): Perm[] {
  return wanted.map((w) => {
    const base = { id: `tmux:${w.name}`, kind: 'tmux' as const, name: w.name, source: w.source, restart: true }
    if (!live) return { ...base, state: 'unknown', detail: 'tmux ne répond pas' }
    const s = live.get(w.name)
    if (!s) return { ...base, state: 'bad', detail: 'session absente' }
    return { ...base, state: 'ok', detail: s.attached ? 'en marche · ouverte' : 'en marche', since: s.created || undefined }
  })
}

export function tmuxFromCron(t: TmuxSpec): TmuxWanted {
  return { name: t.name, args: t.args, source: t.line }
}

/* ---------- Docker ---------- */

const DOCKER_FMT = '{{.Name}}\t{{.State.Status}}\t{{if .State.Health}}{{.State.Health.Status}}{{end}}\t{{.State.StartedAt}}\t{{.State.ExitCode}}'

const DOCKER_WORDS: Record<string, string> = {
  created: 'créé, jamais démarré',
  restarting: 'redémarre',
  removing: 'en suppression',
  paused: 'en pause',
  exited: 'arrêté',
  dead: 'mort',
}

export async function containerPerms(run: Run, names: string[]): Promise<Perm[]> {
  if (!names.length) return []
  const base = (name: string) => ({ id: `container:${name}`, kind: 'container' as const, name, source: `conteneur ${name}`, restart: true })
  let out: string
  try {
    const r = await run('docker', ['inspect', '--type', 'container', '--format', DOCKER_FMT, ...names], { timeout: 10_000 })
    out = r.stdout
    if (r.code !== 0 && !out.trim() && !/no such (object|container)/i.test(r.stderr)) {
      return names.map((n) => ({ ...base(n), state: 'unknown' as const, detail: 'Docker ne répond pas' }))
    }
  } catch (e) {
    return names.map((n) => ({ ...base(n), state: 'unknown' as const, detail: `Docker ne répond pas (${errText(e)})` }))
  }
  const found = new Map<string, string[]>()
  for (const l of out.split('\n')) {
    const f = l.split('\t')
    if (f.length >= 5) found.set(f[0].replace(/^\//, ''), f)
  }
  return names.map((n): Perm => {
    const f = found.get(n)
    if (!f) return { ...base(n), state: 'bad', detail: 'introuvable' }
    const [, status, health, startedAt, exit] = f
    const since = Date.parse(startedAt) || undefined
    if (status === 'running') {
      if (health === 'unhealthy') return { ...base(n), state: 'warn', detail: 'en marche · en mauvaise santé', since }
      if (health === 'starting') return { ...base(n), state: 'warn', detail: 'démarre', since }
      return { ...base(n), state: 'ok', detail: health === 'healthy' ? 'en marche · en santé' : 'en marche', since }
    }
    if (status === 'restarting') return { ...base(n), state: 'warn', detail: DOCKER_WORDS.restarting }
    const code = Number(exit)
    const word = DOCKER_WORDS[status] ?? status
    return { ...base(n), state: 'bad', detail: status === 'exited' ? `${word} (code ${code})` : word }
  })
}

/* ---------- systemd (utilisateur) ---------- */

export const unitName = (s: string) => (/\.(service|timer|socket|target|path)$/.test(s) ? s : `${s}.service`)

function parseSystemdTime(s: string | undefined): number | undefined {
  const m = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC/.exec(s ?? '')
  return m ? Date.parse(`${m[1]}T${m[2]}Z`) : undefined
}

export async function servicePerms(run: Run, services: string[]): Promise<Perm[]> {
  if (!services.length) return []
  const units = services.map(unitName)
  const base = (name: string, unit: string) => ({ id: `service:${name}`, kind: 'service' as const, name, source: unit, restart: true })
  let blocks: Array<Record<string, string>> = []
  try {
    const r = await run(
      'systemctl',
      ['--user', 'show', '--property=Id,LoadState,ActiveState,SubState,Result,ActiveEnterTimestamp', '--', ...units],
      { timeout: 5000, env: { ...process.env, SYSTEMD_COLORS: '0', LC_ALL: 'C' } },
    )
    if (r.code !== 0 && !r.stdout.trim()) throw new Error(r.stderr.trim() || `code ${r.code}`)
    blocks = r.stdout.split(/\n\s*\n/).map((b) => Object.fromEntries(b.split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])))
  } catch (e) {
    return services.map((s, i) => ({ ...base(s, units[i]), state: 'unknown' as const, detail: `systemd ne répond pas (${errText(e)})` }))
  }
  return services.map((s, i): Perm => {
    const unit = units[i]
    const b = blocks.find((x) => x.Id === unit) ?? blocks[i] ?? {}
    if (b.LoadState === 'not-found') return { ...base(s, unit), state: 'bad', detail: 'unité introuvable' }
    switch (b.ActiveState) {
      case 'active':
        return { ...base(s, unit), state: 'ok', detail: b.SubState === 'running' ? 'actif' : `actif (${b.SubState})`, since: parseSystemdTime(b.ActiveEnterTimestamp) }
      case 'activating':
      case 'reloading':
        return { ...base(s, unit), state: 'warn', detail: 'démarre' }
      case 'deactivating':
        return { ...base(s, unit), state: 'warn', detail: 's’arrête' }
      case 'failed':
        return { ...base(s, unit), state: 'bad', detail: b.Result && b.Result !== 'success' ? `en échec (${b.Result})` : 'en échec' }
      case 'inactive':
        return { ...base(s, unit), state: 'bad', detail: 'arrêté' }
      default:
        return { ...base(s, unit), state: 'unknown', detail: b.ActiveState ? `état ${b.ActiveState}` : 'état inconnu' }
    }
  })
}

/* ---------- Workers cron ---------- */

/** Âge acceptable : ok jusqu'à 2 périodes (+1 min), à surveiller jusqu'à 4 (+2 min), tombé au-delà. */
export function workerState(ageMin: number, period: number): PermState {
  if (ageMin <= 2 * period + 1) return 'ok'
  if (ageMin <= 4 * period + 2) return 'warn'
  return 'bad'
}

async function mtime(path: string | undefined): Promise<number | undefined> {
  if (!path) return undefined
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return undefined
  }
}

/**
 * Dernières exécutions connues (journal de cron, lecture seule) : commande → ms.
 * `minutes` = fenêtre de lecture. null = journal illisible.
 */
export async function readCronJournal(run: Run, minutes: number): Promise<Map<string, number> | null> {
  try {
    const r = await run('journalctl', ['-u', 'cron', '--since', `-${Math.ceil(minutes)}min`, '-o', 'short-unix', '--no-pager', '-q'], { timeout: 10_000, maxBuffer: 32 * 1024 * 1024 })
    if (r.code !== 0) return null
    const last = new Map<string, number>()
    for (const l of r.stdout.split('\n')) {
      const m = /^(\d+(?:\.\d+)?)\s.*\bCMD \((.*)\)\s*$/.exec(l)
      if (m) last.set(m[2], Math.round(Number(m[1]) * 1000))
    }
    return last
  } catch {
    return null
  }
}

/** États des workers. `journal` (facultatif) complète un journal de sortie absent ou vieux. */
export async function workerPerms(
  workers: WorkerSpec[],
  now: number,
  journal: () => Promise<Map<string, number> | null>,
): Promise<Perm[]> {
  const seen = await Promise.all(workers.map((w) => mtime(w.log)))
  let j: Map<string, number> | null | undefined
  const out: Perm[] = []
  for (let i = 0; i < workers.length; i++) {
    const w = workers[i]
    let seenAt = seen[i]
    if (seenAt === undefined || workerState((now - seenAt) / 60_000, w.period) !== 'ok') {
      if (j === undefined) j = await journal()
      const fromJournal = j?.get(w.command)
      if (fromJournal !== undefined && (seenAt === undefined || fromJournal > seenAt)) seenAt = fromJournal
    }
    const base = { id: `worker:${w.name}`, kind: 'worker' as const, name: w.name, period: w.period, source: w.log ?? w.line, restart: false }
    if (seenAt === undefined) {
      out.push({ ...base, state: 'unknown', detail: w.log ? 'aucune trace (journal absent)' : 'aucune trace récente' })
      continue
    }
    const state = workerState((now - seenAt) / 60_000, w.period)
    out.push({ ...base, state, seenAt, detail: state === 'ok' ? 'vu récemment' : state === 'warn' ? 'en retard' : 'ne donne plus signe de vie' })
  }
  return out
}
