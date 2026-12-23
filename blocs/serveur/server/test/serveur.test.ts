import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Run } from '../../../../server/src/types.ts'
import { register, type Etat } from '../index.ts'
import { sysstatFichiers } from '../mesures.ts'

/** Un faux /proc et un faux /var/log/sysstat : jamais les vrais fichiers de la machine qui teste. */
let proc: string
let sysstat: string
const ecrire = (f: string, s: string) => writeFileSync(join(proc, f), s)
const netdev = (rx: number, tx: number) =>
  `Inter-|   Receive |  Transmit\n face |bytes packets|bytes\n    lo: 5 1 0 0 0 0 0 0 5 1 0 0 0 0 0 0\n  eno1: ${rx} 1 0 0 0 0 0 0 ${tx} 1 0 0 0 0 0 0\n`

function fauxProc(load = '2.50 3.00 3.50 1/100 1') {
  ecrire('loadavg', load)
  ecrire('uptime', '3600.00 100.00\n')
  ecrire('meminfo', 'MemTotal: 1048576 kB\nMemFree: 1 kB\nMemAvailable: 786432 kB\n')
  ecrire('cpuinfo', 'processor\t: 0\n\nprocessor\t: 1\n\nprocessor\t: 2\n\nprocessor\t: 3\n')
  ecrire('net/dev', netdev(1000, 2000))
}

const DF = `Filesystem 1-blocks Used Available Capacity Mounted on
/dev/sda1 1000000 400000 600000 40% /
/dev/sdb 2000000 1500000 500000 75% /mnt/disk1
`

/** Faux binaires : df et sadf. Tout autre programme est refusé. */
function fauxRun(sadf: (fichier: string) => string, appels: Array<[string, string[]]> = []): Run {
  return async (cmd, args) => {
    appels.push([cmd, args])
    if (cmd === 'df') return { stdout: DF, stderr: '', code: 0 }
    if (cmd === 'sadf') return { stdout: sadf(args[2]), stderr: '', code: 0 }
    throw new Error(`programme inattendu : ${cmd}`)
  }
}

const sadfLignes = (pts: Array<[number, number]>) =>
  '# hostname;interval;timestamp;runq-sz;plist-sz;ldavg-1;ldavg-5;ldavg-15;blocked\n' +
  pts.map(([t, l]) => `serveur-test;600;${Math.floor(t / 1000)};1;100;${l};1;1;0`).join('\n')

let t: TestContext
beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), 'orbite-test-serveur-'))
  proc = join(base, 'proc')
  sysstat = join(base, 'sysstat')
  mkdirSync(join(proc, 'net'), { recursive: true })
  mkdirSync(sysstat)
  fauxProc()
})
afterEach(() => t?.close())

function contexte(opts: { run?: Run; blocConfig?: Record<string, unknown> } = {}) {
  t = makeTestContext('serveur', {
    blocConfig: { procDir: proc, sysstatDir: sysstat, intervalle: 20, ...opts.blocConfig },
    run: opts.run ?? fauxRun(() => ''),
  })
  return t
}

describe('bloc serveur (serveur)', () => {
  it('publie l’état : charge 1/5/15, en ligne depuis, mémoire, disques, réseau', async () => {
    const avant = Date.now()
    await register(contexte().ctx)
    const c = t.client()
    c.sub('serveur:etat')
    await tick(5)
    const e = c.value<Etat>('serveur:etat')!
    expect(e.charge).toEqual([2.5, 3, 3.5])
    expect(e.coeurs).toBe(4)
    expect(e.seuil).toBe(3)
    expect(Math.abs(e.bootAt - (avant - 3_600_000))).toBeLessThan(20_000)
    expect(e.memoire).toEqual({ total: 1048576 * 1024, utilise: (1048576 - 786432) * 1024 })
    expect(e.disques.map((d) => [d.point, d.utilise, d.taille])).toEqual([
      ['/', 400000, 1000000],
      ['/mnt/disk1', 1500000, 2000000],
    ])
    expect(e.reseau).toEqual([{ nom: 'eno1', rx: 0, tx: 0 }])
    expect(e.eleveDepuis).toBeNull()
  })

  it('le débit réseau se calcule entre deux secondes', async () => {
    await register(contexte().ctx)
    const c = t.client()
    c.sub('serveur:etat')
    await tick(5)
    ecrire('net/dev', netdev(1_001_000, 2000))
    await tick(60)
    // le débit monte à la seconde du transfert, puis redescend à 0 quand le compteur ne bouge plus
    const debits = c.socket.msgs('serveur:etat').map((m) => (m.data as Etat).reseau[0])
    expect(debits.some((r) => r.nom === 'eno1' && r.rx > 0 && r.tx === 0)).toBe(true)
    expect(debits.at(-1)).toEqual({ nom: 'eno1', rx: 0, tx: 0 })
  })

  it('ne republie pas quand rien ne change', async () => {
    await register(contexte().ctx)
    const c = t.client()
    c.sub('serveur:etat')
    await tick(150)
    expect(c.socket.msgs('serveur:etat').length).toBe(1)
    ecrire('loadavg', '1.00 1.00 1.00 1/100 1')
    await tick(60)
    expect(c.socket.msgs('serveur:etat').length).toBe(2)
  })

  it('lit 24 h de charge dans sysstat (hier et aujourd’hui), en créneaux de 10 min', async () => {
    const now = Date.now()
    const [hier, auj] = sysstatFichiers(sysstat, new Date(now))
    writeFileSync(hier, '')
    writeFileSync(auj, '')
    const appels: Array<[string, string[]]> = []
    const run = fauxRun(
      (f) =>
        f === hier
          ? sadfLignes([[now - 30 * 3_600_000, 50], [now - 20 * 3_600_000, 1]]) // la première a plus de 24 h : ignorée
          : sadfLignes([[now - 3_600_000, 2], [now - 600_000, 3]]),
      appels,
    )
    await register(contexte({ run }).ctx)
    const c = t.client()
    c.sub('serveur:histoire')
    await tick(5)
    const h = c.value('serveur:histoire')
    expect(h.pas).toBe(600_000)
    expect(h.l.length).toBe(144)
    expect(Math.max(...h.l)).toBe(3)
    expect(Math.min(...h.l)).toBe(1)
    expect(Math.abs(h.debut - (now - 86_400_000))).toBeLessThan(1000)
    // jamais de chaîne de shell : des tableaux d'arguments, en anglais pour des nombres lisibles
    expect(appels.filter(([cmd]) => cmd === 'sadf').map(([, a]) => a)).toEqual([
      ['-U', '-d', hier, '--', '-q'],
      ['-U', '-d', auj, '--', '-q'],
    ])
    expect(c.value<Etat>('serveur:etat')).toBeUndefined()
    c.sub('serveur:etat')
    await tick(5)
    expect(c.value<Etat>('serveur:etat')!.habituel).toBe(2)
  })

  it('sans sysstat, l’historique est vide (pas d’erreur)', async () => {
    await register(contexte().ctx)
    const c = t.client()
    c.sub('serveur:histoire')
    await tick(5)
    expect(c.value('serveur:histoire').l).toEqual([])
  })

  it('marque le début d’un épisode élevé, en reprenant l’historique', async () => {
    const now = Date.now()
    const [, auj] = sysstatFichiers(sysstat, new Date(now))
    writeFileSync(auj, '')
    const debut = Math.floor((now - 25 * 60_000) / 1000) * 1000
    const run = fauxRun(() => sadfLignes([[now - 3_600_000, 1], [debut, 3.5], [now - 5 * 60_000, 3.6]]))
    ecrire('loadavg', '3.80 3.00 2.00 1/100 1')
    await register(contexte({ run }).ctx)
    const c = t.client()
    c.sub('serveur:etat')
    await tick(5)
    expect(c.value<Etat>('serveur:etat')!.eleveDepuis).toBe(debut)
    // sous le nombre de cœurs (4) : pas d'élément « À toi »
    expect(t.atoi()).toEqual([])
  })

  it('« À toi » (caution) quand la charge dépasse les cœurs depuis plus de 15 min, retiré quand ça se calme', async () => {
    const now = Date.now()
    const [, auj] = sysstatFichiers(sysstat, new Date(now))
    writeFileSync(auj, '')
    const run = fauxRun(() => sadfLignes([[now - 40 * 60_000, 2], [now - 20 * 60_000, 6], [now - 10 * 60_000, 7]]))
    ecrire('loadavg', '6.50 6.00 5.00 1/100 1')
    await register(contexte({ run, blocConfig: { grace: 0 } }).ctx)
    await tick(5)
    const [item] = t.atoi()
    expect(item).toMatchObject({ id: 'serveur:charge', bloc: 'serveur', severity: 'caution', href: '#/s/serveur/charge' })
    expect(item.title).toMatch(/^Le serveur est surchargé depuis \d{1,2} h \d{2}$/)
    expect(item.detail).toMatch(/plus d'ouvrage qu'il peut en faire depuis 20 min/)
    expect(item.actions).toBeUndefined()
    expect(t.notices).toEqual([])
    ecrire('loadavg', '1.00 2.00 3.00 1/100 1')
    await tick(60)
    expect(t.atoi()).toEqual([])
  })

  it('un nouvel épisode après un calme ne reprend pas le début de l’historique', async () => {
    const now = Date.now()
    const [, auj] = sysstatFichiers(sysstat, new Date(now))
    writeFileSync(auj, '')
    const run = fauxRun(() => sadfLignes([[now - 40 * 60_000, 2], [now - 20 * 60_000, 6], [now - 10 * 60_000, 7]]))
    ecrire('loadavg', '6.50 6.00 5.00 1/100 1')
    await register(contexte({ run, blocConfig: { grace: 0 } }).ctx)
    const c = t.client()
    c.sub('serveur:etat')
    await tick(5)
    expect(t.atoi().length).toBe(1)
    ecrire('loadavg', '1.00 2.00 3.00 1/100 1')
    await tick(60)
    expect(t.atoi()).toEqual([])
    expect(c.value<Etat>('serveur:etat')!.eleveDepuis).toBeNull()
    const relance = Date.now()
    ecrire('loadavg', '6.80 6.00 5.00 1/100 1')
    await tick(60)
    // l'historique (au-dessus des cœurs depuis 20 min) ne date pas ce nouvel épisode
    expect(t.atoi()).toEqual([])
    expect(c.value<Etat>('serveur:etat')!.eleveDepuis).toBeGreaterThanOrEqual(relance)
  })

  it('pas de « À toi » avant 15 min de surcharge', async () => {
    ecrire('loadavg', '9.00 9.00 9.00 1/100 1')
    await register(contexte().ctx)
    await tick(60)
    expect(t.atoi()).toEqual([])
  })

  it('un /proc illisible ne fait pas planter le bloc', async () => {
    ecrire('loadavg', 'n’importe quoi')
    await register(contexte().ctx)
    const c = t.client()
    c.sub('serveur:histoire')
    await tick(30)
    expect(c.value('serveur:histoire')).toBeDefined()
    ecrire('loadavg', '1.00 1.00 1.00 1/100 1')
    c.sub('serveur:etat')
    await tick(60)
    expect(c.value<Etat>('serveur:etat')!.charge).toEqual([1, 1, 1])
  })

  it('répond en HTTP sous /api/b/serveur/etat', async () => {
    await register(contexte().ctx)
    const r = await t.app.inject({ url: '/api/b/serveur/etat' })
    expect(r.statusCode).toBe(200)
    expect(r.json().etat.charge).toEqual([2.5, 3, 3.5])
  })
})
