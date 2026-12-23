import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeRun } from '../../../../server/src/run.ts'
import { makeTestContext, type TestContext } from '../../../../server/src/testing.ts'
import { cache } from '../acces.ts'
import { register } from '../index.ts'
import { apercuRaw } from '../raw.ts'
import type { Liste } from '../types.ts'

let t: TestContext
let base: string
const url = (route: string, q: Record<string, string>) => `/api/b/fichiers/${route}?${new URLSearchParams(q)}`
const get = (route: string, q: Record<string, string>, headers = {}) => t.app.inject({ url: url(route, q), headers })
const ID = 'ab'.repeat(10)
const envoyer = (dossier: string, nom: string, payload = 'nouveau', debut = 0, total = payload.length) =>
  t.app.inject({ method: 'POST', url: url('envoyer', { dossier, nom, id: ID, debut: String(debut), total: String(total) }), payload, headers: { 'content-type': 'application/octet-stream' } })

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'orbite-fichiers-'))
  await mkdir(join(base, 'nas/data/PDF'), { recursive: true })
  await mkdir(join(base, 'nas/backups'))
  await mkdir(join(base, 'dehors'))
  await mkdir(join(base, 'nas/data/PDF/sauvegardes-x/a'), { recursive: true })
  await writeFile(join(base, 'dehors/secret.txt'), 'secret')
  await writeFile(join(base, 'nas/data/a.txt'), '0123456789')
  await writeFile(join(base, 'nas/data/PDF/plan é.pdf'), '%PDF-1.4')
  await writeFile(join(base, 'nas/data/.env'), 'CLE=1')
  await writeFile(join(base, 'nas/data/crm-env.bak-2026'), 'CLE=1')
  await writeFile(join(base, 'nas/data/page.html'), '<script>alert(1)</script>')
  await symlink(join(base, 'dehors'), join(base, 'nas/data/lien'))
  await symlink(join(base, 'nas/data/.env'), join(base, 'nas/data/innocent.txt'))
  await symlink(join(base, 'nas/backups'), join(base, 'nas/data/vers-backups'))
  t = makeTestContext('fichiers', { run: makeRun(), blocConfig: { racines: [{ id: 'nas', label: 'NAS', path: join(base, 'nas'), ecriture: ['data'] }] } })
  await register(t.ctx)
})
afterEach(async () => {
  await t.close()
  await rm(base, { recursive: true, force: true })
})

describe('barrières', () => {
  it('cache les secrets et leurs copies, pas les fichiers ordinaires', () => {
    for (const n of ['.env', '.ssh', 'crm-env.bak-20261106', 'prod.env', 'id_ed25519', 'cle.pem', 'x.key.old', 'config.php', 'settings.json', 'key-6b2d7da7-25d9-43b2-9cbf-559950a264a6.xml', 'db-password', 'credentials.json', 'crm-assistant-mcp.json', 'vaultwarden', '._photo.jpg']) expect(cache(n), n).toBe(true)
    for (const n of ['environnement.pdf', 'photo.ARW', 'tokens.css', 'Soumission 2026.xlsx', 'keynote.pdf', 'inventaire.txt']) expect(cache(n), n).toBe(false)
  })
  it.each(['nas/../dehors/secret.txt', 'nas/data/../../dehors/secret.txt', '/etc/passwd', 'etc/passwd', 'nas/data/lien/secret.txt', 'nas/data/.env', 'nas/data/innocent.txt', 'nas/data/crm-env.bak-2026', 'nas/data/a.txt\0.pdf', ''])('refuse %j partout', async (chemin) => {
    for (const r of ['liste', 'brut', 'vignette', 'archive', 'zip']) {
      const x = await get(r, { chemin })
      expect(x.statusCode, r).toBeGreaterThanOrEqual(400)
      expect(x.body).not.toMatch(/secret|CLE=/)
    }
    await expect(t.client().act('fichiers', 'reel', { chemins: [chemin] })).rejects.toThrow()
  })
  it('écrit seulement où c’est permis, même par un lien', async () => {
    for (const d of ['nas', 'nas/backups', 'nas/data/vers-backups', 'nas/data/lien', 'nas/data/PDF/sauvegardes-x/a']) expect((await envoyer(d, 'x.txt')).statusCode, d).toBe(403)
    expect(await readdir(join(base, 'nas/backups'))).toEqual([])
    await expect(t.client().act('fichiers', 'dossier', { dossier: 'nas/backups', nom: 'x' })).rejects.toThrow(/lecture seule/)
  })
})

describe('naviguer', () => {
  it('liste un dossier sans les fichiers cachés ni les liens qui sortent', async () => {
    const l = (await get('liste', { chemin: 'nas/data' })).json() as Liste
    expect(l.entrees.map((e) => [e.nom, e.genre]).sort()).toEqual([['PDF', 'dossier'], ['a.txt', 'texte'], ['page.html', 'html'], ['vers-backups', 'dossier']])
    expect(l.ecriture).toBe(true)
  })
  it('un fichier : la liste de son dossier, et son nom', async () => {
    const l = (await get('liste', { chemin: 'nas/data/PDF/plan é.pdf' })).json() as Liste
    expect(l).toMatchObject({ chemin: 'nas/data/PDF', fichier: 'plan é.pdf' })
  })
  it('sert une plage (vidéo), refuse une plage impossible', async () => {
    const r = await get('brut', { chemin: 'nas/data/a.txt' }, { range: 'bytes=2-4' })
    expect([r.statusCode, r.body, r.headers['content-range'], r.headers['content-length']]).toEqual([206, '234', 'bytes 2-4/10', '3'])
    expect((await get('brut', { chemin: 'nas/data/a.txt' }, { range: 'bytes=-3' })).body).toBe('789')
    expect((await get('brut', { chemin: 'nas/data/a.txt' }, { range: 'bytes=50-' })).statusCode).toBe(416)
  })
  it('le HTML s’ouvre en bac à sable ; télécharger force le téléchargement', async () => {
    expect((await get('brut', { chemin: 'nas/data/page.html' })).headers['content-security-policy']).toContain('sandbox')
    const d = await get('brut', { chemin: 'nas/data/PDF/plan é.pdf', telecharger: '1' })
    expect(d.headers['content-disposition']).toBe("attachment; filename*=UTF-8''plan%20%C3%A9.pdf")
  })
  it('zippe un dossier sans ses secrets, et liste un zip', async () => {
    const z = await get('zip', { chemin: 'nas/data' })
    await writeFile(join(base, 'nas/data/tout.zip'), z.rawPayload)
    const noms = (await get('archive', { chemin: 'nas/data/tout.zip' })).json().entrees.map((e: { nom: string }) => e.nom).sort()
    expect(noms.filter((n: string) => n !== 'data/tout.zip')).toEqual(['data/PDF/plan é.pdf', 'data/a.txt', 'data/page.html'])
  })
  it('favoris et récents survivent, sans doublon', async () => {
    const c = t.client()
    c.sub('fichiers:etat')
    await c.act('fichiers', 'favori', { chemin: 'nas/data/PDF', on: true })
    await c.act('fichiers', 'vu', { chemin: 'nas/data/a.txt' })
    await c.act('fichiers', 'vu', { chemin: 'nas/data/a.txt' })
    expect(c.value('fichiers:etat')).toMatchObject({ favoris: ['nas/data/PDF'], recents: ['nas/data/a.txt'] })
    expect(JSON.parse(await readFile(join(t.ctx.dataDir, 'memoire.json'), 'utf8')).favoris).toEqual(['nas/data/PDF'])
  })
})

describe('ajouter', () => {
  it('n’écrase jamais : a-2.txt', async () => {
    const r = await envoyer('nas/data', 'a.txt')
    expect(r.json()).toEqual({ chemin: 'nas/data/a-2.txt', recu: 7 })
    expect(await readFile(join(base, 'nas/data/a.txt'), 'utf8')).toBe('0123456789')
    expect(await readFile(join(base, 'nas/data/a-2.txt'), 'utf8')).toBe('nouveau')
  })
  it('reprend un envoi coupé, et ne montre rien avant la fin', async () => {
    expect((await envoyer('nas/data', 'gros.bin', 'abc', 0, 6)).json()).toEqual({ recu: 3 })
    expect((await get('envoi', { dossier: 'nas/data', id: ID })).json()).toEqual({ recu: 3 })
    expect((await get('liste', { chemin: 'nas/data' })).body).not.toMatch(/gros|orbite/)
    expect((await envoyer('nas/data', 'gros.bin', 'abc', 0, 6)).statusCode).toBe(409)
    expect((await envoyer('nas/data', 'gros.bin', 'defgh', 3, 6)).statusCode).toBe(400)
    expect((await envoyer('nas/data', 'gros.bin', 'def', 3, 6)).json().chemin).toBe('nas/data/gros.bin')
    expect(await readFile(join(base, 'nas/data/gros.bin'), 'utf8')).toBe('abcdef')
    expect((await readdir(join(base, 'nas/data'))).filter((n) => n.startsWith('.orbite'))).toEqual([])
  })
  it('un fichier vide arrive aussi', async () => {
    expect((await envoyer('nas/data', 'vide.txt', '')).json().chemin).toBe('nas/data/vide.txt')
  })
  it('un nom piégé reste dans le dossier ; un nom protégé est refusé', async () => {
    expect((await envoyer('nas/data', '../../dehors/x.txt')).json().chemin).toBe('nas/data/x.txt')
    expect((await envoyer('nas/data', 'prod.env')).statusCode).toBe(400)
  })
  it('range un document de Claude, seulement s’il est dans la conversation', async () => {
    const c = t.client()
    await expect(c.act('fichiers', 'enregistrer', { session: 's', path: '/x', dossier: 'nas/data' })).rejects.toThrow('éteint')
    const doc = join(base, 'dehors/rapport.pdf')
    await writeFile(doc, 'pdf')
    t.ctx.events.on('claude:document', (q) => (q.path === doc ? q.done(doc) : q.fail(new Error('pas dans la conversation'))))
    expect(await c.act('fichiers', 'enregistrer', { session: 's', path: doc, dossier: 'nas/data/Reçu de Claude' })).toEqual({ chemin: 'nas/data/Reçu de Claude/rapport.pdf' })
    await expect(c.act('fichiers', 'enregistrer', { session: 's', path: '/etc/passwd', dossier: 'nas/data' })).rejects.toThrow('pas dans')
    expect(existsSync(doc)).toBe(true)
  })
})

describe('images', () => {
  /** Un faux RAW : TIFF avec un petit aperçu dans l'IFD0 et un grand dans un sous-IFD. */
  async function fauxRaw(): Promise<Buffer> {
    const jpg = (w: number) => sharp({ create: { width: w, height: w / 2, channels: 3, background: 'red' } }).jpeg().toBuffer()
    const [petit, grand] = [await jpg(40), await jpg(400)]
    const b = Buffer.alloc(200)
    b.write('II*\0', 0, 'latin1')
    b.writeUInt32LE(8, 4)
    const ifd = (pos: number, tags: number[][]) => {
      b.writeUInt16LE(tags.length, pos)
      tags.forEach(([id, v], i) => {
        b.writeUInt16LE(id, pos + 2 + i * 12)
        b.writeUInt16LE(4, pos + 4 + i * 12)
        b.writeUInt32LE(1, pos + 6 + i * 12)
        b.writeUInt32LE(v, pos + 10 + i * 12)
      })
    }
    ifd(8, [[0x112, 6], [0x14a, 100], [0x201, 200], [0x202, petit.length]])
    ifd(100, [[0x201, 200 + petit.length], [0x202, grand.length]])
    return Buffer.concat([b, petit, grand])
  }
  it('prend le plus grand aperçu du RAW et le tourne ; un RAW abîmé donne un 404', async () => {
    const p = join(base, 'nas/data/DSC1.ARW')
    await writeFile(p, await fauxRaw())
    expect((await sharp((await apercuRaw(p))!.jpeg).metadata()).width).toBe(400)
    const v = await get('vignette', { chemin: 'nas/data/DSC1.ARW', t: '360' })
    expect(await sharp(v.rawPayload).metadata()).toMatchObject({ format: 'webp', width: 180, height: 360 })
    await writeFile(join(base, 'nas/data/casse.arw'), Buffer.concat([Buffer.from('II*\0'), Buffer.alloc(40, 255)]))
    expect((await get('vignette', { chemin: 'nas/data/casse.arw' })).statusCode).toBe(404)
  })
})
