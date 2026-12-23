import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { makeRun } from '../../../../server/src/run.ts'
import { dansRacine, FichierRefuse, makeRange, nomSur, type Etiquettes } from '../range.ts'

const ffmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe('noms de fichiers', () => {
  it('ne sort jamais du dossier et reste assez court', () => {
    for (const s of ['../../etc/passwd', '..', '.', '/', '\\..\\x', 'a/../../b', '\u0000', '...']) {
      const n = nomSur(s)
      expect(n).not.toMatch(/[\\/\0]/)
      expect(n).not.toMatch(/^\./)
      expect(n.length).toBeGreaterThan(0)
    }
    expect(nomSur('AC/DC')).toBe('AC DC')
    expect(nomSur('S.O.B.')).toBe('S.O.B')
    expect(Buffer.byteLength(nomSur('é'.repeat(400)))).toBeLessThanOrEqual(120)
  })
  it('refuse un chemin hors de la racine, même par un lien symbolique', async () => {
    const d = mkdtempSync(join(tmpdir(), 'orbite-racine-'))
    mkdirSync(join(d, 'r'))
    writeFileSync(join(d, 'secret'), 'x')
    writeFileSync(join(d, 'r', 'bon'), 'x')
    symlinkSync(join(d, 'secret'), join(d, 'r', 'lien'))
    expect(await dansRacine(join(d, 'r'), join(d, 'r', 'bon'))).toMatch(/bon$/)
    expect(await dansRacine(join(d, 'r'), join(d, 'r', 'lien'))).toBeNull()
    expect(await dansRacine(join(d, 'r'), join(d, 'r', '../secret'))).toBeNull()
  })
})

describe.skipIf(!ffmpeg)('avec de vrais fichiers (un son synthétique)', () => {
  let d: string, flac: string, mp3: string, m4a: string, jpg: string
  const cible = { titre: 'Bip', artiste: 'Testeur', album: 'Sons: vol/1', duree: 20 }
  const tags: Etiquettes = { titre: 'Bip', artiste: 'Testeur', album: 'Sons: vol/1', artisteAlbum: 'Testeur', annee: 2020, no: 3, pistes: 9, disque: 1, isrc: 'QZTEST1234567' }
  const ff = (...a: string[]) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a])
  const sonde = (f: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', f]).toString())
  beforeAll(() => {
    d = mkdtempSync(join(tmpdir(), 'orbite-range-'))
    ;[flac, mp3, m4a, jpg] = ['a.flac', 'a.mp3', 'a.m4a', 'a.jpg'].map((x) => join(d, x))
    const son = ['-f', 'lavfi', '-i', 'anoisesrc=d=20:a=0.3:r=44100']
    ff(...son, '-metadata', 'title=Bip', '-metadata', 'comment=pub', flac)
    ff(...son, '-b:a', '320k', mp3)
    ff(...son, '-c:a', 'aac', m4a)
    ff('-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', jpg)
    mkdirSync(join(d, 'lib', 'testeur'), { recursive: true })
  })
  const r = () => makeRange({ run: makeRun(), musique: join(d, 'lib'), tmp: join(d, 'tmp') })

  it('vérifie le format, la durée et le contenu', async () => {
    expect(await r().verifie(flac, cible, 'flac')).toMatchObject({ ext: 'flac', qualite: 'flac' })
    expect(await r().verifie(mp3, cible, 'mp3')).toMatchObject({ ext: 'mp3', qualite: '320' })
    expect(await r().verifie(m4a, cible, 'youtube')).toMatchObject({ ext: 'm4a', qualite: 'youtube' })
    await expect(r().verifie(mp3, cible, 'flac')).rejects.toThrow('format')
    await expect(r().verifie(flac, { ...cible, duree: 60 }, 'flac')).rejects.toThrow('durée')
    await expect(r().verifie(flac, { ...cible, titre: 'Tout autre chose' }, 'flac')).rejects.toThrow('étiquettes')
    const live = join(d, 'live.flac')
    ff('-i', flac, '-c', 'copy', '-metadata', 'title=Bip (Live)', live)
    await expect(r().verifie(live, cible, 'flac')).rejects.toThrow('live')
  })
  it('refuse un FLAC coupé en route, même si son en-tête annonce la bonne durée', async () => {
    const coupe = join(d, 'coupe.flac')
    writeFileSync(coupe, readFileSync(flac))
    truncateSync(coupe, Math.floor(statSync(flac).size / 2))
    await expect(r().verifie(coupe, cible, 'flac')).rejects.toBeInstanceOf(FichierRefuse)
  })
  it('range avec étiquettes et pochette, reprend le dossier existant, sans réencoder ni écraser', async () => {
    const v = await r().verifie(flac, cible, 'flac')
    const un = await r().range(flac, tags, v, { pochette: readFileSync(jpg) })
    expect(un).toBe(join(d, 'lib', 'testeur', 'Sons vol 1 (2020)', 'Testeur - Sons vol 1 - 03 - Bip.flac'))
    const s = sonde(un)
    const t = Object.fromEntries(Object.entries(s.format.tags).map(([k, x]) => [k.toLowerCase(), x]))
    expect(t).toMatchObject({ title: 'Bip', artist: 'Testeur', album: 'Sons: vol/1', album_artist: 'Testeur', date: '2020', isrc: 'QZTEST1234567' })
    expect(t.comment).toBeUndefined()
    expect(s.streams.some((x: any) => x.disposition.attached_pic === 1)).toBe(true)
    const md5 = (f: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a', '-f', 'md5', '-']).toString()
    expect(md5(un)).toBe(md5(flac))
    const avant = readFileSync(un)
    const deux = await r().range(flac, tags, v)
    expect(deux).toMatch(/Bip \(2\)\.flac$/)
    expect(readFileSync(un).equals(avant)).toBe(true)
    expect(readdirSync(join(un, '..')).filter((x) => x.includes('orbite-part'))).toEqual([])
    expect(existsSync(flac)).toBe(true)
  })
  it('range MP3 et YouTube au bon endroit', async () => {
    const m = await r().range(mp3, { ...tags, disque: 2 }, await r().verifie(mp3, cible, 'mp3'), { pochette: readFileSync(jpg) })
    expect(m).toMatch(/Sons vol 1 \(2020\)\/CD 02\/Testeur - Sons vol 1 - 03 - Bip\.mp3$/)
    expect(sonde(m).format.tags).toMatchObject({ title: 'Bip', track: '3/9' })
    const y = await r().range(m4a, tags, await r().verifie(m4a, cible, 'youtube'), { youtube: true, pochette: readFileSync(jpg) })
    expect(y).toBe(join(d, 'lib', 'testeur', 'Singles (YouTube)', 'Testeur - Bip.m4a'))
    expect(sonde(y).format.tags.title).toBe('Bip')
  })
  it('des noms piégés restent dans la bibliothèque', async () => {
    const p = await r().range(flac, { ...tags, artisteAlbum: '../..', album: '../../../etc', titre: '/etc/passwd' }, await r().verifie(flac, cible, 'flac'))
    expect(p.startsWith(join(d, 'lib') + '/')).toBe(true)
  })
})
