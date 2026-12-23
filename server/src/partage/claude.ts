/**
 * tmux et processus : trouver les volets où tourne `claude`, lire leur écran, leur envoyer des touches.
 * Toujours execFile avec un tableau d'arguments (ctx.run), jamais de chaîne de shell.
 * Les tests passent `socket` (tmux -L orbite-test-…) : un serveur tmux à part, jamais celui de l’utilisateur.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Run } from '../types.ts'

/** Dossier du projet : chaque caractère hors [A-Za-z0-9-] devient « - » (/docker/crm → -docker-crm). */
export function projectDir(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9-]/g, '-')
}

export type Pane = { session: string; pane: string; pid: number; cwd: string; command: string; title: string; created: number }

export type ClaudePane = Pane & {
  claudePid: number
  sessionId?: string
  name?: string
  startedAt?: number
  /** Version de Claude Code de ce processus, et son état (« idle », « busy », « shell »…) selon Claude lui-même. */
  version?: string
  status?: string
  statusSince?: number
  /** Chemin du .jsonl de la conversation (peut ne pas exister encore : créé au premier message). */
  journal?: string
}

// tmux échappe les caractères de contrôle (\x1f devient « \037 ») mais laisse passer la tabulation.
const SEP = '\t'
const FMT = ['#{session_name}', '#{pane_id}', '#{pane_pid}', '#{pane_current_path}', '#{pane_current_command}', '#{pane_title}', '#{session_created}'].join(SEP)

/** Touches que l'écran peut envoyer à Claude (barre du terminal brut). Pas de Ctrl+C : deux de suite quittent Claude. */
export const SAFE_KEYS = new Set(['Escape', 'Enter', 'Up', 'Down', 'Left', 'Right', 'Tab', 'BTab'])

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class Tmux {
  constructor(
    private run: Run,
    private socket?: string,
    /** Pause entre deux touches : Claude Code (Ink) lit une touche par paquet reçu. */
    private gap = 60,
  ) {}

  private args(...a: string[]): string[] {
    return this.socket ? ['-L', this.socket, ...a] : a
  }

  private async tmux(...a: string[]) {
    const r = await this.run('tmux', this.args(...a), { timeout: 5000 })
    return r
  }

  async listPanes(): Promise<Pane[]> {
    const r = await this.tmux('list-panes', '-a', '-F', FMT)
    if (r.code !== 0) return [] // pas de serveur tmux : aucune session
    return r.stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [session, pane, pid, cwd, command, title, created] = l.split(SEP)
        return { session, pane, pid: Number(pid), cwd, command, title, created: Number(created) * 1000 }
      })
      .filter((p) => p.session && p.pane.startsWith('%'))
  }

  /** Le pid du processus racine du volet maintenant (null si le volet n'existe plus). */
  async panePid(pane: string): Promise<number | null> {
    const r = await this.tmux('display-message', '-p', '-t', pane, '#{pane_pid}')
    const pid = Number(r.stdout.trim())
    return r.code === 0 && Number.isInteger(pid) && pid > 0 ? pid : null
  }

  /** L'écran visible (lignes repliées rejointes) ; `history` lignes d'historique en plus. */
  async capture(pane: string, history = 0): Promise<string | null> {
    const a = ['capture-pane', '-p', '-J', '-t', pane]
    if (history > 0) a.push('-S', String(-history))
    const r = await this.tmux(...a)
    return r.code === 0 ? r.stdout : null
  }

  /** L'écran visible avec ses couleurs (pour distinguer le texte tapé des suggestions pâles). */
  async captureColors(pane: string): Promise<string | null> {
    const r = await this.tmux('capture-pane', '-p', '-J', '-e', '-t', pane)
    return r.code === 0 ? r.stdout : null
  }

  /** Écrit du texte sans Entrée. */
  async type(pane: string, text: string): Promise<void> {
    const r = await this.tmux('send-keys', '-t', pane, '-l', '--', text)
    if (r.code !== 0) throw new Error(`tmux n'a pas pu écrire : ${r.stderr.trim() || r.code}`)
    await sleep(this.gap * 10)
  }

  async sendKeys(pane: string, keys: string[]): Promise<void> {
    for (const [i, k] of keys.entries()) {
      if (i) await sleep(this.gap)
      const r = await this.tmux('send-keys', '-t', pane, k)
      if (r.code !== 0) throw new Error(`tmux n'a pas pu envoyer la touche : ${r.stderr.trim() || r.code}`)
    }
  }

  /** Écrit un message dans la boîte d'invite de Claude, puis Entrée. Plusieurs lignes : collage (bracketed paste). */
  async sendText(pane: string, text: string): Promise<void> {
    let r
    if (text.includes('\n')) {
      const buf = `orbite-claude-${process.pid}`
      r = await this.run('tmux', this.args('load-buffer', '-b', buf, '-'), { timeout: 5000, input: text })
      if (r.code === 0) r = await this.tmux('paste-buffer', '-p', '-r', '-d', '-b', buf, '-t', pane)
    } else {
      r = await this.tmux('send-keys', '-t', pane, '-l', '--', text)
    }
    if (r.code !== 0) throw new Error(`tmux n'a pas pu écrire le message : ${r.stderr.trim() || r.code}`)
    // « /commande » : la liste de suggestions s'ouvre, on lui laisse le temps avant Entrée.
    await sleep(this.gap * (text.startsWith('/') ? 10 : 2))
    await this.sendKeys(pane, ['Enter'])
  }
}

type Proc = { pid: number; ppid: number; comm: string; args: string }

export async function listProcs(run: Run): Promise<Proc[]> {
  const r = await run('ps', ['-eo', 'pid=,ppid=,comm=,args='], { timeout: 5000 })
  if (r.code !== 0) return []
  return r.stdout
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), comm: m[3], args: m[4] }))
}

/** Le processus `programme` (défaut : claude) parmi le volet et ses descendants (profondeur 4). */
export function claudeProc(rootPid: number, procs: Proc[], programme = 'claude'): Proc | null {
  const kids = new Map<number, Proc[]>()
  for (const p of procs) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p])
  const isIt = (p: Proc) => p.comm === programme || basename(p.args.split(/\s+/)[0] ?? '') === programme || p.args.includes('@anthropic-ai/claude-code')
  const self = procs.find((p) => p.pid === rootPid)
  if (self && isIt(self)) return self
  let level = kids.get(rootPid) ?? []
  for (let d = 0; d < 4 && level.length; d++) {
    const hit = level.find(isIt)
    if (hit) return hit
    level = level.flatMap((p) => kids.get(p.pid) ?? [])
  }
  return null
}

async function readJson(file: string): Promise<any | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/** Le .jsonl le plus récent du dossier du projet, modifié après `after` (ms). */
async function newestJsonl(dir: string, after: number): Promise<string | undefined> {
  let best: { f: string; m: number } | undefined
  try {
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.jsonl')) continue
      const f = join(dir, name)
      const m = (await stat(f)).mtimeMs
      if (m >= after && (!best || m > best.m)) best = { f, m }
    }
  } catch {
    return undefined
  }
  return best?.f
}

/**
 * Les volets tmux qui font tourner Claude Code, avec leur conversation.
 * Claude Code écrit ~/.claude/sessions/<pid>.json ({sessionId, cwd, name, startedAt}) : c'est lui qui relie un
 * processus à son .jsonl, même quand deux sessions partagent le même dossier (claude et claude-crm dans /docker/crm).
 */
export async function findClaudePanes(
  tmux: Tmux,
  run: Run,
  opts: { claudeHome: string; programme?: string },
): Promise<ClaudePane[]> {
  const [panes, procs] = await Promise.all([tmux.listPanes(), listProcs(run)])
  const out: ClaudePane[] = []
  const seen = new Set<string>()
  for (const p of panes) {
    if (seen.has(p.session)) continue // une session Claude par session tmux (la première trouvée)
    const proc = claudeProc(p.pid, procs, opts.programme)
    if (!proc) continue
    seen.add(p.session)
    const info = await readJson(join(opts.claudeHome, 'sessions', `${proc.pid}.json`))
    const cwd = typeof info?.cwd === 'string' ? info.cwd : p.cwd
    const dir = join(opts.claudeHome, 'projects', projectDir(cwd))
    const sessionId = typeof info?.sessionId === 'string' && /^[\w-]+$/.test(info.sessionId) ? info.sessionId : undefined
    out.push({
      ...p,
      cwd,
      claudePid: proc.pid,
      sessionId,
      name: typeof info?.name === 'string' ? info.name : undefined,
      startedAt: typeof info?.startedAt === 'number' ? info.startedAt : undefined,
      version: typeof info?.version === 'string' ? info.version : undefined,
      status: typeof info?.status === 'string' ? info.status : undefined,
      statusSince: typeof info?.statusUpdatedAt === 'number' ? info.statusUpdatedAt : undefined,
      journal: sessionId ? join(dir, `${sessionId}.jsonl`) : await newestJsonl(dir, p.created - 60_000),
    })
  }
  return out
}
