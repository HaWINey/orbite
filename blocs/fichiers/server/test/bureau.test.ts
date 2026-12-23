import { createHash } from 'node:crypto'
import http from 'node:http'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRun } from '../../../../server/src/run.ts'
import { makeTestContext, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'
import { deTrop, MAX } from '../versions.ts'
import type { Ouvert, Version } from '../types.ts'

const ZIP = (x: string) => Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from(x)])
let t: TestContext
let base: string
let faux: http.Server
let vus: http.IncomingMessage[]
let R: { port: number; relais: number; hote: string; wopi: number; collabora: string }
const p = (...x: string[]) => join(base, 'nas/data', ...x)
const act = <T = unknown>(a: string, d: unknown) => t.client().act('fichiers', a, d) as Promise<T>
const ouvrir = (chemin: string, version?: string) => act<Ouvert>('ouvrir', { chemin, version, origine: 'https://orbite.test:4443' })
const adresse = (o: Ouvert, suite = '') => `${new URL(o.action).searchParams.get('WOPISrc')}${suite}?access_token=${o.jeton}`
const mettre = (o: Ouvert, corps: Buffer | string, h: Record<string, string> = {}) => fetch(adresse(o, '/contents'), { method: 'POST', body: corps as string, headers: h })
const info = async (o: Ouvert) => (await fetch(adresse(o))).json()
const versions = async (c: string) => ((await t.app.inject(`/api/b/fichiers/versions?chemin=${encodeURIComponent(c)}`)).json() as { versions: Version[] }).versions
const libre = () => new Promise<number>((ok) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'orbite-bureau-'))
  await mkdir(p('A'), { recursive: true })
  await mkdir(p('backups'))
  await mkdir(join(base, 'nas/vue'))
  await writeFile(p('A/a.xlsx'), ZIP('un'))
  await writeFile(p('A/b.xlsx'), ZIP('autre'))
  await writeFile(p('A/x.zzz'), 'x')
  await writeFile(p('backups/s.xlsx'), ZIP('s'))
  await writeFile(join(base, 'nas/vue/v.xlsx'), ZIP('v'))
  await utimes(p('A/a.xlsx'), 1000, 1000)
  vus = []
  faux = http.createServer((q, s) => {
    vus.push(q)
    if (q.url === '/hosting/discovery') return s.end('<action default="true" ext="xlsx" name="edit" urlsrc="https://x/browser/abc/cool.html?"/><action ext="key" name="view" urlsrc="https://x/browser/abc/cool.html?"/>')
    s.writeHead(200, { 'Content-Security-Policy': "default-src 'self'; frame-ancestors 10.0.0.1; img-src *", 'X-Frame-Options': 'DENY' }).end('ok')
  })
  faux.on('upgrade', (q, s) => {
    vus.push(q)
    s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update('x').digest('base64')}\r\n\r\n`)
    s.on('data', (d: Buffer) => s.write(`écho ${d}`)).on('error', () => {})
  })
  await new Promise<void>((ok) => faux.listen(0, '127.0.0.1', ok))
  R = { port: 4444, relais: await libre(), hote: '127.0.0.1', wopi: await libre(), collabora: `http://127.0.0.1:${(faux.address() as { port: number }).port}` }
  t = makeTestContext('fichiers', { run: makeRun(), fetch, config: { dev: false, allowedUsers: ['alex@test'] }, blocConfig: { indexHeures: 0, bureau: R, racines: [{ id: 'nas', label: 'NAS', path: join(base, 'nas'), ecriture: ['data'] }] } })
  await register(t.ctx)
})
afterEach(async () => {
  await t.close()
  faux.closeAllConnections()
  faux.close()
  await rm(base, { recursive: true, force: true })
})

describe('ouvrir et enregistrer', () => {
  it('donne l’adresse de l’éditeur sur l’autre port, lit, enregistre et garde l’ancienne version', async () => {
    const o = await ouvrir('nas/data/A/a.xlsx')
    expect(o.ecriture).toBe(true)
    expect(o.action).toMatch(/^https:\/\/orbite\.test:4444\/browser\/abc\/cool\.html\?WOPISrc=http/)
    const i = await info(o)
    expect(i).toMatchObject({ BaseFileName: 'a.xlsx', Size: 6, UserCanWrite: true, PostMessageOrigin: 'https://orbite.test:4443' })
    expect(Buffer.from(await (await fetch(adresse(o, '/contents'))).arrayBuffer())).toEqual(ZIP('un'))
    await chmod(p('A/a.xlsx'), 0o664)
    const r = await mettre(o, ZIP('deux!'), { 'X-COOL-WOPI-Timestamp': i.LastModifiedTime })
    expect(r.status).toBe(200)
    expect((await r.json()).LastModifiedTime).toBe((await info(o)).LastModifiedTime)
    expect(await readFile(p('A/a.xlsx'))).toEqual(ZIP('deux!'))
    expect((await stat(p('A/a.xlsx'))).mode & 0o777).toBe(0o664)
    expect(await versions('nas/data/A/a.xlsx')).toEqual([{ v: '1000000', at: 1_000_000, taille: 6 }])
    expect((await readdir(p('A'))).sort()).toEqual(['a.xlsx', 'b.xlsx', 'x.zzz'])
  })
  it('un fichier changé ailleurs n’est pas écrasé ; « écraser » garde quand même l’autre contenu', async () => {
    const o = await ouvrir('nas/data/A/a.xlsx')
    const { LastModifiedTime } = await info(o)
    await writeFile(p('A/a.xlsx'), ZIP('du Mac'))
    const r = await mettre(o, ZIP('moi'), { 'X-COOL-WOPI-Timestamp': LastModifiedTime })
    expect([r.status, await r.json()]).toEqual([409, { COOLStatusCode: 1010 }])
    expect(await readFile(p('A/a.xlsx'))).toEqual(ZIP('du Mac'))
    expect((await mettre(o, ZIP('moi'))).status).toBe(200)
    const [v] = await versions('nas/data/A/a.xlsx')
    const o2 = await ouvrir('nas/data/A/a.xlsx', v.v)
    expect(o2.ecriture).toBe(false)
    expect(Buffer.from(await (await fetch(adresse(o2, '/contents'))).arrayBuffer())).toEqual(ZIP('du Mac'))
    expect((await mettre(o2, ZIP('non'))).status).toBe(403)
  })
  it('refuse un document vide ou illisible, un jeton faux, un autre fichier', async () => {
    const o = await ouvrir('nas/data/A/a.xlsx')
    const b = await ouvrir('nas/data/A/b.xlsx')
    expect((await mettre(o, '')).status).toBe(400)
    expect((await mettre(o, '<html>erreur')).status).toBe(400)
    expect((await fetch(adresse({ ...o, jeton: o.jeton.slice(0, -2) + 'AA' }))).status).toBe(401)
    expect((await fetch(adresse({ ...o, jeton: b.jeton }))).status).toBe(401)
    expect(await readFile(p('A/a.xlsx'))).toEqual(ZIP('un'))
    expect(await versions('nas/data/A/a.xlsx')).toEqual([])
    expect((await readdir(p('A'))).filter((n) => n.startsWith('.'))).toEqual([])
  })
  it('lecture seule : hors des zones, sauvegardes, fichier protégé contre l’écriture', async () => {
    await chmod(p('A/b.xlsx'), 0o444)
    for (const c of ['nas/vue/v.xlsx', 'nas/data/backups/s.xlsx', 'nas/data/A/b.xlsx']) {
      const o = await ouvrir(c)
      expect(o.ecriture, c).toBe(false)
      expect((await info(o)).UserCanWrite, c).toBe(false)
      expect((await mettre(o, ZIP('non'))).status, c).toBe(403)
    }
    await expect(ouvrir('nas/data/A/x.zzz')).rejects.toThrow('Ce format')
    await expect(ouvrir('nas/data/A/../../x')).rejects.toThrow('invalide')
    await expect(ouvrir('nas/data/A/a.xlsx', '../../a.xlsx')).rejects.toThrow('invalide')
  })
  it('Collabora éteint : le dit', async () => {
    faux.closeAllConnections()
    await new Promise((ok) => faux.close(ok))
    await expect(ouvrir('nas/data/A/a.xlsx')).rejects.toThrow('ne répond pas')
  })
})

describe('versions', () => {
  it('revenir garde aussi celle de maintenant', async () => {
    const avant = await ouvrir('nas/data/A/a.xlsx')
    const { LastModifiedTime } = await (await mettre(avant, ZIP('deux'))).json()
    await act('revenir', { chemin: 'nas/data/A/a.xlsx', version: '1000000' })
    expect(await readFile(p('A/a.xlsx'))).toEqual(ZIP('un'))
    const l = await versions('nas/data/A/a.xlsx')
    expect(l.map((v) => v.taille)).toEqual([8, 6])
    // Un nouveau numéro : Collabora relit le fichier. L'autre appareil, resté sur l'ancien, n'écrase rien.
    const ici = await ouvrir('nas/data/A/a.xlsx')
    expect(ici.action).not.toBe(avant.action)
    expect((await mettre(ici, ZIP('trois'))).status).toBe(200)
    expect((await mettre(avant, ZIP('non'), { 'X-COOL-WOPI-Timestamp': LastModifiedTime })).status).toBe(409)
  })
  it('suivent un renommage, un échange, et un dossier déplacé', async () => {
    await utimes(p('A/b.xlsx'), 2000, 2000)
    await mettre(await ouvrir('nas/data/A/a.xlsx'), ZIP('a2'))
    await mettre(await ouvrir('nas/data/A/b.xlsx'), ZIP('b2'))
    await act('renommer', { dossier: 'nas/data/A', paires: [{ nom: 'a.xlsx', nouveau: 'b.xlsx' }, { nom: 'b.xlsx', nouveau: 'a.xlsx' }] })
    expect((await versions('nas/data/A/b.xlsx')).map((v) => v.v)).toEqual(['1000000'])
    expect((await versions('nas/data/A/a.xlsx')).map((v) => v.v)).toEqual(['2000000'])
    await mkdir(p('C'))
    await act('deplacer', { chemins: ['nas/data/A'], dossier: 'nas/data/C' })
    expect((await versions('nas/data/C/A/a.xlsx')).map((v) => v.v)).toEqual(['2000000'])
    expect(existsSync(p('.orbite-versions/A'))).toBe(false)
  })
  it('au plus 30, la première et la dernière restent', async () => {
    const o = await ouvrir('nas/data/A/a.xlsx')
    for (let i = 1; i <= MAX + 5; i++) {
      await mettre(o, ZIP(`v${i}`))
      await utimes(p('A/a.xlsx'), 1000 + i * 60, 1000 + i * 60)
    }
    await mettre(o, ZIP('fin'))
    const l = await versions('nas/data/A/a.xlsx')
    expect(l).toHaveLength(MAX)
    expect([l[0].v, l.at(-1)!.v]).toEqual([String((1000 + (MAX + 5) * 60) * 1000), '1000000'])
    expect(deTrop([0, 100, 101, 102, 500])).toBe(2)
  })
})

describe('le relais', () => {
  const H = { host: 'orbite.test:4444', 'tailscale-user-login': 'alex@test' }
  const demander = (path: string, h: Record<string, string>, method = 'GET') =>
    new Promise<http.IncomingMessage>((ok, non) => http.request({ host: '127.0.0.1', port: R.relais, path, method, headers: h }, (r) => (r.resume(), ok(r))).on('error', non).end())
  it('laisse passer l’éditeur, pas l’administration ni les autres comptes', async () => {
    const r = await demander('/browser/abc/bundle.js', H)
    expect(r.statusCode).toBe(200)
    expect(r.headers['content-security-policy']).toContain('frame-ancestors https://orbite.test:*;')
    expect(r.headers['x-frame-options']).toBeUndefined()
    expect(vus.at(-1)!.headers['tailscale-user-login']).toBeUndefined()
    const n = vus.length
    for (const c of ['/browser/abc/admin/admin.html', '/browser/dist/admin/adminHistory.html', '/cool/adminws', '/cool/convert-to/pdf', '/cool/getMetrics', '/browser/../cool/adminws', '/browser/%2e%2e/cool/adminws', '/', '/hosting/discovery', '/wasm/x']) expect((await demander(c, H)).statusCode, c).toBe(403)
    expect((await demander('/browser/abc/bundle.js', { host: H.host })).statusCode).toBe(403)
    expect((await demander('/browser/abc/bundle.js', { ...H, 'tailscale-user-login': 'autre@test' })).statusCode).toBe(403)
    expect(vus).toHaveLength(n)
  })
  it('le formulaire vient d’Orbite, jamais d’un autre site', async () => {
    const c = '/browser/abc/cool.html?WOPISrc=x'
    expect((await demander(c, { ...H, origin: 'https://orbite.test:4443' }, 'POST')).statusCode).toBe(200)
    expect((await demander(c, { ...H, origin: 'https://mechant.test' }, 'POST')).statusCode).toBe(403)
  })
  it('WebSocket : relayé dans les deux sens, refusé depuis une autre origine', async () => {
    const jeton = 'j'.repeat(60)
    const dits: boolean[] = []
    const ws = (origin: string) =>
      new Promise<string>((ok) => {
        const s = connect(R.relais, '127.0.0.1')
        let l = ''
        s.on('data', (d) => {
          l += d
          if (l.includes('101') && !l.includes('écho')) s.write('allo')
          if (l.includes('écho')) void act('branche', { jeton }).then((x: any) => (dits.push(x.branche), s.destroy()))
        }).on('close', () => ok(l)).on('error', () => ok(l))
        s.write(`GET /cool/http%3A%2F%2Fx%2Fwopi%2Ffiles%2F1/ws?access_token=${jeton} HTTP/1.1\r\nHost: orbite.test:4444\r\nTailscale-User-Login: alex@test\r\nOrigin: ${origin}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)
      })
    expect(await ws('https://orbite.test:4444')).toContain('écho allo')
    expect(await ws('https://orbite.test:4443')).toContain('403')
    expect(dits).toEqual([true])
    await vi.waitFor(async () => expect(await act('branche', { jeton })).toEqual({ branche: false }))
    expect(await act('branche', {})).toEqual({ branche: false })
  })
})
