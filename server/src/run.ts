import { execFile, spawn } from 'node:child_process'
import type { Run } from './types.ts'

/** Erreur de run qui garde ce que le programme avait déjà écrit (utile pour comprendre un délai dépassé). */
export class RunError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly stdout: string,
    readonly stderr: string,
  ) {
    super(message)
  }
}

/**
 * ctx.run : execFile, sans shell. Un code de sortie non nul n'est pas une erreur (on le renvoie) ;
 * un programme introuvable, une sortie trop grosse (maxBuffer) ou un délai dépassé rejettent la promesse.
 * `killGroup` : le programme démarre dans son propre groupe ; au délai, tout le groupe est tué (enfants compris).
 */
export function makeRun(exec: typeof execFile = execFile): Run {
  return (cmd, args, opts = {}) =>
    new Promise((resolve, reject) => {
      if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
        return reject(new TypeError('run : les arguments doivent être un tableau de chaînes.'))
      }
      const timeout = opts.timeout ?? 30_000
      const group = opts.killGroup === true && process.platform !== 'win32'
      let timedOut = false
      let timer: NodeJS.Timeout | undefined
      const child = (group ? spawnGroup : exec)(
        cmd,
        args,
        {
          cwd: opts.cwd,
          env: opts.env,
          // En groupe, on gère le délai nous-mêmes pour tuer tout le groupe (execFile ne tue que l'enfant).
          timeout: group ? 0 : timeout,
          maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,
          encoding: 'utf8',
          shell: false,
        },
        (err, stdout, stderr) => {
          if (timer) clearTimeout(timer)
          const out = String(stdout ?? ''), errOut = String(stderr ?? '')
          const e = err as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null
          if (!e) return resolve({ stdout: out, stderr: errOut, code: 0 })
          // Une sortie trop grosse tue aussi le programme (killed = true) : à vérifier AVANT le délai.
          if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            return reject(new RunError(`${cmd} : sortie trop grosse (maxBuffer)`, e.code, out, errOut))
          }
          if (timedOut || e.killed) return reject(new RunError(`${cmd} : délai dépassé`, 'ETIMEDOUT', out, errOut))
          if (typeof e.code === 'number') return resolve({ stdout: out, stderr: errOut, code: e.code })
          reject(e)
        },
      )
      if (group && timeout > 0 && child.pid) {
        timer = setTimeout(() => {
          timedOut = true
          try {
            process.kill(-child.pid!, 'SIGTERM')
          } catch {
            /* déjà fini */
          }
          const k = setTimeout(() => {
            try {
              process.kill(-child.pid!, 'SIGKILL')
            } catch {
              /* fini */
            }
          }, 2000)
          k.unref()
        }, timeout)
      }
      if (opts.input !== undefined) child.stdin?.end(opts.input)
    })
}

/** Comme execFile, mais dans un nouveau groupe de processus (execFile ignore `detached`). */
const spawnGroup = ((cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; maxBuffer: number }, cb: (err: any, stdout: string, stderr: string) => void) => {
  // Nouveau groupe de processus (setsid) : process.kill(-pid) tue aussi les enfants.
  const child = spawn(cmd, args, { cwd: o.cwd, env: o.env, detached: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
  let out = '', err = '', size = 0, done = false
  const finish = (e: any) => {
    if (done) return
    done = true
    cb(e, out, err)
  }
  const take = (which: 'out' | 'err') => (b: Buffer) => {
    size += b.length
    if (size > o.maxBuffer) {
      try {
        process.kill(-child.pid!, 'SIGTERM')
      } catch {
        /* fini */
      }
      return finish(Object.assign(new Error('maxBuffer'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true }))
    }
    if (which === 'out') out += b.toString('utf8')
    else err += b.toString('utf8')
  }
  child.stdout!.on('data', take('out'))
  child.stderr!.on('data', take('err'))
  child.on('error', (e) => finish(e))
  child.on('close', (code, signal) => {
    if (code === 0) return finish(null)
    finish(Object.assign(new Error(`${cmd} : ${signal ?? code}`), { code: code ?? undefined, signal, killed: signal !== null }))
  })
  return child
}) as unknown as typeof execFile
