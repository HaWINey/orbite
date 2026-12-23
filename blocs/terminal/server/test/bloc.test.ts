import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { registerTerminal, validTarget, type TermSession } from '../index.ts'
import { safeFileName } from '../../../../server/src/partage/fichiers.ts'
import { fakeSpawn, fakeTmux, listen, openTerm, until, withWebsocket } from './helpers.ts'

let t: TestContext
afterEach(() => t?.close())

/** Toujours un sessions.json temporaire : jamais celui de ~/.config/orbite. */
async function setup(tm = fakeTmux(), extra: Record<string, unknown> = {}) {
  const probe = makeTestContext('terminal')
  const file = join(probe.ctx.dataDir, 'sessions.json')
  const ctxt = makeTestContext('terminal', { websocket: true, run: tm.run, blocConfig: { intervalle: 200, sessionsFile: file, ...extra } })
  t = ctxt
  await ctxt.ready
  return { t: ctxt, tm, file }
}

describe('bloc terminal : sessions', () => {
  it('publie les sessions tmux, avec l’état de la commande et les dernières lignes', async () => {
    const { t, tm } = await setup(fakeTmux([{ name: 'claude', command: 'node', path: '/docker/crm' }, { name: 'serveur' }]), {
      hide: ['claude'],
    })
    await registerTerminal(t.ctx, { home: '/home/alex' })
    const c = t.client()
    c.sub('terminal:sessions')
    await tick(250)
    const list = c.value<TermSession[]>('terminal:sessions')!
    expect(list.map((s) => [s.name, s.command, s.idle, s.hidden, s.orbite])).toEqual([
      ['claude', 'node', false, true, false],
      ['serveur', 'bash', true, false, false],
    ])
    expect(list[1].tail).toEqual(['$ echo salut', 'salut', '$'])
    // window-size latest au démarrage
    expect(tm.calls).toContainEqual(['set-option', '-g', 'window-size', 'latest'])
  })

  it('crée une session avec un nom nettoyé, la note et la publie', async () => {
    const { t, tm, file } = await setup()
    mkdirSync(join(t.ctx.dataDir, 'projet'), { recursive: true })
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    const c = t.client()
    c.sub('terminal:sessions')
    expect(await c.act('terminal', 'create', { name: 'Mon projet;ls', cwd: '~/projet' })).toEqual({ name: 'Mon-projetls' })
    expect(tm.calls).toContainEqual(['new-session', '-d', '-s', 'Mon-projetls', '-c', join(t.ctx.dataDir, 'projet')])
    expect(JSON.parse(readFileSync(file, 'utf8')).sessions).toEqual([{ name: 'Mon-projetls', cwd: join(t.ctx.dataDir, 'projet') }])
    expect(c.value<TermSession[]>('terminal:sessions')!.find((s) => s.name === 'Mon-projetls')?.orbite).toBe(true)
  })

  it('le premier message part à Claude et n’est jamais gardé pour plus tard', async () => {
    const { t, tm, file } = await setup()
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    await new Promise((done, fail) => t.ctx.events.emit('terminal:ouvrir', { name: 'claude-x', cwd: '~', args: ['--a', 'b'], premier: 'Clarifie la page', done, fail }))
    expect(tm.calls.find((c) => c.includes('-l'))!.at(-1)).toMatch(/^claude .*'Clarifie la page'$/)
    expect(JSON.parse(readFileSync(file, 'utf8')).sessions[0].args).toEqual(['--a', 'b'])
  })

  it('crée la session hors du cgroup d’Orbite (systemd-run --scope) et sans l’environnement du service', async () => {
    const { t, tm } = await setup(fakeTmux(), { scope: true })
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    const old = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      await t.client().act('terminal', 'create', { name: 'propre', cwd: '~' })
    } finally {
      if (old === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = old
    }
    const made = tm.launches.filter((l) => l.args.includes('new-session'))
    expect(made.map((l) => [l.cmd, l.args])).toEqual([
      [
        'systemd-run',
        ['--user', '--scope', '--collect', '--quiet', '--', 'tmux', 'new-session', '-d', '-s', 'propre', '-c', t.ctx.dataDir],
      ],
    ])
    expect(made[0].env).toBeDefined()
    expect(made[0].env!.NODE_ENV).toBeUndefined()
    expect(made[0].env!.PATH).toBe('/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games:/usr/local/games:/snap/bin')
  })

  it('au démarrage aussi, une session recréée passe par systemd-run --scope', async () => {
    const tm = fakeTmux()
    const { t, file } = await setup(tm, { scope: true })
    writeFileSync(file, JSON.stringify({ sessions: [{ name: 'perdue', cwd: t.ctx.dataDir }] }))
    await registerTerminal(t.ctx, { home: '/home/alex' })
    const made = tm.launches.filter((l) => l.args.includes('new-session'))
    expect(made.map((l) => [l.cmd, l.args])).toEqual([
      ['systemd-run', ['--user', '--scope', '--collect', '--quiet', '--', 'tmux', 'new-session', '-d', '-s', 'perdue', '-c', t.ctx.dataDir]],
    ])
    expect(made[0].env!.NODE_ENV).toBeUndefined()
  })

  it('refuse un nom invalide ou un dossier introuvable, en français', async () => {
    const { t } = await setup()
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    const c = t.client()
    await expect(c.act('terminal', 'create', { name: ';;;', cwd: '' })).rejects.toThrow('Nom invalide')
    await expect(c.act('terminal', 'create', { name: 'a', cwd: '/nulle/part' })).rejects.toThrow('Dossier introuvable')
    await expect(c.act('terminal', 'create', { name: 'a', cwd: 'relatif' })).rejects.toThrow(/chemin complet/)
  })

  it('claude: true : nom tiré du dossier et libre, « claude » tapé dans le shell, noté', async () => {
    const { t, tm, file } = await setup(fakeTmux([{ name: 'claude-crm' }]))
    const cwd = join(t.ctx.dataDir, 'crm')
    mkdirSync(cwd, { recursive: true })
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    const c = t.client()
    expect(await c.act('terminal', 'create', { name: '', cwd, claude: true })).toEqual({ name: 'claude-crm-2' })
    expect(tm.calls).toContainEqual(['send-keys', '-t', '=claude-crm-2:', 'claude', 'Enter'])
    expect(JSON.parse(readFileSync(file, 'utf8')).sessions).toEqual([{ name: 'claude-crm-2', cwd, claude: true }])
    expect(await c.act('terminal', 'create', { name: '', cwd: '', claude: true })).toEqual({ name: 'claude' })
    await expect(c.act('terminal', 'create', { name: ';;;', cwd, claude: true })).rejects.toThrow('Nom invalide')
  })

  it('un terminal simple ne lance pas Claude ; au démarrage, seules les sessions Claude le relancent', async () => {
    const tm = fakeTmux()
    const { t, file } = await setup(tm)
    const cwd = t.ctx.dataDir
    writeFileSync(file, JSON.stringify({ sessions: [{ name: 'shell', cwd }, { name: 'ia', cwd, claude: true }] }))
    await registerTerminal(t.ctx, { home: cwd })
    await t.client().act('terminal', 'create', { name: 'autre', cwd })
    expect(tm.calls.filter((a) => a[0] === 'send-keys')).toEqual([['send-keys', '-t', '=ia:', 'claude', 'Enter']])
  })

  it('une session qui existe déjà est simplement ouverte', async () => {
    const { t, tm } = await setup(fakeTmux([{ name: 'crm-dev' }]))
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    expect(await t.client().act('terminal', 'create', { name: 'crm-dev' })).toEqual({ name: 'crm-dev', existing: true })
    expect(tm.calls.some((a) => a[0] === 'new-session')).toBe(false)
  })

  it('recrée au démarrage les sessions d’Orbite qui manquent, au bon endroit', async () => {
    const tm = fakeTmux([{ name: 'deja' }])
    const { t, file } = await setup(tm)
    writeFileSync(file, JSON.stringify({ sessions: [{ name: 'deja', cwd: '/' }, { name: 'perdue', cwd: t.ctx.dataDir }] }))
    await registerTerminal(t.ctx, { home: '/home/alex' })
    expect(tm.calls.filter((a) => a[0] === 'new-session')).toEqual([['new-session', '-d', '-s', 'perdue', '-c', t.ctx.dataDir]])
    expect(tm.sessions.has('perdue')).toBe(true)
  })

  it('oublie une session d’Orbite fermée pendant qu’Orbite tourne', async () => {
    const { t, tm, file } = await setup()
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    await t.client().act('terminal', 'create', { name: 'courte' })
    tm.sessions.delete('courte') // exit dans le shell
    await tick(450)
    expect(JSON.parse(readFileSync(file, 'utf8')).sessions).toEqual([])
  })

  it('ne ferme que les sessions ouvertes par Orbite', async () => {
    const { t, tm } = await setup(fakeTmux([{ name: 'claude' }]))
    await registerTerminal(t.ctx, { home: t.ctx.dataDir })
    const c = t.client()
    await expect(c.act('terminal', 'kill', { name: 'claude' })).rejects.toThrow(/ne ferme que/)
    expect(tm.sessions.has('claude')).toBe(true)
    await c.act('terminal', 'create', { name: 'jetable' })
    await c.act('terminal', 'kill', { name: 'jetable' })
    expect(tm.sessions.has('jetable')).toBe(false)
  })

  it('sessions.json par défaut va à côté de la config d’Orbite', async () => {
    const dir = join(makeTestContext('x').ctx.dataDir, 'cfg')
    const old = process.env.ORBITE_CONFIG
    process.env.ORBITE_CONFIG = join(dir, 'config.json')
    try {
      const tm = fakeTmux()
      t = makeTestContext('terminal', { websocket: true, run: tm.run, blocConfig: { intervalle: 1000 } })
      await registerTerminal(t.ctx, { home: t.ctx.dataDir })
      await t.client().act('terminal', 'create', { name: 'n' })
      expect(existsSync(join(dir, 'sessions.json'))).toBe(true)
    } finally {
      if (old === undefined) delete process.env.ORBITE_CONFIG
      else process.env.ORBITE_CONFIG = old
    }
  })
})

describe('bloc terminal : /b/terminal/term/:name (faux pty)', () => {
  it('valide la cible tmux', () => {
    expect(validTarget('crm-dev')).toBe(true)
    expect(validTarget('-t')).toBe(false)
    expect(validTarget('a:b')).toBe(false)
    expect(validTarget('')).toBe(false)
  })

  it('branche un pty par client sur tmux attach, octets dans les deux sens, resize en JSON', async () => {
    const { t } = await setup(fakeTmux([{ name: 'crm-dev' }]), { tmuxSocket: 'orbite-test-faux' })
    await withWebsocket(t)
    const sp = fakeSpawn()
    await registerTerminal(t.ctx, { home: '/home/alex', spawn: sp.spawn })
    const base = await listen(t)
    const a = openTerm(`${base}/b/terminal/term/crm-dev?cols=100&rows=30`)
    const b = openTerm(`${base}/b/terminal/term/crm-dev`)
    await until(() => sp.ptys.length === 2, 4000, 'deux pty')
    const [pa, pb] = sp.ptys
    expect(pa.file).toBe('tmux')
    expect(pa.args).toEqual(['-u', '-L', 'orbite-test-faux', 'attach-session', '-t', '=crm-dev'])
    expect(pa.size).toEqual([100, 30])
    expect(pb.size).toEqual([80, 24])

    a.ws.send(Buffer.from('ls\r'), { binary: true })
    await until(() => pa.written.join('') === 'ls\r', 2000, 'la frappe')
    expect(pb.written).toEqual([])

    a.ws.send(JSON.stringify({ type: 'resize', cols: 120, rows: 40 }))
    await until(() => pa.size[0] === 120, 2000, 'le resize')
    expect(pa.size).toEqual([120, 40])

    pa.out('bonjour')
    await until(() => a.st.text === 'bonjour', 2000, 'la sortie')

    // Fermer un client tue SON pty seulement.
    a.ws.close()
    await until(() => pa.killed, 2000, 'la fin du pty')
    expect(pb.killed).toBe(false)
    pb.out('encore')
    await until(() => b.st.text === 'encore', 2000, 'la sortie du second')
    b.ws.close()
  })

  it('répond {type:"pong"} en texte à {type:"ping"}, sans rien écrire au pty', async () => {
    const { t } = await setup(fakeTmux([{ name: 'crm-dev' }]))
    await withWebsocket(t)
    const sp = fakeSpawn()
    await registerTerminal(t.ctx, { home: '/home/alex', spawn: sp.spawn })
    const base = await listen(t)
    const a = openTerm(`${base}/b/terminal/term/crm-dev`)
    const texts: string[] = []
    a.ws.on('message', (d: Buffer, bin: boolean) => {
      if (!bin) texts.push(d.toString('utf8'))
    })
    await until(() => sp.ptys.length === 1, 3000, 'le pty')
    a.ws.send(JSON.stringify({ type: 'ping' }))
    await until(() => texts.length === 1, 2000, 'le pong')
    expect(JSON.parse(texts[0])).toEqual({ type: 'pong' })
    expect(sp.ptys[0].written).toEqual([])
    a.ws.close()
  })

  it('une session inconnue ferme la socket avec le code 4404', async () => {
    const { t } = await setup(fakeTmux([]))
    await withWebsocket(t)
    const sp = fakeSpawn()
    await registerTerminal(t.ctx, { home: '/home/alex', spawn: sp.spawn })
    const base = await listen(t)
    const x = openTerm(`${base}/b/terminal/term/inexistante`)
    await until(() => x.st.closed !== null, 3000, 'la fermeture')
    expect(x.st.closed!.code).toBe(4404)
    const y = openTerm(`${base}/b/terminal/term/${encodeURIComponent('-t')}`)
    await until(() => y.st.closed !== null, 3000, 'la fermeture')
    expect(y.st.closed!.code).toBe(4404)
    expect(sp.ptys).toEqual([])
  })

  it('quand la session tmux se termine, la socket ferme en 4404 ; détachée, en 1000', async () => {
    const tm = fakeTmux([{ name: 's1' }, { name: 's2' }])
    const { t } = await setup(tm)
    await withWebsocket(t)
    const sp = fakeSpawn()
    await registerTerminal(t.ctx, { home: '/home/alex', spawn: sp.spawn })
    const base = await listen(t)
    const a = openTerm(`${base}/b/terminal/term/s1`)
    const b = openTerm(`${base}/b/terminal/term/s2`)
    await until(() => sp.ptys.length === 2, 3000, 'deux pty')
    tm.sessions.delete('s1')
    sp.ptys[0].emit('exit', { exitCode: 0 })
    sp.ptys[1].emit('exit', { exitCode: 0 })
    await until(() => a.st.closed !== null && b.st.closed !== null, 3000, 'les fermetures')
    expect(a.st.closed!.code).toBe(4404)
    expect(b.st.closed!.code).toBe(1000)
  })
})

describe('envoyer un fichier dans le dossier courant', () => {
  it('assainit le nom : pas de chemin, d’option ni de contrôle', () => {
    expect(safeFileName('IMG_1234.HEIC')).toBe('IMG_1234.HEIC')
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('C:\\x\\rapport final.pdf')).toBe('rapport final.pdf')
    expect(safeFileName('-rf')).toBe('rf')
    expect(safeFileName('.bashrc')).toBe('bashrc')
    expect(safeFileName('a\nb\u0007.txt')).toBe('ab.txt')
    expect(safeFileName('')).toBe('fichier')
    expect(safeFileName('..')).toBe('fichier')
    expect(safeFileName('x'.repeat(300) + '.jpg')).toHaveLength(120)
  })

  it('écrit dans #{pane_current_path}, sans jamais écraser, et renvoie le chemin', async () => {
    const tm = fakeTmux()
    const { t } = await setup(tm)
    const dir = join(t.ctx.dataDir, 'projet')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'photo.jpg'), 'ancienne')
    tm.sessions.set('crm-dev', { command: 'bash', path: dir })
    await registerTerminal(t.ctx, { home: '/home/alex' })
    const post = (q: string, body: Buffer | string, type = 'application/octet-stream') =>
      t.app.inject({ method: 'POST', url: `/api/b/terminal/upload?${q}`, payload: body, headers: { 'content-type': type } })

    const r = await post('session=crm-dev&name=photo.jpg', Buffer.from([0xff, 0xd8, 0x00, 0x01]))
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual({ path: join(dir, 'photo-2.jpg') })
    expect([...readFileSync(join(dir, 'photo-2.jpg'))]).toEqual([0xff, 0xd8, 0x00, 0x01])
    expect(readFileSync(join(dir, 'photo.jpg'), 'utf8')).toBe('ancienne')
    expect(tm.calls).toContainEqual(['display-message', '-p', '-t', '=crm-dev:', '#{pane_current_path}'])

    const up = await post(`session=crm-dev&name=${encodeURIComponent('../../evil.sh')}`, 'x')
    expect(up.json()).toEqual({ path: join(dir, 'evil.sh') })
    expect(existsSync(join(t.ctx.dataDir, 'evil.sh'))).toBe(false)

    expect((await post('session=inconnue&name=a', 'x')).statusCode).toBe(404)
    expect((await post(`session=${encodeURIComponent('-t')}&name=a`, 'x')).statusCode).toBe(404)
  })
})
