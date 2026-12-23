import { EventEmitter } from 'node:events'
import WebSocket from 'ws'
import type { TestContext } from '../../../../server/src/testing.ts'
import type { Run } from '../../../../server/src/types.ts'
import type { PtyLike, SpawnPty } from '../index.ts'

/** Un faux tmux qui garde ses sessions en mémoire. Jamais le vrai binaire. */
export function fakeTmux(initial: Array<{ name: string; command?: string; path?: string }> = []) {
  const sessions = new Map(initial.map((s) => [s.name, { command: s.command ?? 'bash', path: s.path ?? '/home/alex' }]))
  const calls: string[][] = []
  /** Chaque lancement tel quel : binaire, arguments complets, environnement. */
  const launches: Array<{ cmd: string; args: string[]; env?: NodeJS.ProcessEnv }> = []
  let screen = '$ echo salut\nsalut\n$\n\n'
  const target = (a: string[]) => (a[a.indexOf('-t') + 1] ?? '').replace(/^=/, '').replace(/:$/, '')
  const run: Run = async (cmd, args, opts) => {
    launches.push({ cmd, args, env: opts?.env })
    // systemd-run --user --scope … -- tmux … : on regarde la commande tmux enveloppée.
    if (cmd === 'systemd-run') {
      const i = args.indexOf('--')
      if (i < 0 || args[i + 1] !== 'tmux') throw new Error(`systemd-run inattendu : ${args.join(' ')}`)
      args = args.slice(i + 2)
    } else if (cmd !== 'tmux') throw new Error(`commande inattendue : ${cmd}`)
    calls.push(args)
    const a = args[0] === '-L' ? args.slice(2) : args
    switch (a[0]) {
      case 'list-sessions':
        if (!sessions.size) return { stdout: '', stderr: 'no server running', code: 1 }
        return {
          stdout: [...sessions].map(([n, s]) => `${n}\t1\t0\t1766210578\t${s.command}\t${s.path}`).join('\n') + '\n',
          stderr: '',
          code: 0,
        }
      case 'has-session':
        return { stdout: '', stderr: '', code: sessions.has(target(a)) ? 0 : 1 }
      case 'new-session': {
        const n = a[a.indexOf('-s') + 1]
        if (sessions.has(n)) return { stdout: '', stderr: 'duplicate session', code: 1 }
        sessions.set(n, { command: 'bash', path: a[a.indexOf('-c') + 1] })
        return { stdout: '', stderr: '', code: 0 }
      }
      case 'kill-session':
        sessions.delete(target(a))
        return { stdout: '', stderr: '', code: 0 }
      case 'display-message': {
        const s = sessions.get(target(a))
        return s ? { stdout: `${s.path}\n`, stderr: '', code: 0 } : { stdout: '', stderr: "can't find session", code: 1 }
      }
      case 'capture-pane':
        return { stdout: screen, stderr: '', code: sessions.has(target(a)) ? 0 : 1 }
      default:
        return { stdout: '', stderr: '', code: 0 }
    }
  }
  return { run, calls, launches, sessions, setScreen: (s: string) => (screen = s) }
}

export class FakePty extends EventEmitter implements PtyLike {
  written: string[] = []
  size: [number, number]
  killed = false
  constructor(
    readonly file: string,
    readonly args: string[],
    cols: number,
    rows: number,
  ) {
    super()
    this.size = [cols, rows]
  }
  onData(cb: (d: string) => void) {
    this.on('data', cb)
  }
  onExit(cb: (e: { exitCode: number }) => void) {
    this.on('exit', cb)
  }
  write(d: string) {
    this.written.push(d)
  }
  resize(c: number, r: number) {
    this.size = [c, r]
  }
  kill() {
    this.killed = true
  }
  /** côté test : le programme écrit à l'écran */
  out(s: string) {
    this.emit('data', s)
  }
}

export function fakeSpawn() {
  const ptys: FakePty[] = []
  const spawn: SpawnPty = (file, args, o) => {
    const p = new FakePty(file, args, o.cols, o.rows)
    ptys.push(p)
    return p
  }
  return { spawn, ptys }
}

/** Attend le WebSocket de l'app de test (makeTestContext(…, { websocket: true }), comme le fait le cœur). */
export async function withWebsocket(t: TestContext) {
  await t.ready
}
export async function listen(t: TestContext): Promise<string> {
  await t.app.listen({ port: 0, host: '127.0.0.1' })
  const addr = t.app.server.address()
  if (!addr || typeof addr === 'string') throw new Error('pas d’adresse')
  return `ws://127.0.0.1:${addr.port}`
}

/** Un client WebSocket qui accumule ce qu'il reçoit. */
export function openTerm(url: string) {
  const ws = new WebSocket(url)
  ws.binaryType = 'nodebuffer'
  const st = { text: '', closed: null as null | { code: number; reason: string }, open: false }
  ws.on('message', (d: Buffer, bin: boolean) => {
    if (bin) st.text += d.toString('utf8')
  })
  ws.on('open', () => (st.open = true))
  ws.on('close', (code, reason) => (st.closed = { code, reason: reason.toString() }))
  ws.on('error', () => {})
  return { ws, st }
}

export async function until(cond: () => boolean, ms = 4000, what = 'la condition') {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`délai dépassé en attendant ${what}`)
    await new Promise((r) => setTimeout(r, 15))
  }
}
