import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Run } from '../../../../server/src/types.ts'
import type { DockerEtat, LogMsg } from '../../types.ts'
import { register } from '../index.ts'
import { conteneur, FauxDocker } from './faux-docker.ts'

let docker: FauxDocker
let t: TestContext
let runs: string[][]
const run: Run = async (cmd, args) => {
  runs.push([cmd, ...args])
  return { stdout: '', stderr: ' Container crm-app  Restarting\n', code: 0 }
}

/** Peu après la panne du banc (30 novembre au Québec) : c'est encore une nouvelle. */
const FRAIS = Date.parse('2026-12-01T12:00:00Z')

async function demarrer(blocConfig: Record<string, unknown> = {}, runFn: Run = run, now = FRAIS) {
  t = makeTestContext('docker', { blocConfig: { socket: docker.socket, intervalle: 20, repos: 20, intervalleStats: 20, ...blocConfig }, run: runFn, websocket: true, now: () => now })
  await t.ready
  await register(t.ctx)
  await t.app.ready()
  const c = t.client()
  c.sub('docker:etat')
  await attendre(() => c.value('docker:etat'))
  return c
}

async function attendre<T>(f: () => T | undefined | false, ms = 2000): Promise<T> {
  for (let i = 0; i < ms / 5; i++) {
    const v = f()
    if (v) return v
    await tick(5)
  }
  throw new Error('attendre : délai dépassé')
}

beforeEach(async () => {
  runs = []
  docker = new FauxDocker()
  docker.conteneurs = [
    conteneur('crm-app', { projet: 'crm', dossier: '/docker/crm', Ports: [{ IP: '0.0.0.0', PublicPort: 3010, PrivatePort: 3000, Type: 'tcp' }] }),
    conteneur('crm-postgres', { projet: 'crm', dossier: '/docker/crm' }),
    conteneur('immich_server', { projet: 'immich', Ports: [{ IP: '0.0.0.0', PublicPort: 2283, PrivatePort: 2283, Type: 'tcp' }] }),
    conteneur('banc-portail-app', {
      State: 'exited',
      Status: 'Exited (255) 2 weeks ago',
      HostConfig: { NetworkMode: 'banc-portail' },
      inspect: { State: { ExitCode: 255, FinishedAt: '2026-12-01T02:51:16.305Z', OOMKilled: false } },
    }),
    conteneur('banc-portail-pg', {
      State: 'exited',
      Status: 'Exited (255) 2 weeks ago',
      HostConfig: { NetworkMode: 'banc-portail' },
      inspect: { State: { ExitCode: 255, FinishedAt: '2026-12-01T02:51:10.000Z', OOMKilled: false } },
    }),
    conteneur('chatbotx-init-1', { projet: 'chatbotx', State: 'exited', Status: 'Exited (0) 6 weeks ago', inspect: { State: { ExitCode: 0 } } }),
  ]
  await docker.start()
})
afterEach(async () => {
  await t?.close()
  await docker.close()
})

describe('bloc docker (serveur) : lecture', () => {
  it('publie les conteneurs regroupés par projet, avec les comptes et les liens web', async () => {
    const c = await demarrer()
    const e = c.value<DockerEtat>('docker:etat')!
    if (!e.ok) throw new Error(e.erreur)
    expect(e.comptes).toEqual({ marche: 3, plante: 2, fini: 1 })
    expect(e.projets.map((p) => [p.nom, p.compose, p.conteneurs.map((x) => `${x.nom}:${x.etat}`)])).toEqual([
      ['banc-portail', false, ['banc-portail-app:plante', 'banc-portail-pg:plante']],
      ['chatbotx', true, ['chatbotx-init-1:fini']],
      ['crm', true, ['crm-app:marche', 'crm-postgres:marche']],
      ['immich', true, ['immich_server:marche']],
    ])
    expect(e.projets[2].dossier).toBe('/docker/crm')
    expect(e.projets[3].conteneurs[0].liens).toEqual([{ port: 2283, url: 'http://serveur-test:2283' }])
  })

  it('les liens se règlent : autre hôte, lien forcé, lien retiré', async () => {
    const c = await demarrer({ hote: '100.64.0.3', liens: { crm: null, immich_server: 'https://photos.exemple.ts.net' } })
    const e = c.value<DockerEtat>('docker:etat')!
    if (!e.ok) throw new Error(e.erreur)
    const tous = e.projets.flatMap((p) => p.conteneurs)
    expect(tous.find((x) => x.nom === 'crm-app')!.liens).toEqual([])
    expect(tous.find((x) => x.nom === 'immich_server')!.liens).toEqual([{ port: 0, url: 'https://photos.exemple.ts.net' }])
  })

  it('les plantés deviennent un élément « À toi » par projet, avec Redémarrer (corail, confirmé)', async () => {
    await demarrer()
    const a = await attendre(() => (t.atoi().length ? t.atoi() : undefined))
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({
      id: 'docker:plante:banc-portail',
      bloc: 'docker',
      severity: 'fault',
      title: 'banc-portail : en panne',
      detail: 'Un programme de ton serveur. Arrêté tout seul le 30 novembre.',
      faire: expect.stringContaining('Touche Redémarrer'),
      href: '#/s/docker/banc-portail',
    })
    expect(a[0].actions).toEqual([
      {
        label: 'Redémarrer',
        topic: 'docker',
        action: 'relancer',
        data: { ids: [docker.conteneurs[3].Id.slice(0, 12), docker.conteneurs[4].Id.slice(0, 12)] },
        primary: true,
        confirm: 'Redémarrer banc-portail ?',
      },
    ])
  })

  it('un vieux banc arrêté depuis des semaines ne demande rien à l’utilisateur ; un programme essentiel, oui', async () => {
    Object.assign(docker.conteneurs[1], { State: 'exited', Status: 'Exited (1) 3 weeks ago', inspect: { State: { ExitCode: 1, FinishedAt: '2026-12-01T03:00:00Z' } } })
    await demarrer({}, run, Date.parse('2026-12-23T01:00:00Z'))
    await tick(60)
    expect(t.atoi().map((x) => [x.id, x.title])).toEqual([['docker:plante:crm', 'Battlefield : en panne']])
  })

  it('« ignorer » retire un projet des éléments « À toi »', async () => {
    await demarrer({ ignorer: ['banc-portail'] })
    await tick(60)
    expect(t.atoi()).toEqual([])
  })

  it('un bilan de santé qui échoue = élément « à surveiller », sans corail', async () => {
    docker.conteneurs[0].Status = 'Up 3 hours (unhealthy)'
    await demarrer()
    const a = await attendre(() => t.atoi().find((x) => x.id === 'docker:malade:crm-app'))
    expect(a).toMatchObject({ severity: 'caution', title: 'Battlefield : répond mal' })
    expect(a.actions?.[0]).toMatchObject({ action: 'conteneur', confirm: 'Redémarrer crm-app ?' })
    expect(a.actions?.[0].primary).toBeUndefined()
  })

  it('un conteneur qui plante pendant qu’Orbite regarde : notification, puis « À toi »', async () => {
    const c = await demarrer()
    expect(t.notices).toEqual([])
    Object.assign(docker.conteneurs[1], {
      State: 'exited',
      Status: 'Exited (1) 1 second ago',
      inspect: { State: { ExitCode: 1, FinishedAt: '2026-12-20T15:00:00Z' } },
    })
    await attendre(() => t.notices.length)
    expect(t.notices).toEqual([{ title: 'Docker', body: 'crm-postgres est planté (code 1).', href: '#/s/docker/crm', tag: 'docker:crm-postgres' }])
    await attendre(() => t.atoi().find((x) => x.id === 'docker:plante:crm'))
    // une seule notification, même si le conteneur reste planté
    await tick(80)
    expect(t.notices).toHaveLength(1)
    expect(c.value<DockerEtat>('docker:etat')).toMatchObject({ ok: true, comptes: { marche: 2, plante: 3 } })
  })

  it('Docker absent : un message clair, et « À toi » prévient qu’Orbite ne le voit plus', async () => {
    await docker.close()
    t = makeTestContext('docker', { blocConfig: { socket: docker.socket, intervalle: 20, repos: 20 }, run })
    await register(t.ctx)
    const c = t.client()
    c.sub('docker:etat')
    const e = await attendre(() => c.value<DockerEtat>('docker:etat'))
    expect(e).toEqual({ ok: false, erreur: `Docker ne répond pas : pas de socket ${docker.socket}.` })
    expect(t.atoi()).toMatchObject([{ id: 'docker:socket', severity: 'caution', title: 'Orbite ne voit plus Docker' }])
    docker = new FauxDocker()
    await docker.start()
  })

  it('CPU et mémoire en direct, seulement quand quelqu’un regarde docker:stats', async () => {
    docker.conteneurs[0].stats = {
      cpu_stats: { cpu_usage: { total_usage: 0 }, system_cpu_usage: 0, online_cpus: 12 },
      memory_stats: { usage: 300 * 1024 * 1024, stats: { inactive_file: 95 * 1024 * 1024 } },
    }
    const c = await demarrer()
    await tick(60)
    expect(docker.requetes.some((r) => r.includes('/stats'))).toBe(false)
    // Le compteur CPU avance de 0,4 % d'un cœur par échantillon.
    const avancer = () => {
      const s = docker.conteneurs[0].stats!
      s.cpu_stats = { cpu_usage: { total_usage: (s.cpu_stats!.cpu_usage!.total_usage ?? 0) + 4_000 }, system_cpu_usage: (s.cpu_stats!.system_cpu_usage ?? 0) + 12_000_000, online_cpus: 12 }
    }
    const iv = setInterval(avancer, 5)
    c.sub('docker:stats')
    const id = docker.conteneurs[0].Id.slice(0, 12)
    const s = await attendre(() => {
      const v = c.value<Record<string, { cpu: number; mem: number }>>('docker:stats')
      return v?.[id] && v[id].cpu > 0 && v
    }, 4000)
    clearInterval(iv)
    expect(s[id].mem).toBe(205 * 1024 * 1024)
    expect(s[id].cpu).toBeGreaterThan(0)
    expect(Object.keys(s)).toHaveLength(3)
  })
})

describe('bloc docker (serveur) : actions (faux Docker seulement)', () => {
  it('démarrer, arrêter, redémarrer un conteneur', async () => {
    const c = await demarrer()
    const id = docker.conteneurs[0].Id.slice(0, 12)
    await c.act('docker', 'conteneur', { id, verbe: 'redemarrer' })
    await c.act('docker', 'conteneur', { id, verbe: 'arreter' })
    expect(docker.actions).toEqual(['restart crm-app', 'stop crm-app'])
    const e = c.value<DockerEtat>('docker:etat')!
    if (!e.ok) throw new Error()
    // arrêté depuis Orbite : « arrêté », jamais « planté », et aucune notification
    expect(e.projets.find((p) => p.nom === 'crm')!.conteneurs[0].etat).toBe('arrete')
    await c.act('docker', 'conteneur', { id: 'crm-app', verbe: 'demarrer' })
    expect(docker.actions.at(-1)).toBe('start crm-app')
    expect(t.notices).toEqual([])
  })

  it('un conteneur arrêté par Orbite avec un code ≠ 0 reste « arrêté »', async () => {
    const c = await demarrer()
    const id = docker.conteneurs[0].Id.slice(0, 12)
    await c.act('docker', 'conteneur', { id, verbe: 'arreter' })
    Object.assign(docker.conteneurs[0], { Status: 'Exited (137) 1 second ago', inspect: { State: { ExitCode: 137, OOMKilled: true } } })
    await c.act('docker', 'rafraichir')
    const e = c.value<DockerEtat>('docker:etat')!
    if (!e.ok) throw new Error()
    expect(e.projets.find((p) => p.nom === 'crm')!.conteneurs[0]).toMatchObject({ etat: 'arrete', code: 137 })
    expect(t.notices).toEqual([])
  })

  it('refuse un conteneur inconnu ou un verbe inconnu, en français', async () => {
    const c = await demarrer()
    await expect(c.act('docker', 'conteneur', { id: 'nexistepas', verbe: 'arreter' })).rejects.toThrow('Ce conteneur n’existe plus.')
    await expect(c.act('docker', 'conteneur', { id: '../../etc', verbe: 'arreter' })).rejects.toThrow('Ce conteneur n’existe pas.')
    await expect(c.act('docker', 'conteneur', { id: 'crm-app', verbe: 'supprimer' })).rejects.toThrow('Action inconnue.')
    expect(docker.actions).toEqual([])
  })

  it('une erreur de Docker revient telle quelle sous le bouton', async () => {
    const c = await demarrer()
    docker.echec = 'port is already allocated'
    await expect(c.act('docker', 'conteneur', { id: 'crm-app', verbe: 'redemarrer' })).rejects.toThrow('Docker refuse : port is already allocated')
  })

  it('un projet Compose passe par docker compose -p, en tableau d’arguments', async () => {
    const c = await demarrer()
    await c.act('docker', 'projet', { projet: 'crm', verbe: 'redemarrer' })
    await c.act('docker', 'projet', { projet: 'crm', verbe: 'arreter' })
    expect(runs).toEqual([
      ['docker', 'compose', '-p', 'crm', 'restart'],
      ['docker', 'compose', '-p', 'crm', 'stop'],
    ])
    await expect(c.act('docker', 'projet', { projet: '-h', verbe: 'arreter' })).rejects.toThrow('Choisis un projet.')
    await expect(c.act('docker', 'projet', { projet: 'inconnu', verbe: 'arreter' })).rejects.toThrow('Le projet inconnu n’existe plus.')
    await expect(c.act('docker', 'projet', { projet: '', verbe: 'arreter' })).rejects.toThrow('Choisis un projet.')
  })

  it('docker compose qui échoue : sa dernière ligne d’erreur', async () => {
    const c = await demarrer({}, async () => ({ stdout: '', stderr: 'Container x Stopping\nError response from daemon: boom\n', code: 1 }))
    await expect(c.act('docker', 'projet', { projet: 'crm', verbe: 'arreter' })).rejects.toThrow(
      'docker compose a échoué : Error response from daemon: boom',
    )
  })

  it('un groupe sans Compose : conteneur par conteneur', async () => {
    const c = await demarrer()
    await c.act('docker', 'projet', { projet: 'banc-portail', verbe: 'demarrer' })
    expect(docker.actions).toEqual(['start banc-portail-app', 'start banc-portail-pg'])
    expect(runs).toEqual([])
  })

  it('« Redémarrer » d’un élément « À toi » relance les plantés, et l’élément disparaît', async () => {
    const c = await demarrer()
    const a = await attendre(() => t.atoi()[0])
    await c.act(a.actions![0].topic!, a.actions![0].action!, a.actions![0].data)
    expect(docker.actions).toEqual(['start banc-portail-app', 'start banc-portail-pg'])
    expect(t.atoi()).toEqual([])
  })
})

describe('bloc docker (serveur) : logs en direct', () => {
  it('envoie les dernières lignes puis la suite, et ferme le flux Docker quand la page part', async () => {
    await demarrer()
    const recus: LogMsg[] = []
    const ws = await t.app.injectWS(`/b/docker/logs/crm-app?tail=50`, {}, { onInit: (w) => w.on('message', (m: Buffer) => recus.push(JSON.parse(m.toString()))) })
    await attendre(() => docker.logs.length)
    expect(docker.logs[0].tail).toBe('50')
    docker.ecrire(1, '2026-12-20T15:00:00.123456789Z prêt sur :3000\n')
    docker.ecrire(2, '2026-12-20T15:00:01Z attention\n')
    await attendre(() => recus.filter((m) => m.t === 'l').length >= 2)
    expect(recus[0]).toEqual({ t: 'debut', nom: 'crm-app', etat: 'marche' })
    expect(recus.slice(1)).toEqual([
      { t: 'l', l: [[0, Date.parse('2026-12-20T15:00:00.123Z'), 'prêt sur :3000']] },
      { t: 'l', l: [[1, Date.parse('2026-12-20T15:00:01Z'), 'attention']] },
    ])
    ws.terminate()
    await attendre(() => docker.logs[0].ferme)
  })

  it('la fin du flux (conteneur arrêté) est annoncée', async () => {
    await demarrer()
    const recus: LogMsg[] = []
    const ws = await t.app.injectWS(`/b/docker/logs/crm-app`, {}, { onInit: (w) => w.on('message', (m: Buffer) => recus.push(JSON.parse(m.toString()))) })
    await attendre(() => docker.logs.length)
    expect(docker.logs[0].tail).toBe('300')
    docker.ecrire(1, 'sans saut de ligne')
    docker.logs[0].res.end()
    await attendre(() => recus.some((m) => m.t === 'fin'))
    expect(recus.slice(1)).toEqual([{ t: 'l', l: [[0, 0, 'sans saut de ligne']] }, { t: 'fin' }])
    ws.terminate()
  })

  it('un conteneur inconnu : un message, et la connexion se ferme', async () => {
    await demarrer()
    const recus: LogMsg[] = []
    const ws = await t.app.injectWS(`/b/docker/logs/inconnu`, {}, { onInit: (w) => w.on('message', (m: Buffer) => recus.push(JSON.parse(m.toString()))) })
    await attendre(() => recus.length)
    expect(recus).toEqual([{ t: 'err', msg: 'Ce conteneur n’existe plus.' }])
    expect(docker.logs).toEqual([])
  })
})
