/**
 * Le bloc entier avec un faux tmux et un faux ps (binaire simulé par `run`) : aucune vraie session n'est touchée.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Run } from '../../../../server/src/types.ts'
import { register } from '../index.ts'
import { projectDir } from '../journal.ts'

const RULE = '─'.repeat(60)
const IDLE = `⏺ Les 41 tests passent.\n\n${RULE}\n❯ \n${RULE}\n  ⏵⏵ auto mode on`
const WORKING = `⏺ Je lance les tests.\n\n✻ Pondering… (3s · esc to interrupt)\n\n${RULE}\n❯ \n${RULE}`
const PERMISSION = [
  '⏺ Je lance les tests.',
  '╭────────────────────────╮',
  '│ Bash command           │',
  '│   npm test             │',
  '│   Lance la suite       │',
  '│ Do you want to proceed? │',
  '│ ❯ 1. Yes               │',
  "│   2. Yes, and don't ask again for npm test commands in /docker/crm │",
  '│   3. No, and tell Claude what to do differently (esc) │',
  '╰────────────────────────╯',
].join('\n')

const PS = '  1700     1 tmux: server  tmux\n  1707  1700 sh  sh -c claude\n  1709  1707 claude  /home/alex/.local/bin/claude\n  1800  1700 bash  -bash\n'
// Après /exit : le volet %1 est revenu à son shell, plus de claude.
const PS_EXITED = '  1700     1 tmux: server  tmux\n  1707  1700 bash  -bash\n  1800  1700 bash  -bash\n'
const BASH = 'alex@monserveur:/docker/crm$ claude\n\n⏺ Bye!\nmav@monserveur:/docker/crm$ '
const IDLE_ASKING = `⏺ C’est fait, les 41 tests passent. Do you want to create a PR for this?\n\n${RULE}\n❯ \n${RULE}\n  ⏵⏵ auto mode on`

type Fake = { screen: string; panes: string; ps: string; calls: Array<{ cmd: string; args: string[]; input?: string }> }

function fakeRun(f: Fake): Run {
  return async (cmd, args, opts) => {
    f.calls.push({ cmd, args, input: opts?.input })
    if (cmd === 'ps') return { stdout: f.ps, stderr: '', code: 0 }
    if (cmd !== 'tmux') throw new Error(`inattendu : ${cmd}`)
    if (args[0] === 'list-panes') return { stdout: f.panes, stderr: '', code: 0 }
    if (args[0] === 'display-message') {
      const pane = args[args.indexOf('-t') + 1]
      const line = f.panes.split('\n').find((l) => l.split('\t')[1] === pane)
      return line ? { stdout: `${line.split('\t')[2]}\n`, stderr: '', code: 0 } : { stdout: '', stderr: "can't find pane", code: 1 }
    }
    if (args[0] === 'capture-pane') return { stdout: f.screen, stderr: '', code: 0 }
    return { stdout: '', stderr: '', code: 0 }
  }
}

const fx = (n: string) => readFileSync(join(import.meta.dirname, 'fixtures', n), 'utf8')

let t: TestContext
let f: Fake
let home: string
let cwd: string
let journal: string

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'orbite-test-claude-'))
  home = join(root, 'claude-home')
  cwd = join(root, 'projet')
  mkdirSync(join(home, 'sessions'), { recursive: true })
  mkdirSync(join(home, 'projects', projectDir(cwd)), { recursive: true })
  mkdirSync(cwd)
  writeFileSync(join(home, 'sessions', '1709.json'), JSON.stringify({ pid: 1709, sessionId: 's1', cwd, name: 'crm-e6', startedAt: 1797746584192 }))
  journal = join(home, 'projects', projectDir(cwd), 's1.jsonl')
  writeFileSync(journal, fx('conversation.jsonl'))
  const S = '\t'
  f = {
    screen: IDLE,
    ps: PS,
    calls: [],
    panes: [`orbite-test-crm${S}%1${S}1707${S}${cwd}${S}sh${S}✳ Claude Code${S}1797746579`, `orbite-test-sh${S}%2${S}1800${S}/tmp${S}bash${S}bash${S}1797746579`].join('\n') + '\n',
  }
})
afterEach(() => t?.close())

async function start(extra: Record<string, unknown> = {}) {
  t = makeTestContext('claude', { run: fakeRun(f), blocConfig: { claudeHome: home, intervalle: 20, vif: 10, pause: 1, titres: false, ...extra }, websocket: true })
  await t.ready
  await register(t.ctx)
  return t.client()
}
const keysSent = () => f.calls.filter((c) => c.args[0] === 'send-keys').map((c) => c.args.slice(1))

describe('sessions', () => {
  it('trouve le volet où tourne claude (et pas le bash à côté), et publie son état', async () => {
    const c = await start()
    c.sub('claude:sessions')
    await tick(30)
    const list = c.value('claude:sessions')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: 'orbite-test-crm', cwd, title: 'Champ téléphone du formulaire de lead', startedAt: 1797746584192, state: { kind: 'idle' } })
    expect(list[0].lines).toEqual(['✓ Modifié LeadForm.tsx · +2 −1', '✓ Créé rapport.html · +2', '→ npm test'])
  })

  it('travail : verbe et secondes, sans « À toi »', async () => {
    const c = await start()
    f.screen = WORKING
    c.sub('claude:sessions')
    await tick(60)
    expect(c.value('claude:sessions')[0].state).toMatchObject({ kind: 'working', verb: 'Pondering…', secs: 3, tool: { name: 'Bash', summary: 'npm test' } })
    expect(t.atoi()).toEqual([])
  })

  it('une session qui disparaît est retirée', async () => {
    const c = await start()
    c.sub('claude:sessions')
    f.panes = ''
    await tick(60)
    expect(c.value('claude:sessions')).toEqual([])
  })
})

describe('permission', () => {
  it('crée un « À toi » corail avec Approuver / Toujours / Refuser et notifie une seule fois', async () => {
    await start()
    f.screen = PERMISSION
    await tick(80)
    const [item] = t.atoi()
    expect(item).toMatchObject({
      id: 'claude:orbite-test-crm',
      title: 'orbite-test-crm attend ta permission',
      detail: 'Claude veut exécuter npm test.',
      severity: 'ask',
      href: '#/s/claude/orbite-test-crm',
    })
    expect(item.actions!.map((a) => [a.label, a.action, !!a.primary])).toEqual([
      ['Approuver', 'answer', true],
      ['Toujours', 'answer', false],
      ['Refuser', 'answer', false],
    ])
    expect(t.notices).toEqual([{ title: 'Claude attend ta permission', body: 'orbite-test-crm : exécuter npm test', href: '#/s/claude/orbite-test-crm', tag: 'claude-orbite-test-crm' }])
    f.screen = WORKING
    await tick(60)
    expect(t.atoi()).toEqual([])
  })

  it('Approuver relit l’écran et envoie Entrée au bon volet ; Toujours descend d’abord ; Refuser = Échap', async () => {
    const c = await start()
    f.screen = PERMISSION
    await tick(60)
    const key = (t.atoi()[0].actions![0].data as any).key
    expect(await c.act('claude', 'answer', { session: 'orbite-test-crm', choice: 'yes', key })).toEqual({ ok: true })
    expect(keysSent()).toEqual([['-t', '%1', 'Enter']])
    f.calls = []
    await c.act('claude', 'answer', { session: 'orbite-test-crm', choice: 'always', key })
    expect(keysSent()).toEqual([['-t', '%1', 'Down'], ['-t', '%1', 'Enter']])
    f.calls = []
    await c.act('claude', 'answer', { session: 'orbite-test-crm', choice: 'no' })
    expect(keysSent()).toEqual([['-t', '%1', 'Escape']])
  })

  it('refuse de répondre si la demande a changé ou n’est plus là', async () => {
    const c = await start()
    f.screen = PERMISSION
    await tick(60)
    await expect(c.act('claude', 'answer', { session: 'orbite-test-crm', choice: 'yes', key: 'ancienne' })).rejects.toThrow(/a changé/)
    f.screen = IDLE
    await expect(c.act('claude', 'answer', { session: 'orbite-test-crm', choice: 'yes' })).rejects.toThrow(/n’attend plus/)
    await expect(c.act('claude', 'answer', { session: 'claude', choice: 'yes' })).rejects.toThrow(/Aucune session Claude « claude »/)
    expect(keysSent()).toEqual([])
  })
})

describe('écrire, interrompre, touches', () => {
  it('écrit une ligne (littérale, après --) puis Entrée', async () => {
    const c = await start()
    await c.act('claude', 'send', { session: 'orbite-test-crm', text: '-v lance les tests' })
    expect(keysSent()).toEqual([['-t', '%1', '-l', '--', '-v lance les tests'], ['-t', '%1', 'Enter']])
  })

  it('plusieurs lignes : collage par un tampon tmux, puis Entrée', async () => {
    const c = await start()
    await c.act('claude', 'send', { session: 'orbite-test-crm', text: 'ligne 1\nligne 2\u0007' })
    const load = f.calls.find((x) => x.args[0] === 'load-buffer')!
    expect(load.input).toBe('ligne 1\nligne 2')
    expect(f.calls.find((x) => x.args[0] === 'paste-buffer')!.args).toEqual(['paste-buffer', '-p', '-r', '-d', '-b', load.args[2], '-t', '%1'])
    expect(keysSent()).toEqual([['-t', '%1', 'Enter']])
  })

  it('n’écrit pas pendant une demande de permission, ni un message vide', async () => {
    const c = await start()
    await expect(c.act('claude', 'send', { session: 'orbite-test-crm', text: '   ' })).rejects.toThrow(/vide/)
    f.screen = PERMISSION
    await tick(60)
    await expect(c.act('claude', 'send', { session: 'orbite-test-crm', text: 'salut' })).rejects.toThrow(/réponds d’abord/)
    expect(keysSent()).toEqual([])
  })

  it('une question dans la réponse de Claude ne bloque pas : pas de « À toi », et on peut lui répondre', async () => {
    const c = await start()
    f.screen = IDLE_ASKING
    c.sub('claude:sessions')
    await tick(60)
    expect(c.value('claude:sessions')[0].state.kind).toBe('idle')
    expect(t.atoi()).toEqual([])
    expect(t.notices).toEqual([])
    await c.act('claude', 'send', { session: 'orbite-test-crm', text: 'oui, ouvre la PR' })
    expect(keysSent()).toEqual([['-t', '%1', '-l', '--', 'oui, ouvre la PR'], ['-t', '%1', 'Enter']])
  })

  it('Claude fermé (/exit) avant le prochain sondage : rien n’est tapé dans le shell', async () => {
    const c = await start({ intervalle: 60_000 })
    f.ps = PS_EXITED
    f.screen = BASH
    f.calls = []
    for (const [action, data] of [
      ['send', { text: 'ls -la' }],
      ['keys', { keys: ['Up', 'Enter'] }],
      ['interrupt', {}],
      ['answer', { choice: 'no' }],
    ] as const) {
      await expect(c.act('claude', action, { session: 'orbite-test-crm', ...data })).rejects.toThrow(/La session Claude s'est fermée/)
    }
    expect(keysSent()).toEqual([])
    expect(f.calls.some((x) => x.args[0] === 'load-buffer' || x.args[0] === 'paste-buffer')).toBe(false)
  })

  it('un autre claude a pris la place dans le même volet : refuse aussi (pas le même processus)', async () => {
    const c = await start({ intervalle: 60_000 })
    f.ps = PS.replace('1709  1707', '1999  1707')
    await expect(c.act('claude', 'keys', { session: 'orbite-test-crm', keys: ['Enter'] })).rejects.toThrow(/s'est fermée/)
    expect(keysSent()).toEqual([])
  })

  it('Interrompre = Échap, seulement pendant le travail', async () => {
    const c = await start()
    await expect(c.act('claude', 'interrupt', { session: 'orbite-test-crm' })).rejects.toThrow(/ne travaille pas/)
    f.screen = WORKING
    await tick(60)
    await c.act('claude', 'interrupt', { session: 'orbite-test-crm' })
    expect(keysSent()).toEqual([['-t', '%1', 'Escape']])
  })

  it('touches du terminal brut : liste permise seulement', async () => {
    const c = await start()
    await c.act('claude', 'keys', { session: 'orbite-test-crm', keys: ['Up', 'Enter'] })
    await expect(c.act('claude', 'keys', { session: 'orbite-test-crm', keys: ['C-c'] })).rejects.toThrow(/non permise/)
    await expect(c.act('claude', 'keys', { session: 'orbite-test-crm', keys: ['Enter; rm -rf /'] })).rejects.toThrow(/non permise/)
    expect(keysSent()).toEqual([['-t', '%1', 'Up'], ['-t', '%1', 'Enter']])
  })
})

describe('messages en attente', () => {
  const S = 'orbite-test-crm'
  const fini = (c: any, text: string) => c.act('claude', 'send', { session: S, text, quand: 'fini' })
  const textes = () => keysSent().filter((k) => k.includes('-l')).map((k) => k.at(-1))
  const garde = () => (JSON.parse(readFileSync(join(t.ctx.dataDir, 'attente.json'), 'utf8'))[S] ?? []) as Array<{ id: string; text: string; rouverte?: boolean }>

  it('au repos, part tout de suite', async () => {
    const c = await start()
    expect(await fini(c, 'salut')).toEqual({ ok: true })
    expect(textes()).toEqual(['salut'])
  })

  it('attend que Claude ait fini, puis part un à la fois, sans « Claude a fini » entre les deux', async () => {
    const c = await start({ attenteReposMs: 30, finMin: 0 })
    f.screen = WORKING
    await tick(60)
    expect(await fini(c, 'un')).toEqual({ ok: true, attente: true })
    await fini(c, 'deux')
    await tick(80)
    expect(textes()).toEqual([])
    f.screen = IDLE
    await tick(200)
    expect(textes()).toEqual(['un'])
    expect(garde().map((g) => g.text)).toEqual(['deux'])
    expect(t.notices).toEqual([])
    f.screen = WORKING
    await tick(60)
    f.screen = IDLE
    await tick(200)
    expect(textes()).toEqual(['un', 'deux'])
    expect(garde()).toEqual([])
    f.screen = WORKING
    await tick(60)
    f.screen = IDLE
    await tick(60)
    expect(t.notices).toHaveLength(1)
  })

  it('attend aussi quand Claude se dit occupé, ou qu’un texte est commencé dans sa boîte', async () => {
    const c = await start({ attenteReposMs: 0 })
    f.screen = WORKING
    await tick(60)
    await fini(c, 'un')
    const info = join(home, 'sessions', '1709.json')
    const base = JSON.parse(readFileSync(info, 'utf8'))
    writeFileSync(info, JSON.stringify({ ...base, status: 'busy' }))
    await tick(60)
    f.screen = IDLE
    await tick(100)
    expect(textes()).toEqual([])
    f.screen = IDLE.replace('❯ ', '❯ un brouillon')
    writeFileSync(info, JSON.stringify({ ...base, status: 'idle' }))
    await tick(100)
    expect(textes()).toEqual([])
    f.screen = IDLE
    await tick(100)
    expect(textes()).toEqual(['un'])
  })

  it('envoyer maintenant, retirer, et jamais deux fois le même', async () => {
    const c = await start()
    f.screen = WORKING
    await tick(60)
    await fini(c, 'un')
    await fini(c, 'deux')
    const [un, deux] = garde()
    await c.act('claude', 'attente', { session: S, id: un.id, faire: 'maintenant' })
    expect(textes()).toEqual(['un'])
    expect(await c.act('claude', 'attente', { session: S, id: deux.id, faire: 'retirer' })).toEqual({ ok: true, text: 'deux' })
    await expect(c.act('claude', 'attente', { session: S, id: un.id, faire: 'maintenant' })).rejects.toThrow(/déjà parti/)
    expect(garde()).toEqual([])
  })

  it('une permission bloque l’envoi, et le message reste dans la liste', async () => {
    const c = await start()
    f.screen = PERMISSION
    await tick(60)
    await fini(c, 'un')
    await expect(c.act('claude', 'attente', { session: S, id: garde()[0].id, faire: 'maintenant' })).rejects.toThrow(/permission/)
    expect(garde().map((g) => g.text)).toEqual(['un'])
    expect(textes()).toEqual([])
  })

  it('session fermée puis rouverte : gardé, mais rien ne part tout seul', async () => {
    const c = await start({ attenteReposMs: 0 })
    f.screen = WORKING
    await tick(60)
    await fini(c, 'un')
    const panes = f.panes
    f.panes = ''
    await tick(60)
    f.panes = panes
    f.screen = IDLE
    await tick(120)
    expect(textes()).toEqual([])
    expect(garde()).toMatchObject([{ text: 'un', rouverte: true }])
  })
})

describe('fin d’un long travail', () => {
  it('notifie quand Claude repasse au repos après avoir travaillé assez longtemps', async () => {
    await start({ finMin: 0 })
    f.screen = WORKING
    await tick(60)
    f.screen = IDLE
    await tick(60)
    expect(t.notices).toEqual([{ title: 'orbite-test-crm : Claude a fini', body: "J'ajoute un champ telephone au formulaire.", href: '#/s/claude/orbite-test-crm', tag: 'claude-orbite-test-crm' }])
  })
})

describe('aperçu de fichiers', () => {
  it('sert un fichier du dossier de la session, avec les bons en-têtes', async () => {
    await start()
    writeFileSync(join(cwd, 'rapport.html'), '<h1>Rapport</h1>')
    writeFileSync(join(cwd, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const html = await t.app.inject({ url: '/api/b/claude/file?session=orbite-test-crm&path=rapport.html' })
    expect(html.statusCode).toBe(200)
    expect(html.headers['content-type']).toMatch(/text\/html/)
    expect(html.headers['content-security-policy']).toMatch(/sandbox allow-scripts.*connect-src 'none'/)
    expect(html.body).toBe('<h1>Rapport</h1>')
    const png = await t.app.inject({ url: `/api/b/claude/file?session=orbite-test-crm&path=${encodeURIComponent(join(cwd, 'image.png'))}` })
    expect(png.statusCode).toBe(200)
    expect(png.headers['content-type']).toBe('image/png')
  })

  it('refuse ce qui sort du dossier, les types inconnus et les sessions inconnues', async () => {
    await start()
    writeFileSync(join(cwd, '..', 'secret.html'), 'non')
    writeFileSync(join(cwd, 'env.sh'), 'non')
    const q = (p: string, s = 'orbite-test-crm') => t.app.inject({ url: `/api/b/claude/file?session=${s}&path=${encodeURIComponent(p)}` })
    expect((await q('../secret.html')).statusCode).toBe(403)
    expect((await q(join(cwd, '..', 'secret.html'))).statusCode).toBe(403)
    expect((await q('env.sh')).statusCode).toBe(415)
    expect((await q('absent.png')).statusCode).toBe(404)
    expect((await q('rapport.html', 'autre')).statusCode).toBe(404)
  })
})

describe('WebSocket /b/claude/live/:session', () => {
  function open(url: string) {
    const ws = new WebSocket(url)
    const msgs: any[] = []
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))))
    return { ws, msgs, ready: new Promise((r) => ws.once('open', r)) }
  }

  it('envoie la conversation, puis les ajouts du journal et l’état de l’écran', async () => {
    await start()
    await t.app.listen({ port: 0, host: '127.0.0.1' })
    const port = (t.app.server.address() as any).port
    const a = open(`ws://127.0.0.1:${port}/b/claude/live/orbite-test-crm`)
    await a.ready
    await tick(50)
    const hello = a.msgs.find((m) => m.t === 'hello')
    expect(hello.meta).toMatchObject({ id: 'orbite-test-crm', cwd, branch: 'main', model: 'claude-opus-5-5' })
    expect(hello.items.map((i: any) => i.kind)).toEqual(['user', 'text', 'tool', 'tool', 'tool', 'tool'])
    expect(hello.files.map((x: any) => x.path)).toEqual(['/docker/crm/rapport.html', '/docker/crm/src/leads/LeadForm.tsx'])

    appendFileSync(journal, fx('suite.jsonl'))
    f.screen = WORKING
    await tick(80)
    const items = a.msgs.filter((m) => m.t === 'items').flatMap((m) => m.items)
    expect(items.find((i: any) => i.id === 'toolu_bash')).toMatchObject({ status: 'ok', byUser: true })
    expect(a.msgs.filter((m) => m.t === 'state').at(-1).state).toMatchObject({ kind: 'working', verb: 'Pondering…' })

    // Terminal brut : l'écran complet seulement si demandé.
    expect(a.msgs.some((m) => m.t === 'screen')).toBe(false)
    a.ws.send(JSON.stringify({ t: 'mode', term: true }))
    await tick(60)
    expect(a.msgs.filter((m) => m.t === 'screen').at(-1).text).toBe(WORKING)
    a.ws.close()
  })

  it('répond {t:"pong"} à {t:"ping"}', async () => {
    await start()
    await t.app.listen({ port: 0, host: '127.0.0.1' })
    const port = (t.app.server.address() as any).port
    const a = open(`ws://127.0.0.1:${port}/b/claude/live/orbite-test-crm`)
    await a.ready
    a.ws.send(JSON.stringify({ t: 'ping' }))
    await tick(50)
    expect(a.msgs.filter((m) => m.t === 'pong')).toHaveLength(1)
    a.ws.close()
  })

  it('session inconnue : « absent », puis bonjour quand elle apparaît', async () => {
    const panes = f.panes
    f.panes = ''
    await start()
    await t.app.listen({ port: 0, host: '127.0.0.1' })
    const port = (t.app.server.address() as any).port
    const a = open(`ws://127.0.0.1:${port}/b/claude/live/orbite-test-crm`)
    await a.ready
    await tick(30)
    expect(a.msgs.map((m) => m.t)).toEqual(['absent'])
    f.panes = panes
    await tick(80)
    expect(a.msgs.some((m) => m.t === 'hello')).toBe(true)
    a.ws.close()
  })
})

describe('sous-agents', () => {
  it('au repos avec un agent au travail : la session le dit, sa conversation suit en direct, la fin attend', async () => {
    const dir = join(journal.replace(/\.jsonl$/, ''), 'subagents')
    mkdirSync(dir, { recursive: true })
    const meta = { description: 'Lot serveur', toolUseId: 'toolu_x' }
    const ligne = (id: string) => JSON.stringify({ isSidechain: true, type: 'assistant', uuid: id, message: { content: [{ type: 'text', text: `Étape ${id}` }] } }) + '\n'
    writeFileSync(join(home, 'sessions', '1709.json'), JSON.stringify({ pid: 1709, sessionId: 's1', cwd, startedAt: Date.now() - 60_000 }))
    writeFileSync(join(dir, 'agent-a1.meta.json'), JSON.stringify(meta))
    writeFileSync(join(dir, 'agent-a1.jsonl'), ligne('un'))
    f.screen = WORKING
    const c = await start({ agentsMs: 5, finMin: 0 })
    c.sub('claude:sessions')
    await tick(60)
    f.screen = IDLE
    await tick(60)
    expect(c.value('claude:sessions')[0]).toMatchObject({ state: { kind: 'idle' }, agents: 1 })
    expect(t.notices).toEqual([])

    await t.app.listen({ port: 0, host: '127.0.0.1' })
    const ws = new WebSocket(`ws://127.0.0.1:${(t.app.server.address() as any).port}/b/claude/live/orbite-test-crm`)
    const msgs: any[] = []
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))))
    await new Promise((r) => ws.once('open', r))
    await tick(40)
    expect(msgs.find((m) => m.t === 'hello').agents).toMatchObject([{ id: 'a1', desc: 'Lot serveur', state: 'working', doing: 'Étape un' }])
    ws.send(JSON.stringify({ t: 'agent', id: 'a1' }))
    await tick(40)
    appendFileSync(join(dir, 'agent-a1.jsonl'), ligne('deux'))
    await tick(60)
    const vus = msgs.filter((m) => m.t === 'agent')
    expect(vus[0]).toMatchObject({ id: 'a1', all: true, items: [{ id: 'un' }] })
    expect(vus.at(-1).items.at(-1)).toMatchObject({ id: 'deux' })

    writeFileSync(join(dir, 'agent-a1.meta.json'), JSON.stringify({ ...meta, finished: true }))
    f.screen = WORKING
    await tick(60)
    f.screen = IDLE
    await tick(60)
    expect(c.value('claude:sessions')[0].agents).toBeUndefined()
    expect(t.notices.map((n) => n.title)).toEqual(['orbite-test-crm : Claude a fini'])
    ws.close()
  })
})

describe('nouvelle version de Claude Code', () => {
  const DIM = `⏺ Fini.\n\n${RULE}\n\x1b[39m❯\u00a0\x1b[2mok go déploie\x1b[0m\n${RULE}\n  auto mode on`
  const box = (x: string) => `⏺ Fini.\n\n${RULE}\n❯ ${x}\n${RULE}\n  auto mode on`
  const info = (o: Record<string, unknown> = {}) =>
    writeFileSync(join(home, 'sessions', '1709.json'), JSON.stringify({ pid: 1709, sessionId: 's1', cwd, version: '2.1.353', status: 'idle', statusUpdatedAt: Date.now() - 3_600_000, ...o }))
  const bin = () => {
    const v = join(home, '2.1.354')
    writeFileSync(v, '')
    symlinkSync(v, join(home, 'claude'))
    return { binaire: join(home, 'claude') }
  }
  /** Un tmux qui affiche ce qu'on tape. */
  const echo = () => {
    const run = fakeRun(f)
    return (async (cmd, args, o) => {
      if (args[0] === 'send-keys' && args.includes('-l')) f.screen = box(args.at(-1)!)
      return run(cmd, args, o)
    }) as Run
  }
  async function go(extra: Record<string, unknown> = {}) {
    t = makeTestContext('claude', { run: echo(), blocConfig: { claudeHome: home, intervalle: 20, vif: 10, pause: 1, ...bin(), ...extra }, websocket: true })
    await t.ready
    await register(t.ctx)
    await tick(120)
    return t.client()
  }

  it('au repos avec une suggestion pâle : /restart, une seule fois', async () => {
    info()
    f.screen = DIM
    await go()
    f.screen = DIM
    await tick(80)
    expect(keysSent()).toEqual([
      ['-t', '%1', '-l', '--', '/restart'],
      ['-t', '%1', 'Enter'],
    ])
  })

  it.each([
    ['message commencé', {}, box('ne perds pas ça')],
    ['commande en arrière-plan', { status: 'shell' }, IDLE],
    ['occupée', { status: 'busy' }, IDLE],
    ['au repos depuis peu', { statusUpdatedAt: Date.now() }, IDLE],
    ['déjà à jour', { version: '2.1.354' }, IDLE],
    ['demande de permission', {}, PERMISSION],
  ])('ne touche à rien : %s', async (_n, o, screen) => {
    info(o)
    f.screen = screen
    await go()
    expect(keysSent()).toEqual([])
  })

  it('majAuto: false : signalée dans la carte, le bouton redémarre, refus si occupée', async () => {
    info()
    f.screen = DIM
    const c = await go({ majAuto: false })
    c.sub('claude:sessions')
    await tick(30)
    expect(c.value('claude:sessions')[0].update).toBe('2.1.354')
    expect(keysSent()).toEqual([])
    await expect(c.act('claude', 'restart', { session: 'orbite-test-crm' })).resolves.toMatchObject({ ok: true })
    expect(keysSent()).toHaveLength(2)
    f.screen = WORKING
    await expect(c.act('claude', 'restart', { session: 'orbite-test-crm' })).rejects.toThrow(/travaille/)
  })

  /** Une session de projet : /exit ferme Claude, la ligne de relance le rouvre (sauf si `coince`). */
  const projet = (args: string[], coince = false) => {
    mkdirSync(join(home, 'proc', '1709'), { recursive: true })
    writeFileSync(join(home, 'proc', '1709', 'cmdline'), ['claude', ...args].map((a) => a + '\0').join(''))
    const run = fakeRun(f)
    let tape = ''
    return (async (cmd, a, o) => {
      if (a[0] === 'send-keys') {
        if (a.includes('-l')) f.screen = box((tape = a.at(-1)!))
        else if (tape === '/exit' && !coince) [f.ps, f.screen] = [PS_EXITED, BASH]
        else if (tape.startsWith('cd ')) [f.ps, f.screen] = [PS.replace(/1709/g, '1710'), IDLE]
      }
      return run(cmd, a, o)
    }) as Run
  }
  const goProjet = async (args: string[], coince = false) => {
    info()
    f.screen = DIM
    t = makeTestContext('claude', { run: projet(args, coince), blocConfig: { claudeHome: home, intervalle: 20, vif: 10, pause: 1, ...bin(), majAuto: false, proc: join(home, 'proc'), relanceMs: 200 }, websocket: true })
    await t.ready
    await register(t.ctx)
    await tick(60)
    return t.client()
  }

  it('session de projet : fermée puis rouverte avec sa consigne et sa conversation, jamais /restart', async () => {
    const c = await goProjet(['--append-system-prompt-file', '/tmp/mon projet/C.md', '--resume', 'ancienne'])
    await expect(c.act('claude', 'restart', { session: 'orbite-test-crm' })).resolves.toMatchObject({ ok: true })
    expect(keysSent()).toEqual([
      ['-t', '%1', '-l', '--', '/exit'],
      ['-t', '%1', 'Enter'],
      ['-t', '%1', '-l', '--', `cd ${cwd} && ${join(home, 'claude')} --append-system-prompt-file '/tmp/mon projet/C.md' --resume s1`],
      ['-t', '%1', 'Enter'],
    ])
  })

  it('session de projet : rien n’est tapé dans le terminal si Claude ne se ferme pas', async () => {
    const c = await goProjet(['--append-system-prompt-file', '/tmp/C.md'], true)
    await expect(c.act('claude', 'restart', { session: 'orbite-test-crm' })).rejects.toThrow(/ne s’est pas fermé/)
    expect(keysSent()).toHaveLength(2)
  })

  it('options inconnues ou première demande en argument : on ne ferme rien', async () => {
    const c = await goProjet(['--append-system-prompt-file', '/tmp/C.md', 'fais ceci'])
    await expect(c.act('claude', 'restart', { session: 'orbite-test-crm' })).rejects.toThrow(/options/)
    expect(keysSent()).toEqual([])
  })
})
