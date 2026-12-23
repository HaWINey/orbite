/**
 * Le vrai tmux et le vrai pty (sur le serveur Linux ; sauté sans tmux, p. ex. sur le Mac).
 * Tout se passe sur un serveur tmux À PART (-L orbite-test-<pid>) : jamais celui de l’utilisateur ni ses sessions.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { makeRun } from '../../../../server/src/run.ts'
import { makeTestContext, type TestContext } from '../../../../server/src/testing.ts'
import { registerTerminal } from '../index.ts'
import { listen, openTerm, until, withWebsocket } from './helpers.ts'

function hasTmux() {
  try {
    execFileSync('tmux', ['-V'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const SOCK = `orbite-test-${process.pid}`
const NAME = `orbite-test-${process.pid}`
const tmux = (...a: string[]) => execFileSync('tmux', ['-L', SOCK, ...a], { encoding: 'utf8' })

describe.skipIf(!hasTmux())('route /b/terminal/term/:name (vrai tmux, socket de test)', () => {
  let t: TestContext
  afterAll(async () => {
    await t?.close()
    try {
      tmux('kill-server') // seulement le serveur tmux de test
    } catch {
      /* déjà fermé */
    }
  })

  it('deux appareils sur la même session : les deux voient la sortie, fermer l’un ne coupe ni l’autre ni tmux', async () => {
    const run = makeRun()
    const probe = makeTestContext('terminal')
    t = makeTestContext('terminal', {
      websocket: true,
      run,
      blocConfig: { tmuxSocket: SOCK, sessionsFile: join(probe.ctx.dataDir, 'sessions.json'), intervalle: 500 },
    })
    await withWebsocket(t)
    await registerTerminal(t.ctx)
    expect(await t.client().act('terminal', 'create', { name: NAME, cwd: '/tmp' })).toEqual({ name: NAME })
    expect(tmux('show-options', '-g', 'window-size')).toMatch(/latest/)
    // Le serveur tmux est né par systemd-run --scope : son cgroup n'est pas celui de ce processus (ni d'orbite.service),
    // et il n'a pas hérité de NODE_ENV.
    const pid = tmux('display-message', '-p', '-t', `=${NAME}:`, '#{pid}').trim()
    const cg = (p: string) => readFileSync(`/proc/${p}/cgroup`, 'utf8').trim()
    expect(cg(pid)).not.toBe(cg(String(process.pid)))
    expect(cg(pid)).toMatch(/\.scope$/)
    expect(process.env.NODE_ENV).toBe('test') // vitest le pose : le test a du sens
    expect(tmux('show-environment', '-g')).not.toMatch(/^NODE_ENV=/m)

    const base = await listen(t)
    const a = openTerm(`${base}/b/terminal/term/${NAME}?cols=90&rows=25`)
    const b = openTerm(`${base}/b/terminal/term/${NAME}?cols=90&rows=25`)
    await until(() => a.st.open && b.st.open, 5000, 'les deux sockets')
    await new Promise((r) => setTimeout(r, 600)) // le temps que tmux attach dessine

    a.ws.send(Buffer.from('echo bon""jour\r'), { binary: true })
    await until(() => a.st.text.includes('bonjour') && b.st.text.includes('bonjour'), 8000, 'bonjour sur les deux')

    a.ws.close()
    await until(() => a.st.closed !== null, 3000, 'la fermeture de la première')
    await new Promise((r) => setTimeout(r, 300))
    expect(() => tmux('has-session', '-t', `=${NAME}`)).not.toThrow()

    b.ws.send(Buffer.from('echo encore""ici\r'), { binary: true })
    await until(() => b.st.text.includes('encoreici'), 8000, 'la sortie après la fermeture de la première')
    b.ws.close()

    const x = openTerm(`${base}/b/terminal/term/inexistante`)
    await until(() => x.st.closed !== null, 3000, 'la fermeture 4404')
    expect(x.st.closed!.code).toBe(4404)

    tmux('kill-session', '-t', `=${NAME}`)
  }, 30_000)
})
