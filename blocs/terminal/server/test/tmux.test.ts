import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Run } from '../../../../server/src/types.ts'
import { cleanTmuxEnv, FORMAT, isIdleShell, parseTmuxList, sanitizeSessionName, SessionStore, Tmux, tailLines } from '../tmux.ts'

describe('parseTmuxList', () => {
  it('lit deux lignes réelles et ignore les lignes vides', () => {
    const out = 'claude\t1\t0\t1766210578\tnode\t/docker/crm\n\ncrm-dev\t2\t1\t1766210000\tbash\t/home/alex\n'
    expect(parseTmuxList(out)).toEqual([
      { name: 'claude', windows: 1, attached: 0, createdAt: 1766210578000, command: 'node', path: '/docker/crm' },
      { name: 'crm-dev', windows: 2, attached: 1, createdAt: 1766210000000, command: 'bash', path: '/home/alex' },
    ])
  })
  it('garde un chemin qui contient une tabulation', () => {
    expect(parseTmuxList('a\t1\t0\t1\tvim\t/x\ty')[0].path).toBe('/x\ty')
  })
  it('ignore une ligne mal formée', () => {
    expect(parseTmuxList('pas une ligne tmux')).toEqual([])
  })
})

describe('sanitizeSessionName', () => {
  it('retire ce que le shell pourrait interpréter', () => {
    expect(sanitizeSessionName('mon projet;rm -rf')).toBe('mon-projetrm-rf')
  })
  it('retire les accents', () => {
    expect(sanitizeSessionName('Été')).toBe('Ete')
  })
  it('refuse un nom vide', () => {
    expect(sanitizeSessionName('   ')).toBeNull()
    expect(sanitizeSessionName(';;;')).toBeNull()
  })
  it('coupe à 40 caractères et ne commence jamais par un tiret', () => {
    expect(sanitizeSessionName('x'.repeat(60))).toHaveLength(40)
    expect(sanitizeSessionName('-t')).toBe('t')
    expect(sanitizeSessionName('a:b.c')).toBe('abc')
  })
})

describe('isIdleShell / tailLines', () => {
  it('reconnaît un shell au repos', () => {
    expect(isIdleShell('bash')).toBe(true)
    expect(isIdleShell('-zsh')).toBe(true)
    expect(isIdleShell('node')).toBe(false)
  })
  it('garde les dernières lignes non vides, sans espaces à droite', () => {
    expect(tailLines('a\n\nb   \nc\n\n\n', 2)).toEqual(['b', 'c'])
  })
})

/** Un faux tmux : on note chaque appel, on répond selon la commande. */
function fakeRun(answer: (args: string[]) => Partial<{ stdout: string; code: number }> = () => ({})) {
  const calls: Array<{ cmd: string; args: string[]; cwd?: string; env?: NodeJS.ProcessEnv }> = []
  const run: Run = async (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts?.cwd, ...(opts?.env ? { env: opts.env } : {}) })
    const r = answer(args)
    return { stdout: r.stdout ?? '', stderr: '', code: r.code ?? 0 }
  }
  return { run, calls }
}

describe('Tmux (faux binaire)', () => {
  it('liste avec le bon format, et rien si le serveur tmux ne tourne pas', async () => {
    const f = fakeRun((a) => (a.includes('list-sessions') ? { code: 1 } : {}))
    const t = new Tmux(f.run)
    expect(await t.listSessions()).toEqual([])
    expect(f.calls[0]).toEqual({ cmd: 'tmux', args: ['list-sessions', '-F', FORMAT], cwd: undefined })
  })
  it('utilise un socket à part si on le demande (tests)', async () => {
    const f = fakeRun()
    await new Tmux(f.run, 'orbite-test-1').hasSession('x')
    expect(f.calls[0].args).toEqual(['-L', 'orbite-test-1', 'has-session', '-t', '=x'])
  })
  it('crée une session détachée dans le dossier, arguments en tableau', async () => {
    const f = fakeRun()
    await new Tmux(f.run).createSession('crm-dev', '/docker/crm')
    expect(f.calls[0].args).toEqual(['new-session', '-d', '-s', 'crm-dev', '-c', '/docker/crm'])
  })
  it('hors systemd (scope: false), crée quand même avec un environnement propre', async () => {
    const f = fakeRun()
    const env = { HOME: '/home/alex', PATH: '/usr/bin:/bin' }
    await new Tmux(f.run, undefined, { scope: false, env }).createSession('crm-dev', '/docker/crm')
    expect(f.calls[0]).toEqual({ cmd: 'tmux', args: ['new-session', '-d', '-s', 'crm-dev', '-c', '/docker/crm'], cwd: undefined, env })
  })
  it('avec scope : le serveur tmux naît dans sa propre unité systemd, jamais dans celle d’Orbite', async () => {
    const f = fakeRun()
    const env = { HOME: '/home/alex', PATH: '/usr/bin:/bin' }
    await new Tmux(f.run, undefined, { scope: true, env }).createSession('crm-dev', '/docker/crm')
    expect(f.calls).toEqual([
      {
        cmd: 'systemd-run',
        args: ['--user', '--scope', '--collect', '--quiet', '--', 'tmux', 'new-session', '-d', '-s', 'crm-dev', '-c', '/docker/crm'],
        cwd: undefined,
        env,
      },
    ])
  })
  it('avec scope et un socket de test : -L passe après tmux', async () => {
    const f = fakeRun()
    await new Tmux(f.run, 'orbite-test-1', { scope: true }).createSession('x', '/tmp')
    expect(f.calls[0].cmd).toBe('systemd-run')
    expect(f.calls[0].args.slice(5)).toEqual(['tmux', '-L', 'orbite-test-1', 'new-session', '-d', '-s', 'x', '-c', '/tmp'])
  })
  it('lance une erreur en français si tmux refuse', async () => {
    const f = fakeRun(() => ({ code: 1 }))
    await expect(new Tmux(f.run).createSession('x', '/')).rejects.toThrow(/tmux/)
  })
  it('règle window-size latest', async () => {
    const f = fakeRun()
    await new Tmux(f.run).windowSizeLatest()
    expect(f.calls[0].args).toEqual(['set-option', '-g', 'window-size', 'latest'])
  })
  it('capture les dernières lignes d’un panneau', async () => {
    const f = fakeRun(() => ({ stdout: '$ ls\nREADME\n\n' }))
    expect(await new Tmux(f.run).capture('x', 3)).toEqual(['$ ls', 'README'])
    expect(f.calls[0].args).toEqual(['capture-pane', '-p', '-t', '=x:'])
  })
})

describe('cleanTmuxEnv', () => {
  it('retire ce qui vient du service (NODE_ENV, PATH réduit, variables systemd et npm), garde le reste', () => {
    const env = cleanTmuxEnv({
      HOME: '/home/alex',
      USER: 'alex',
      SHELL: '/bin/bash',
      LANG: 'fr_CA.UTF-8',
      NODE_ENV: 'production',
      PATH: '/home/alex/.local/share/fnm/aliases/default/bin:/usr/bin:/bin',
      INVOCATION_ID: 'abc',
      JOURNAL_STREAM: '8:1',
      MANAGERPID: '1',
      SYSTEMD_EXEC_PID: '2',
      NOTIFY_SOCKET: '/run/x',
      ORBITE_CONFIG: '/x/config.json',
      npm_lifecycle_event: 'test',
      TMUX: '/tmp/tmux-1000/default,1,0',
      TMUX_PANE: '%1',
      XDG_RUNTIME_DIR: '/run/user/1000',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
    })
    expect(env).toEqual({
      HOME: '/home/alex',
      USER: 'alex',
      SHELL: '/bin/bash',
      LANG: 'fr_CA.UTF-8',
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games:/usr/local/games:/snap/bin',
      XDG_RUNTIME_DIR: '/run/user/1000',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
    })
  })
  it('donne une langue par défaut', () => {
    expect(cleanTmuxEnv({}).LANG).toBe('C.UTF-8')
  })
})

describe('SessionStore', () => {
  it('note, relit et oublie les sessions créées par Orbite', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'orbite-test-store-')), 'sous', 'sessions.json')
    const s = new SessionStore(file)
    expect(s.list()).toEqual([])
    s.add({ name: 'a', cwd: '/tmp' })
    s.add({ name: 'a', cwd: '/home' })
    expect(new SessionStore(file).list()).toEqual([{ name: 'a', cwd: '/home' }])
    s.remove('a')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ sessions: [] })
  })
  it('survit à un fichier abîmé', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'orbite-test-store-')), 'sessions.json')
    writeFileSync(file, '{oups')
    expect(new SessionStore(file).list()).toEqual([])
  })
})
