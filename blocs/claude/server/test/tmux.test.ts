/**
 * Le vrai tmux (sur le serveur Linux ; sauté sans tmux, p. ex. sur le Mac). Tout se passe sur un serveur tmux À PART
 * (-L orbite-test-<pid>), dans une session orbite-test-* qui fait tourner un FAUX claude : jamais celles de l’utilisateur.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { makeRun } from '../../../../server/src/run.ts'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'
import { projectDir } from '../journal.ts'

function hasTmux() {
  try {
    execFileSync('tmux', ['-V'], { stdio: 'ignore' })
    return process.platform === 'linux'
  } catch {
    return false
  }
}

const SOCK = `orbite-test-${process.pid}`
const NAME = `orbite-test-claude-${process.pid}`
const tmux = (...a: string[]) => execFileSync('tmux', ['-L', SOCK, ...a], { encoding: 'utf8' })
const screen = () => tmux('capture-pane', '-p', '-J', '-t', NAME)

async function until<T>(f: () => T | undefined | false, ms = 5000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = f()
    if (v) return v
    if (Date.now() > end) throw new Error('délai dépassé ; écran :\n' + screen())
    await tick(50)
  }
}

describe.skipIf(!hasTmux())('vrai tmux, faux claude (serveur tmux de test)', () => {
  let t: TestContext
  afterAll(async () => {
    await t?.close()
    try {
      tmux('kill-server') // seulement le serveur tmux de test
    } catch {
      /* déjà fermé */
    }
  })

  it('détecte la session, répond à la permission, écrit, interrompt', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orbite-test-claude-'))
    const bin = join(root, 'bin')
    const cwd = join(root, 'projet')
    const home = join(root, 'claude-home')
    mkdirSync(bin)
    mkdirSync(cwd)
    mkdirSync(join(home, 'projects', projectDir(cwd)), { recursive: true })
    // Sans ~/.claude/sessions/<pid>.json : repli sur le .jsonl le plus récent du dossier du projet.
    writeFileSync(join(home, 'projects', projectDir(cwd), 'abc.jsonl'), readFileSync(join(import.meta.dirname, 'fixtures', 'conversation.jsonl')))
    const fake = join(bin, 'claude')
    writeFileSync(fake, `#!${process.execPath}\n` + readFileSync(join(import.meta.dirname, 'fake-claude.mjs'), 'utf8'))
    chmodSync(fake, 0o755)
    tmux('new-session', '-d', '-s', NAME, '-x', '100', '-y', '30', '-c', cwd, fake)

    t = makeTestContext('claude', { run: makeRun(), blocConfig: { claudeHome: home, tmuxSocket: SOCK, intervalle: 100, pause: 80, titres: false } })
    await register(t.ctx)
    const c = t.client()
    c.sub('claude:sessions')
    const s = await until(() => c.value('claude:sessions')?.find((x: any) => x.id === NAME))
    expect(s.cwd).toBe(cwd)
    expect(s.title).toBe('Champ téléphone du formulaire de lead')

    // Permission → « À toi » → Approuver = Entrée sur « 1. Yes ».
    await c.act('claude', 'send', { session: NAME, text: 'go' })
    const item = await until(() => t.atoi()[0])
    expect(item.title).toBe(`${NAME} attend ta permission`)
    await c.act('claude', 'answer', { session: NAME, ...(item.actions![0].data as object) })
    await until(() => screen().includes('APPROUVÉ'))
    await until(() => t.atoi().length === 0)

    // Toujours = descendre d'une option, puis Entrée.
    await c.act('claude', 'send', { session: NAME, text: 'go' })
    const again = await until(() => t.atoi()[0])
    await c.act('claude', 'answer', { session: NAME, ...(again.actions![1].data as object) })
    await until(() => screen().includes('TOUJOURS'))

    // Un message de plusieurs lignes arrive en un seul collage.
    await c.act('claude', 'send', { session: NAME, text: 'première ligne\n-deuxième ligne' })
    await until(() => screen().includes('REÇU: première ligne / -deuxième ligne'))

    // Interrompre pendant le travail.
    await c.act('claude', 'send', { session: NAME, text: 'travail' })
    await until(() => c.value('claude:sessions')?.[0]?.state.kind === 'working')
    await c.act('claude', 'interrupt', { session: NAME })
    await until(() => screen().includes('INTERROMPU'))
  }, 30_000)
})
