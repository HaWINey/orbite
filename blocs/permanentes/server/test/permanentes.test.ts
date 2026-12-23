import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Run, RunOptions, RunResult } from '../../../../server/src/types.ts'
import { register, sessionEnv, type Etat } from '../index.ts'

/**
 * Un faux serveur : crontab, tmux, docker, systemctl et journalctl sont simulés.
 * Aucun vrai binaire n'est lancé ; les actions sont seulement notées dans `calls`.
 */
class FakeServer {
  calls: Array<{ cmd: string; args: string[]; opts?: RunOptions }> = []
  crontab = ''
  sessions = new Map<string, number>([['claude', 1766210578]])
  containers = new Map<string, { status: string; health?: string; exit?: number }>([
    ['plex', { status: 'running', health: 'healthy' }],
    ['jellyfin', { status: 'running', health: 'healthy' }],
    ['crm-app', { status: 'running' }],
    ['immich_server', { status: 'running', health: 'healthy' }],
  ])
  units = new Map<string, { active: string; sub: string; result?: string }>()
  journal = ''
  dockerDown = false
  restartFails = false

  ok = (stdout = ''): RunResult => ({ stdout, stderr: '', code: 0 })
  run: Run = async (cmd, args, opts) => {
    if (!Array.isArray(args)) throw new Error('arguments en tableau seulement')
    this.calls.push({ cmd, args, opts })
    switch (cmd) {
      case 'systemd-run': {
        // Faux systemd-run : la commande après « -- » est lancée (ici, simulée) dans son propre scope.
        const sep = args.indexOf('--')
        if (sep < 0) throw new Error('systemd-run sans --')
        return this.run(args[sep + 1], args.slice(sep + 2), opts)
      }
      case 'crontab':
        return args[0] === '-l' ? this.ok(this.crontab) : { stdout: '', stderr: 'interdit', code: 1 }
      case 'tmux':
        if (args[0] === 'list-sessions') {
          if (!this.sessions.size) return { stdout: '', stderr: 'no server running on /tmp/tmux-1000/default', code: 1 }
          return this.ok([...this.sessions].map(([n, c]) => `${n}\t${c}\t0`).join('\n') + '\n')
        }
        if (args[0] === 'has-session') return this.sessions.has(args[2].replace(/^=/, '')) ? this.ok() : { stdout: '', stderr: "can't find session", code: 1 }
        if (args[0] === 'new-session') {
          this.sessions.set(args[args.indexOf('-s') + 1], 1766300000)
          return this.ok()
        }
        throw new Error(`tmux ${args[0]} non prévu`)
      case 'docker': {
        if (this.dockerDown) throw new Error('spawn docker ENOENT')
        if (args[0] === 'inspect') {
          const names = args.slice(args.indexOf('--format') + 2)
          const lines: string[] = []
          const missing: string[] = []
          for (const n of names) {
            const c = this.containers.get(n)
            if (!c) missing.push(n)
            else lines.push(`/${n}\t${c.status}\t${c.health ?? ''}\t2026-12-20T06:03:02.9Z\t${c.exit ?? 0}`)
          }
          return { stdout: lines.join('\n') + (lines.length ? '\n' : ''), stderr: missing.map((m) => `Error: No such container: ${m}`).join('\n'), code: missing.length ? 1 : 0 }
        }
        if (args[0] === 'restart') {
          if (this.restartFails) return { stdout: '', stderr: 'Error response from daemon: boom', code: 1 }
          const c = this.containers.get(args.at(-1)!)
          if (c) Object.assign(c, { status: 'running', health: 'healthy' })
          return this.ok(args.at(-1) + '\n')
        }
        throw new Error(`docker ${args[0]} non prévu`)
      }
      case 'systemctl': {
        if (args[1] === 'show') {
          const units = args.slice(args.indexOf('--') + 1)
          return this.ok(
            units
              .map((u) => {
                const s = this.units.get(u)
                if (!s) return `Id=${u}\nLoadState=not-found\nActiveState=inactive\nSubState=dead\nResult=success\nActiveEnterTimestamp=\n`
                return `Id=${u}\nLoadState=loaded\nActiveState=${s.active}\nSubState=${s.sub}\nResult=${s.result ?? 'success'}\nActiveEnterTimestamp=Sun 2026-12-20 06:03:02 UTC\n`
              })
              .join('\n'),
          )
        }
        if (args[1] === 'restart') {
          this.units.set(args.at(-1)!, { active: 'active', sub: 'running' })
          return this.ok()
        }
        throw new Error(`systemctl ${args[1]} non prévu`)
      }
      case 'journalctl':
        return this.ok(this.journal)
    }
    throw new Error(`${cmd} non prévu dans ce test`)
  }
  did(cmd: string, first: string) {
    return this.calls.filter((c) => c.cmd === cmd && c.args.includes(first))
  }
}

let t: TestContext
let srv: FakeServer
let dir: string
beforeEach(() => {
  srv = new FakeServer()
  dir = mkdtempSync(join(tmpdir(), 'orbite-test-permanentes-'))
})
afterEach(async () => {
  await t?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Attend qu'une condition soit vraie (la première sonde est asynchrone ; la machine peut être chargée). */
async function until(ok: () => boolean, ms = 3000) {
  for (let waited = 0; !ok() && waited < ms; waited += 10) await tick(10)
  expect(ok()).toBe(true)
}

const log = (name: string, minutesAgo: number) => {
  const p = join(dir, `${name}.log`)
  writeFileSync(p, 'ok\n')
  const at = (Date.now() - minutesAgo * 60_000) / 1000
  utimesSync(p, at, at)
  return p
}

const QUATRE = ['plex', 'jellyfin', 'crm-app', 'immich_server']
async function start(blocConfig: Record<string, unknown> = {}) {
  t = makeTestContext('permanentes', { blocConfig: { intervalle: 600_000, ...blocConfig }, run: srv.run })
  await register(t.ctx)
  const c = t.client()
  c.sub('permanentes:etat')
  await until(() => c.value('permanentes:etat') !== undefined)
  return c
}
const refresh = async (c: Awaited<ReturnType<typeof start>>) => {
  await c.act('permanentes', 'actualiser')
  return c.value<Etat>('permanentes:etat')!
}
const byId = (e: Etat, id: string) => e.items.find((p) => p.id === id)

describe('bloc permanentes (serveur)', () => {
  it('agrège tmux @reboot, workers cron, conteneurs et services en un seul état', async () => {
    const worker = log('crm-worker', 1)
    srv.crontab = [
      `@reboot /usr/bin/tmux new-session -d -s claude -c /docker/crm '/home/alex/.local/bin/claude'`,
      `*/2 * * * * /docker/crm/scripts/appel-worker.sh jobs >> ${worker} 2>&1`,
      `30 7 * * * /docker/crm/scripts/sauvegarde-db.sh >> ${join(dir, 'backup.log')} 2>&1`,
    ].join('\n')
    srv.units.set('mon-api.service', { active: 'active', sub: 'running' })
    const c = await start({ containers: QUATRE, services: ['mon-api'] })
    const e = c.value<Etat>('permanentes:etat')!
    expect(e.items.map((p) => [p.id, p.state])).toEqual([
      ['tmux:claude', 'ok'],
      ['worker:crm-worker', 'ok'],
      ['container:plex', 'ok'],
      ['container:jellyfin', 'ok'],
      ['container:crm-app', 'ok'],
      ['container:immich_server', 'ok'],
      ['service:mon-api', 'ok'],
    ])
    expect(e).toMatchObject({ up: 7, total: 7 })
    expect(byId(e, 'worker:crm-worker')).toMatchObject({ period: 2, source: worker, restart: false })
    expect(byId(e, 'worker:crm-worker')!.seenAt).toBeGreaterThan(Date.now() - 2 * 60_000)
    expect(byId(e, 'tmux:claude')!.since).toBe(1766210578 * 1000)
    expect(byId(e, 'service:mon-api')!.since).toBe(Date.parse('2026-12-20T06:03:02Z'))
    // lecture seule : la crontab n'est que lue
    expect(srv.calls.filter((x) => x.cmd === 'crontab').every((x) => x.args.join(' ') === '-l')).toBe(true)
    expect(t.atoi()).toEqual([])
  })

  it('le worker sans journal de sortie est daté par le journal de cron', async () => {
    srv.crontab = '*/2 * * * * bash /docker/robot-musique/watchdog.sh\n'
    const at = Math.floor(Date.now() / 1000) - 60
    srv.journal = `${at}.000000 monserveur CRON[12]: (alex) CMD (bash /docker/robot-musique/watchdog.sh)\n`
    const c = await start({ containers: [] })
    const w = byId(c.value<Etat>('permanentes:etat')!, 'worker:robot-musique')!
    expect(w).toMatchObject({ state: 'ok', seenAt: at * 1000 })
    expect(srv.did('journalctl', '-u')[0].args).toEqual(expect.arrayContaining(['-u', 'cron', '-o', 'short-unix']))
  })

  it('un worker en retard devient jaune, puis rouge', async () => {
    srv.crontab = `*/2 * * * * /x/worker.sh >> ${log('lent', 7)} 2>&1\n*/2 * * * * /y/worker.sh >> ${log('mort', 40)} 2>&1\n`
    const c = await start({ containers: [] })
    const e = c.value<Etat>('permanentes:etat')!
    expect(byId(e, 'worker:lent')!.state).toBe('warn')
    expect(byId(e, 'worker:mort')!.state).toBe('bad')
    expect(e).toMatchObject({ up: 1, total: 2 })
  })

  it('distingue arrêté, introuvable, en mauvaise santé ; Docker injoignable = inconnu', async () => {
    srv.containers.set('plex', { status: 'exited', exit: 137 })
    srv.containers.set('jellyfin', { status: 'running', health: 'unhealthy' })
    srv.containers.delete('crm-app')
    const c = await start({ containers: QUATRE })
    const e = c.value<Etat>('permanentes:etat')!
    expect(byId(e, 'container:plex')).toMatchObject({ state: 'bad', detail: 'arrêté (code 137)' })
    expect(byId(e, 'container:jellyfin')).toMatchObject({ state: 'warn' })
    expect(byId(e, 'container:crm-app')).toMatchObject({ state: 'bad', detail: 'introuvable' })
    srv.dockerDown = true
    const e2 = await refresh(c)
    expect(e2.items.every((p) => p.state === 'unknown')).toBe(true)
  })

  it('une permanente qui tombe : « À toi » fault + une seule notification, puis tout s’efface au retour', async () => {
    const c = await start({ containers: ['plex'] })
    srv.containers.set('plex', { status: 'exited', exit: 1 })
    await refresh(c)
    expect(t.atoi()).toEqual([]) // une seule sonde rouge : on attend la confirmation
    await refresh(c)
    expect(t.atoi()).toMatchObject([
      {
        id: 'permanentes:container:plex',
        severity: 'fault',
        title: 'Plex : en panne',
        detail: 'Tes films et tes séries. Il devrait toujours rouler, mais il est arrêté.',
        faire: expect.stringContaining('Touche Redémarrer'),
        href: '#/s/permanentes/plex',
        actions: [{ label: 'Redémarrer', topic: 'permanentes', action: 'redemarrer', data: { id: 'container:plex' }, confirm: 'Redémarrer plex ?' }],
      },
    ])
    expect(t.atoi()[0].actions![0].primary).toBeUndefined()
    await refresh(c)
    expect(t.notices).toEqual([
      { title: 'plex est tombé', body: 'Le conteneur plex : arrêté (code 1).', href: '#/s/permanentes/plex', tag: 'permanentes:container:plex' },
    ])
    srv.containers.set('plex', { status: 'running' })
    await refresh(c)
    expect(t.atoi()).toEqual([])
  })

  it('une session du démarrage fermée ne va pas dans « À toi » et ne sonne pas', async () => {
    srv.crontab = `@reboot /usr/bin/tmux new-session -d -s claude -c /docker/crm '/home/alex/.local/bin/claude'\n`
    srv.sessions.clear()
    const c = await start({ containers: [], confirmations: 1 })
    await refresh(c)
    expect(byId(c.value<Etat>('permanentes:etat')!, 'tmux:claude')!.state).toBe('bad')
    expect(t.atoi()).toEqual([])
    expect(t.notices).toEqual([])
  })

  it('ne renvoie pas la notification après un redémarrage d’Orbite (mémoire dans dataDir)', async () => {
    srv.containers.set('plex', { status: 'exited', exit: 1 })
    const c = await start({ containers: ['plex'], confirmations: 1 })
    expect(t.notices).toHaveLength(1)
    const dataDir = t.ctx.dataDir
    await t.close()
    t = makeTestContext('permanentes', { blocConfig: { intervalle: 600_000, containers: ['plex'], confirmations: 1 }, run: srv.run })
    Object.assign(t.ctx, { dataDir })
    await register(t.ctx)
    await until(() => t.atoi().length === 1)
    await tick(20)
    expect(t.notices).toEqual([])
    void c
  })

  it('redémarre un conteneur par docker restart (faux binaire), avec son nom en argument', async () => {
    srv.containers.set('plex', { status: 'exited', exit: 1 })
    const c = await start({ containers: ['plex'] })
    const r = await c.act('permanentes', 'redemarrer', { id: 'container:plex' })
    expect(r).toMatchObject({ message: 'plex redémarré.', item: { state: 'ok' } })
    expect(srv.did('docker', 'restart').map((x) => x.args)).toEqual([['restart', '--', 'plex']])
  })

  it('un échec de redémarrage remonte en français, avec le message du programme', async () => {
    srv.restartFails = true
    const c = await start({ containers: ['plex'] })
    await expect(c.act('permanentes', 'redemarrer', { id: 'container:plex' })).rejects.toThrow('Le redémarrage de plex a échoué : Error response from daemon: boom')
  })

  it('redémarre un service par systemctl --user restart', async () => {
    srv.units.set('mon-api.service', { active: 'failed', sub: 'failed', result: 'exit-code' })
    const c = await start({ containers: [], services: ['mon-api'] })
    expect(byId(c.value<Etat>('permanentes:etat')!, 'service:mon-api')).toMatchObject({ state: 'bad', detail: 'en échec (exit-code)' })
    await c.act('permanentes', 'redemarrer', { id: 'service:mon-api' })
    expect(srv.did('systemctl', 'restart').map((x) => x.args)).toEqual([['--user', 'restart', '--', 'mon-api.service']])
    expect(byId(c.value<Etat>('permanentes:etat')!, 'service:mon-api')!.state).toBe('ok')
  })

  it('recrée une session tmux absente comme la ligne @reboot, sans jamais toucher une session vivante', async () => {
    srv.crontab = `@reboot /usr/bin/tmux new-session -d -s claude -c /docker/crm '/home/alex/.local/bin/claude'\n`
    srv.sessions.clear()
    const c = await start({ containers: [] })
    expect(byId(c.value<Etat>('permanentes:etat')!, 'tmux:claude')).toMatchObject({ state: 'bad', detail: 'session absente' })
    await c.act('permanentes', 'redemarrer', { id: 'tmux:claude' })
    expect(srv.did('tmux', 'new-session').map((x) => x.args)).toEqual([
      ['new-session', '-d', '-s', 'claude', '-c', '/docker/crm', '/home/alex/.local/bin/claude'],
    ])
    // Le nouveau serveur tmux naît hors du cgroup d'Orbite : un « systemctl --user restart orbite » ne le tue pas.
    const sr = srv.calls.filter((x) => x.cmd === 'systemd-run')
    expect(sr.map((x) => x.args)).toEqual([
      ['--user', '--scope', '--quiet', '--collect', '--', 'tmux', 'new-session', '-d', '-s', 'claude', '-c', '/docker/crm', '/home/alex/.local/bin/claude'],
    ])
    expect(srv.calls.filter((x) => x.cmd === 'tmux' && x.args[0] === 'new-session')).toHaveLength(1)
    // Environnement propre, comme au démarrage : pas celui d'Orbite (NODE_ENV, PATH de fnm).
    const env = sr[0].opts!.env!
    expect(env.NODE_ENV).toBeUndefined()
    expect(env.PATH).toBe(`${env.HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin`)
    expect(env.HOME).toBeTruthy()
    expect(env.USER).toBeTruthy()
    expect(env.LANG).toBeTruthy()
    expect(Object.keys(env).sort()).toEqual(expect.arrayContaining(['HOME', 'LANG', 'PATH', 'USER', 'XDG_RUNTIME_DIR']))
    expect(Object.keys(env).every((k) => ['HOME', 'USER', 'LOGNAME', 'LANG', 'SHELL', 'PATH', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].includes(k))).toBe(true)
    expect(byId(c.value<Etat>('permanentes:etat')!, 'tmux:claude')!.state).toBe('ok')
    await expect(c.act('permanentes', 'redemarrer', { id: 'tmux:claude' })).rejects.toThrow('La session claude tourne déjà')
    expect(srv.did('tmux', 'kill-session')).toEqual([])
    expect(srv.did('tmux', 'new-session')).toHaveLength(1)
  })

  it('les sessions tmux de la config s’ajoutent ; « ignorer » cache une permanente', async () => {
    const c = await start({ containers: ['plex', 'jellyfin'], tmux: [{ name: 'claude-crm', cwd: '/docker/crm' }, { name: 'a;b' }], ignorer: ['jellyfin'] })
    const e = c.value<Etat>('permanentes:etat')!
    expect(e.items.map((p) => p.id)).toEqual(['tmux:claude-crm', 'container:plex'])
    expect(byId(e, 'tmux:claude-crm')!.state).toBe('bad')
  })

  it('refuse de redémarrer un worker ou une permanente inconnue', async () => {
    srv.crontab = `*/2 * * * * /x/worker.sh >> ${log('w', 1)} 2>&1\n`
    const c = await start({ containers: [] })
    await expect(c.act('permanentes', 'redemarrer', { id: 'worker:w' })).rejects.toThrow('cron le relance tout seul')
    await expect(c.act('permanentes', 'redemarrer', { id: 'container:portainer' })).rejects.toThrow('Je ne connais pas cette permanente.')
    await expect(c.act('permanentes', 'redemarrer', {})).rejects.toThrow('id manquant')
    expect(srv.did('docker', 'restart')).toEqual([])
  })

  it('n’accepte que des noms de conteneur sûrs dans la config', async () => {
    const c = await start({ containers: ['plex', '--rm', 'x y'] })
    expect(c.value<Etat>('permanentes:etat')!.items.map((p) => p.name)).toEqual(['plex'])
  })

  it('pas de crontab : rien à suivre de ce côté ; crontab illisible : signalé', async () => {
    const c = await start({ containers: [] })
    expect(c.value<Etat>('permanentes:etat')).toMatchObject({ items: [], up: 0, total: 0 })
    expect(c.value<Etat>('permanentes:etat')!.cronError).toBeUndefined()
    const real = srv.run
    srv.run = async (cmd, args) => (cmd === 'crontab' ? { stdout: '', stderr: 'crontab: permission refusée', code: 1 } : real(cmd, args))
    await t.close()
    t = makeTestContext('permanentes', { blocConfig: { intervalle: 600_000, containers: [] }, run: srv.run })
    await register(t.ctx)
    const d = t.client()
    d.sub('permanentes:etat')
    await until(() => d.value('permanentes:etat') !== undefined)
    expect(d.value<Etat>('permanentes:etat')!.cronError).toBe('crontab: permission refusée')
  })

  it('répond aussi en HTTP sous /api/b/permanentes/etat', async () => {
    await start({ containers: ['plex'] })
    const r = await t.app.inject({ url: '/api/b/permanentes/etat' })
    expect(r.json()).toMatchObject({ up: 1, total: 1 })
  })
})

describe('sessionEnv', () => {
  it('garde seulement l’environnement d’un démarrage normal, avec ~/.local/bin dans le PATH', () => {
    const env = sessionEnv({
      HOME: '/home/alex',
      USER: 'alex',
      LANG: 'fr_CA.UTF-8',
      NODE_ENV: 'production',
      PATH: '/home/alex/.local/share/fnm/aliases/default/bin:/usr/local/bin:/usr/bin:/bin',
      XDG_RUNTIME_DIR: '/run/user/1000',
      ORBITE_SECRET: 'x',
    })
    expect(env).toEqual({
      HOME: '/home/alex',
      USER: 'alex',
      LOGNAME: 'alex',
      LANG: 'fr_CA.UTF-8',
      SHELL: '/bin/bash',
      PATH: '/home/alex/.local/bin:/usr/local/bin:/usr/bin:/bin',
      XDG_RUNTIME_DIR: '/run/user/1000',
    })
  })
})
