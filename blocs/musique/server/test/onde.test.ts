import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Run } from '../../../../server/src/types.ts'
import { menage } from '../cache.ts'
import { BANDES, CASES, decibels, etale, IPS, makeOndes, TAUX } from '../onde.ts'

/** Des échantillons 16 bits à partir d'une fonction du temps (-1 à 1). */
function pcm(s: number, f: (t: number) => number): Buffer {
  const b = Buffer.alloc(Math.round(s * TAUX) * 2)
  for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, f(i / TAUX))) * 32767), i * 2)
  return b
}
const lecteur = (b: Buffer) => async (de: number, tampon: Buffer) => b.copy(tampon, 0, de)
const sinus = (hz: number, v = 1) => (t: number) => v * Math.sin(2 * Math.PI * hz * t)
const bandeDe = (hz: number) => CASES.findIndex(([d, f]) => (hz * 2048) / TAUX >= d - 0.5 && (hz * 2048) / TAUX < f - 0.5)

describe('spectre', () => {
  it('24 bandes qui se suivent sans trou', () => {
    expect(CASES).toHaveLength(BANDES)
    CASES.forEach(([d, f], i) => {
      expect(f).toBeGreaterThan(d)
      if (i) expect(d).toBe(CASES[i - 1][1])
    })
    expect(CASES.at(-1)![1]).toBeLessThan(1024)
  })

  it.each([60, 440, 3000, 9000])('un son pur de %i Hz allume sa bande, à 0 dB environ', async (hz) => {
    const b = pcm(2, sinus(hz))
    const db = await decibels(b.length, lecteur(b))
    expect(db.length).toBe(2 * IPS * BANDES)
    const image = [...db.slice(20 * BANDES, 21 * BANDES)]
    const max = Math.max(...image)
    expect(image.indexOf(max)).toBe(bandeDe(hz))
    expect(Math.abs(max)).toBeLessThan(3)
  })

  it('les images collent au temps, même après plusieurs lots de lecture', async () => {
    const b = pcm(12, (t) => (t >= 9 ? sinus(440)(t) : 0))
    const db = await decibels(b.length, lecteur(b))
    const k = bandeDe(440)
    expect(db[(9 * IPS - 3) * BANDES + k]).toBe(-120)
    expect(db[(9 * IPS + 2) * BANDES + k]).toBeGreaterThan(-3)
  })

  it('le silence reste à zéro, et la musique remplit l’échelle', async () => {
    const vide = pcm(1, () => 0)
    expect(Math.max(...etale(await decibels(vide.length, lecteur(vide))))).toBe(0)
    // Un temps fort deux fois par seconde, avec des aigus bien plus faibles que les graves.
    const b = pcm(8, (t) => {
      const coup = Math.exp(-6 * (t % 0.5))
      return coup * (0.5 * Math.sin(2 * Math.PI * 80 * t) + 0.05 * Math.sin(2 * Math.PI * 5000 * t)) + 0.001 * Math.sin(t * 1e5)
    })
    const o = etale(await decibels(b.length, lecteur(b)))
    for (const hz of [80, 5000]) {
      const v = Array.from({ length: o.length / BANDES }, (_, i) => o[i * BANDES + bandeDe(hz)])
      expect(Math.max(...v)).toBeGreaterThan(200)
      expect(Math.min(...v)).toBeLessThan(110)
    }
  })
})

describe('makeOndes', () => {
  const ID = (n: number) => String(n).padStart(32, '0')
  const ici = new AbortController().signal
  function monte(opts: { code?: number } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-test-onde-'))
    const source = join(dir, 'chanson.flac')
    writeFileSync(source, 'x')
    const appels: string[][] = []
    let ensemble = 0
    let max = 0
    const run: Run = async (cmd, args) => {
      appels.push([cmd, ...args])
      max = Math.max(max, ++ensemble)
      await new Promise((r) => setTimeout(r, 10))
      if (!opts.code) writeFileSync(args.at(-1)!.replace(/^file:/, ''), pcm(1, sinus(440)))
      ensemble--
      return { stdout: '', stderr: opts.code ? 'illisible' : '', code: opts.code ?? 0 }
    }
    return { dir, source, appels, max: () => max, ondes: makeOndes({ dir: join(dir, 'ondes'), run, now: Date.now }) }
  }

  it('calcule en priorité basse, garde le résultat et efface le fichier temporaire', async () => {
    const m = monte()
    const o = await m.ondes.lis(ID(1), m.source, ici)
    expect([o.ips, o.bandes, Buffer.from(o.d, 'base64').length]).toEqual([20, 24, 480])
    expect(m.appels[0].slice(0, 4)).toEqual(['nice', '-n', '19', 'ffmpeg'])
    expect(m.appels[0]).toContain(`file:${m.source}`)
    expect(await m.ondes.lis(ID(1), m.source, ici)).toEqual(o)
    expect(m.appels).toHaveLength(1)
    expect(readdirSync(join(m.dir, 'ondes'))).toEqual([`${ID(1)}.onde`])
    // La chanson a été remplacée par une meilleure version : on recalcule.
    utimesSync(m.source, new Date(), new Date(Date.now() + 60_000))
    await m.ondes.lis(ID(1), m.source, ici)
    expect(m.appels).toHaveLength(2)
  })

  it('une à la fois, la dernière demandée d’abord, et rien pour une page partie', async () => {
    const m = monte()
    const parti = new AbortController()
    const p = [m.ondes.lis(ID(1), m.source, ici), m.ondes.lis(ID(1), m.source, ici), m.ondes.lis(ID(2), m.source, parti.signal), m.ondes.lis(ID(3), m.source, ici)]
    parti.abort()
    const r = await Promise.allSettled(p)
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'fulfilled'])
    expect(m.max()).toBe(1)
    expect(m.appels).toHaveLength(2)
  })

  it('ffmpeg échoue : une erreur, aucun reste, et la suivante passe', async () => {
    const m = monte({ code: 1 })
    await expect(m.ondes.lis(ID(1), m.source, ici)).rejects.toThrow('illisible')
    await expect(m.ondes.lis(ID(2), m.source, ici)).rejects.toThrow('illisible')
    expect(readdirSync(join(m.dir, 'ondes'))).toEqual([])
  })

  it('le ménage enlève les plus vieux jusqu’à la limite', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-test-menage-'))
    for (let i = 0; i < 10; i++) {
      writeFileSync(join(dir, `f${i}`), Buffer.alloc(100))
      utimesSync(join(dir, `f${i}`), new Date(1e12 + i * 1000), new Date(1e12))
    }
    await menage(dir, 1000)
    expect(readdirSync(dir)).toHaveLength(10)
    await menage(dir, 500)
    expect(readdirSync(dir)).toEqual(['f6', 'f7', 'f8', 'f9'])
  })
})
