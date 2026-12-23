/**
 * tmux vu par Orbite : toujours par execFile (ctx.run), arguments en tableau, jamais de shell.
 * Les sessions sont PARTAGÉES avec celles de l’utilisateur (socket par défaut) ; les tests utilisent leur propre socket (-L).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Run } from '../../../server/src/types.ts'

export type TmuxSession = {
  name: string
  windows: number
  attached: number
  /** ms (tmux donne des secondes) */
  createdAt: number
  /** #{pane_current_command} du panneau actif : « bash » au repos, « node », « vim »… */
  command: string
  path: string
}

export const FORMAT = [
  '#{session_name}',
  '#{session_windows}',
  '#{session_attached}',
  '#{session_created}',
  '#{pane_current_command}',
  '#{pane_current_path}',
].join('\t')

export function parseTmuxList(stdout: string): TmuxSession[] {
  const out: TmuxSession[] = []
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    const [name, windows, attached, created, command, ...path] = line.split('\t')
    if (!name || path.length === 0 || !/^\d+$/.test(windows ?? '')) continue
    out.push({
      name,
      windows: Number(windows),
      attached: Number(attached) || 0,
      createdAt: (Number(created) || 0) * 1000,
      command: command ?? '',
      path: path.join('\t'),
    })
  }
  return out
}

/**
 * Nom de session sûr : [A-Za-z0-9._-] sans « . » ni « : » (tmux s'en sert comme séparateurs),
 * espaces → « - », accents retirés, 40 caractères au plus, jamais de tiret au début (pas une option). null si vide.
 */
export function sanitizeSessionName(raw: string): string | null {
  const s = String(raw ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
  return s ? s : null
}

const SHELLS = new Set(['bash', 'zsh', 'sh', 'fish', 'dash', 'ksh', 'tcsh', 'login'])
/** Le panneau attend une commande (le shell est au premier plan). */
export function isIdleShell(command: string): boolean {
  return SHELLS.has(command.replace(/^-/, ''))
}

export function tailLines(text: string, n: number): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.length > 0)
    .slice(-n)
    .map((l) => (l.length > 160 ? l.slice(0, 160) : l))
}

/** Le PATH d'une session Ubuntu normale (/etc/environment) ; le shell de connexion ajoute ~/.local/bin, fnm… */
export const SYSTEM_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games:/usr/local/games:/snap/bin'

/** Ce qui appartient au service systemd d'Orbite (ou à npm, ou au tmux d'où Orbite a été lancé) et pas aux shells de l’utilisateur. */
const SERVICE_VARS = new Set([
  'NODE_ENV',
  'TMUX',
  'TMUX_PANE',
  'INVOCATION_ID',
  'JOURNAL_STREAM',
  'MANAGERPID',
  'SYSTEMD_EXEC_PID',
  'NOTIFY_SOCKET',
  'WATCHDOG_PID',
  'WATCHDOG_USEC',
  'LISTEN_PID',
  'LISTEN_FDS',
  'LISTEN_FDNAMES',
  'MAINPID',
  'MEMORY_PRESSURE_WATCH',
  'MEMORY_PRESSURE_WRITE',
  'CREDENTIALS_DIRECTORY',
  'RUNTIME_DIRECTORY',
  'STATE_DIRECTORY',
  'CACHE_DIRECTORY',
  'LOGS_DIRECTORY',
  'CONFIGURATION_DIRECTORY',
])

/**
 * L'environnement normal de l’utilisateur, pour un serveur tmux (et tous les shells qu'il ouvrira) :
 * sans NODE_ENV=production, sans le PATH réduit du service, sans les variables de systemd, d'npm ni d'Orbite.
 */
export function cleanTmuxEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || SERVICE_VARS.has(k) || k.startsWith('npm_') || k.startsWith('ORBITE_')) continue
    env[k] = v
  }
  env.PATH = SYSTEM_PATH
  env.LANG ??= 'C.UTF-8'
  return env
}

export type TmuxOptions = {
  /**
   * Créer les sessions par `systemd-run --user --scope --collect` : si c'est cette commande qui démarre le serveur
   * tmux, il vit dans sa propre unité, pas dans le cgroup d'orbite.service (un redémarrage d'Orbite ne le tue pas).
   */
  scope?: boolean
  /** L'environnement donné à la commande qui peut démarrer le serveur tmux (cleanTmuxEnv() par défaut). */
  env?: Record<string, string>
}

export class Tmux {
  private scope: boolean
  private env: Record<string, string>
  constructor(
    private run: Run,
    /** Socket tmux à part (-L) : seulement pour les tests. Sinon, le serveur tmux de l’utilisateur. */
    readonly socket?: string,
    opts: TmuxOptions = {},
  ) {
    this.scope = opts.scope ?? false
    this.env = opts.env ?? cleanTmuxEnv()
  }

  /** Les arguments complets pour tmux (avec -L si besoin) ; sert aussi au pty. */
  args(...a: string[]): string[] {
    return this.socket ? ['-L', this.socket, ...a] : a
  }

  private exec(...a: string[]) {
    return this.run('tmux', this.args(...a), { timeout: 5000 })
  }

  async listSessions(): Promise<TmuxSession[]> {
    const r = await this.exec('list-sessions', '-F', FORMAT)
    // Code 1 : « no server running » → aucune session.
    return r.code === 0 ? parseTmuxList(r.stdout) : []
  }

  async hasSession(name: string): Promise<boolean> {
    return (await this.exec('has-session', '-t', `=${name}`)).code === 0
  }

  /**
   * new-session est la seule commande d'Orbite qui peut DÉMARRER le serveur tmux (après un redémarrage de la machine,
   * Orbite part avant que l’utilisateur se connecte) : elle passe donc par systemd-run --scope, avec l'environnement de l’utilisateur.
   */
  async createSession(name: string, cwd: string): Promise<void> {
    const tmuxArgs = this.args('new-session', '-d', '-s', name, '-c', cwd)
    const r = this.scope
      ? await this.run('systemd-run', ['--user', '--scope', '--collect', '--quiet', '--', 'tmux', ...tmuxArgs], {
          timeout: 10_000,
          env: this.env,
        })
      : await this.run('tmux', tmuxArgs, { timeout: 5000, env: this.env })
    if (r.code !== 0) throw new Error(`tmux n'a pas pu créer « ${name} » : ${r.stderr.trim() || `code ${r.code}`}`)
  }

  /**
   * Lance Claude Code dans le shell de la session, comme si l’utilisateur tapait « claude » : le PATH est celui de son shell,
   * et quand Claude se ferme, le terminal reste ouvert.
   */
  async startClaude(name: string, args: string[] = []): Promise<void> {
    const line = ['claude', ...args.map(quote)].join(' ')
    if (args.length) {
      const w = await this.exec('send-keys', '-t', `=${name}:`, '-l', '--', line)
      if (w.code !== 0) throw new Error(`tmux n'a pas pu lancer Claude dans « ${name} » : ${w.stderr.trim() || `code ${w.code}`}`)
    }
    const r = await this.exec('send-keys', '-t', `=${name}:`, ...(args.length ? ['Enter'] : ['claude', 'Enter']))
    if (r.code !== 0) throw new Error(`tmux n'a pas pu lancer Claude dans « ${name} » : ${r.stderr.trim() || `code ${r.code}`}`)
  }

  async killSession(name: string): Promise<void> {
    const r = await this.exec('kill-session', '-t', `=${name}`)
    if (r.code !== 0) throw new Error(`tmux n'a pas pu fermer « ${name} » : ${r.stderr.trim() || `code ${r.code}`}`)
  }

  /** La fenêtre suit le dernier appareil qui a tapé (iPhone puis Mac : pas de bandes de points). */
  async windowSizeLatest(): Promise<boolean> {
    return (await this.exec('set-option', '-g', 'window-size', 'latest')).code === 0
  }

  /** Le dossier courant du panneau actif (#{pane_current_path}), ou null. */
  async currentPath(name: string): Promise<string | null> {
    const r = await this.exec('display-message', '-p', '-t', `=${name}:`, '#{pane_current_path}')
    const p = r.code === 0 ? r.stdout.trim() : ''
    return p.startsWith('/') ? p : null
  }

  /** Les dernières lignes visibles du panneau actif (lecture seule). */
  async capture(name: string, n = 3): Promise<string[]> {
    const r = await this.exec('capture-pane', '-p', '-t', `=${name}:`)
    return r.code === 0 ? tailLines(r.stdout, n) : []
  }
}

/** claude : la session a été ouverte par « Nouveau Claude » (Claude y est relancé si on la recrée). */
export type Recorded = { name: string; cwd: string; claude?: true; /** Options de Claude (projets). */ args?: string[] }

/** Un argument tel quel pour le shell de la session. */
const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)

const clean = (s: Recorded): Recorded => ({ name: s.name, cwd: s.cwd, ...(s.claude === true && { claude: true as const }),
  ...(Array.isArray(s.args) && s.args.length > 0 && { args: s.args.map(String) }),
})

/** sessions.json : les sessions ouvertes par Orbite, recréées au démarrage si elles manquent. */
export class SessionStore {
  private items: Recorded[]
  constructor(readonly file: string) {
    this.items = this.read()
  }
  private read(): Recorded[] {
    try {
      if (!existsSync(this.file)) return []
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { sessions?: unknown }
      return Array.isArray(raw.sessions)
        ? raw.sessions
            .filter((s): s is Recorded => !!s && typeof s.name === 'string' && typeof s.cwd === 'string')
            .map(clean)
        : []
    } catch {
      return []
    }
  }
  private save() {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ sessions: this.items }, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, this.file)
  }
  list(): Recorded[] {
    return this.items.map((s) => ({ ...s }))
  }
  has(name: string): boolean {
    return this.items.some((s) => s.name === name)
  }
  add(s: Recorded) {
    this.items = [...this.items.filter((x) => x.name !== s.name), clean(s)]
    this.save()
  }
  remove(name: string) {
    this.items = this.items.filter((s) => s.name !== name)
    this.save()
  }
}
