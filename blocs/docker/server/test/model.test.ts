import { describe, expect, it } from 'vitest'
import { classer, cpuPct, grouper, liens, LignesDocker, memOctets, plantes } from '../model.ts'
import type { ApiConteneur } from '../model.ts'

const base = (o: Partial<ApiConteneur>): ApiConteneur => ({
  Id: 'a'.repeat(64),
  Names: ['/x'],
  Image: 'img:1',
  State: 'running',
  Status: 'Up 2 hours',
  Labels: {},
  Ports: [],
  HostConfig: { NetworkMode: 'bridge' },
  ...o,
})

describe('classer : en marche, planté ou fini', () => {
  it('en marche, avec la santé lue dans le statut', () => {
    expect(classer(base({}))).toMatchObject({ etat: 'marche', nom: 'x', id: 'aaaaaaaaaaaa' })
    expect(classer(base({ Status: 'Up 3 min (unhealthy)' })).sante).toBe('malade')
    expect(classer(base({ Status: 'Up 3 min (healthy)' })).sante).toBe('sain')
    expect(classer(base({ Status: 'Up 3 s (health: starting)' })).sante).toBe('demarre')
  })
  it('code 0 = fini normalement ; autre code = planté', () => {
    expect(classer(base({ State: 'exited', Status: 'Exited (0) 6 days ago' }))).toMatchObject({ etat: 'fini', code: 0 })
    expect(classer(base({ State: 'exited', Status: 'Exited (255) 2 weeks ago' }))).toMatchObject({ etat: 'plante', code: 255 })
  })
  it('inspect donne la date de fin et corrige le code', () => {
    const c = classer(base({ State: 'exited', Status: 'Exited (1) 2 weeks ago' }), {
      State: { ExitCode: 255, FinishedAt: '2026-12-01T02:51:16.305Z', OOMKilled: false },
    })
    expect(c).toMatchObject({ etat: 'plante', code: 255, depuis: Date.parse('2026-12-01T02:51:16.305Z') })
  })
  it('137/143 sans manque de mémoire = arrêté par quelqu’un ; 137 avec OOM = planté', () => {
    expect(classer(base({ State: 'exited', Status: 'Exited (143) 1 min ago' })).etat).toBe('arrete')
    expect(classer(base({ State: 'exited', Status: 'Exited (137) 1 min ago' }), { State: { ExitCode: 137, OOMKilled: false } }).etat).toBe('arrete')
    expect(classer(base({ State: 'exited', Status: 'Exited (137) 1 min ago' }), { State: { ExitCode: 137, OOMKilled: true } }).etat).toBe('plante')
  })
  it('arrêté par Orbite = arrêté, quel que soit le code', () => {
    expect(classer(base({ State: 'exited', Status: 'Exited (1) 1 min ago' }), undefined, true).etat).toBe('arrete')
  })
  it('redémarre en boucle, pause, créé, mort', () => {
    expect(classer(base({ State: 'restarting', Status: 'Restarting (1) 5 seconds ago' })).etat).toBe('boucle')
    expect(classer(base({ State: 'paused', Status: 'Up 1 h (Paused)' })).etat).toBe('pause')
    expect(classer(base({ State: 'created', Status: 'Created' })).etat).toBe('cree')
    expect(classer(base({ State: 'dead', Status: 'Dead' })).etat).toBe('plante')
  })
})

describe('liens vers les interfaces web', () => {
  const p = (IP: string, PublicPort: number, PrivatePort: number, Type = 'tcp') => ({ IP, PublicPort, PrivatePort, Type })
  it('ports publiés partout → http://monserveur:<port>, sans doublon IPv4/IPv6', () => {
    expect(liens([p('0.0.0.0', 2283, 2283), p('::', 2283, 2283)], 'monserveur')).toEqual([
      { port: 2283, url: 'http://monserveur:2283' },
    ])
  })
  it('jamais 127.0.0.1 ni un réseau Docker interne ; l’IP Tailscale passe par le nom', () => {
    expect(liens([p('127.0.0.1', 3025, 3000), p('10.200.0.1', 3010, 3000)], 'monserveur')).toEqual([])
    expect(liens([p('100.64.0.3', 8282, 80)], 'monserveur')).toEqual([{ port: 8282, url: 'http://monserveur:8282' }])
  })
  it('une IP du réseau local reste telle quelle', () => {
    expect(liens([p('192.168.1.50', 8088, 8080)], 'monserveur')).toEqual([{ port: 8088, url: 'http://192.168.1.50:8088' }])
  })
  it('https pour 443 / 8443 / 9443 ; pas de base de données ni d’UDP', () => {
    expect(
      liens([p('0.0.0.0', 9443, 9443), p('0.0.0.0', 8443, 443), p('0.0.0.0', 5442, 5432), p('0.0.0.0', 18768, 18768, 'udp')], 'h'),
    ).toEqual([
      { port: 8443, url: 'https://h:8443' },
      { port: 9443, url: 'https://h:9443' },
    ])
  })
})

describe('grouper par projet Compose', () => {
  const crm = (n: string, o: Partial<ApiConteneur> = {}) =>
    base({
      Id: n.padEnd(64, '0'),
      Names: ['/' + n],
      Labels: { 'com.docker.compose.project': 'crm', 'com.docker.compose.service': n, 'com.docker.compose.project.working_dir': '/docker/crm' },
      ...o,
    })
  it('un projet par label, un groupe par réseau partagé, le reste « sans projet »', () => {
    const ps = grouper(
      [
        crm('crm-app'),
        crm('crm-postgres'),
        base({ Id: 'b1'.padEnd(64, '0'), Names: ['/banc-portail-app'], State: 'exited', Status: 'Exited (255) 2 weeks ago', HostConfig: { NetworkMode: 'banc-portail' } }),
        base({ Id: 'b2'.padEnd(64, '0'), Names: ['/banc-portail-pg'], State: 'exited', Status: 'Exited (255) 2 weeks ago', HostConfig: { NetworkMode: 'banc-portail' } }),
        base({ Id: 'c1'.padEnd(64, '0'), Names: ['/ssd-backup'] }),
        base({ Id: 'c2'.padEnd(64, '0'), Names: ['/crm-rendu3d'], HostConfig: { NetworkMode: 'crm_crm' } }),
      ].map((c) => classer(c)),
    )
    expect(ps.map((p) => [p.nom, p.compose, p.conteneurs.map((c) => c.nom)])).toEqual([
      ['banc-portail', false, ['banc-portail-app', 'banc-portail-pg']],
      ['crm', true, ['crm-app', 'crm-postgres']],
      ['', false, ['crm-rendu3d', 'ssd-backup']],
    ])
    expect(ps[1].dossier).toBe('/docker/crm')
  })
})

describe('plantés regroupés (pour « À toi »)', () => {
  it('un élément par projet, avec les conteneurs plantés', () => {
    const ps = grouper(
      [
        base({ Id: 'b1'.padEnd(64, '0'), Names: ['/banc-portail-app'], State: 'exited', Status: 'Exited (255) 2 weeks ago', HostConfig: { NetworkMode: 'banc-portail' } }),
        base({ Id: 'b2'.padEnd(64, '0'), Names: ['/banc-portail-pg'], State: 'exited', Status: 'Exited (255) 2 weeks ago', HostConfig: { NetworkMode: 'banc-portail' } }),
        base({ Id: 'c1'.padEnd(64, '0'), Names: ['/seul'], State: 'exited', Status: 'Exited (1) 1 min ago' }),
        base({ Id: 'c2'.padEnd(64, '0'), Names: ['/ok'] }),
      ].map((c) => classer(c)),
    )
    expect(plantes(ps).map((g) => [g.cle, g.titre, g.conteneurs.map((c) => c.nom)])).toEqual([
      ['banc-portail', 'banc-portail', ['banc-portail-app', 'banc-portail-pg']],
      ['seul', 'seul', ['seul']],
    ])
  })
})

describe('mesures', () => {
  it('CPU en % d’un cœur entre deux échantillons, comme docker stats', () => {
    const a = { cpu_stats: { cpu_usage: { total_usage: 1_000 }, system_cpu_usage: 100_000, online_cpus: 12 } }
    const b = { cpu_stats: { cpu_usage: { total_usage: 1_500 }, system_cpu_usage: 200_000, online_cpus: 12 } }
    expect(cpuPct(a, b)).toBeCloseTo(6)
    expect(cpuPct(undefined, b)).toBe(0)
  })
  it('mémoire sans le cache inactif (cgroup v2 et v1)', () => {
    expect(memOctets({ memory_stats: { usage: 1000, stats: { inactive_file: 300 } } })).toBe(700)
    expect(memOctets({ memory_stats: { usage: 1000, stats: { total_inactive_file: 100 } } })).toBe(900)
    expect(memOctets({ memory_stats: {} })).toBe(0)
  })
})

describe('LignesDocker : flux multiplexé de Docker → lignes', () => {
  const frame = (s: 1 | 2, txt: string) => {
    const body = Buffer.from(txt)
    const h = Buffer.alloc(8)
    h[0] = s
    h.writeUInt32BE(body.length, 4)
    return Buffer.concat([h, body])
  }
  it('sépare stdout/stderr, recolle les trames coupées et lit l’horodatage', () => {
    const out: Array<[number, number, string]> = []
    const d = new LignesDocker(false, (l) => out.push(...l))
    const all = Buffer.concat([frame(1, '2026-12-20T10:00:00.000000000Z bonjour\n2026-12-20T10:00:01Z sui'), frame(1, 'te\n'), frame(2, '2026-12-20T10:00:02Z oups\n')])
    d.push(all.subarray(0, 5))
    d.push(all.subarray(5, 30))
    d.push(all.subarray(30))
    expect(out).toEqual([
      [0, Date.parse('2026-12-20T10:00:00Z'), 'bonjour'],
      [0, Date.parse('2026-12-20T10:00:01Z'), 'suite'],
      [1, Date.parse('2026-12-20T10:00:02Z'), 'oups'],
    ])
  })
  it('flux brut (TTY) : tout en stdout, \\r\\n accepté, fin sans saut de ligne vidée', () => {
    const out: Array<[number, number, string]> = []
    const d = new LignesDocker(true, (l) => out.push(...l))
    d.push(Buffer.from('2026-12-20T10:00:00Z \x1b[32ma\x1b[39m\r\nsans date\n2026-12-20T10:00:01Z b'))
    d.end()
    expect(out).toEqual([
      [0, Date.parse('2026-12-20T10:00:00Z'), 'a'],
      [0, 0, 'sans date'],
      [0, Date.parse('2026-12-20T10:00:01Z'), 'b'],
    ])
  })
})
