import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compte, makeSacs, noter, sacNeuf, suite, tirer, type Entree, type Sac } from '../melange.ts'

/** Un hasard répétable (mulberry32). */
function hasard(graine: number) {
  let a = graine
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** `artistes` × `albums` × `pistes` */
const discotheque = (artistes: number, albums: number, pistes: number): Entree[] =>
  Array.from({ length: artistes * albums * pistes }, (_, i) => {
    const al = Math.floor(i / pistes)
    return { id: `p${i}`, artiste: `a${Math.floor(al / albums)}`, album: `d${al}` }
  })
const colles = (l: Entree[], k: 'artiste' | 'album') => l.filter((x, i) => i > 0 && x[k] !== undefined && x[k] === l[i - 1][k]).length
const parId = (l: Entree[]) => new Map(l.map((e) => [e.id, e]))

describe('suite', () => {
  it('rend chaque piste une fois, jamais deux fois de suite le même artiste ou album', () => {
    const l = discotheque(12, 3, 7)
    for (let g = 0; g < 40; g++) {
      const s = suite(l, l.length, hasard(g))
      expect(new Set(s.map((e) => e.id)).size).toBe(l.length)
      expect(colles(s, 'artiste')).toBe(0)
      expect(colles(s, 'album')).toBe(0)
    }
  })

  it('un artiste qui fait juste la moitié : toujours séparable', () => {
    const l = [...Array.from({ length: 11 }, (_, i) => ({ id: `m${i}`, artiste: 'M', album: 'M1' })), ...Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, artiste: `x${i % 5}`, album: `x${i % 5}` }))]
    for (let g = 0; g < 100; g++) expect(colles(suite(l, 21, hasard(g)), 'artiste')).toBe(0)
  })

  it('un artiste majoritaire est réparti, pas entassé à la fin', () => {
    const l = [...Array.from({ length: 80 }, (_, i) => ({ id: `m${i}`, artiste: 'M', album: `M${i % 8}` })), ...Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, artiste: `x${i}`, album: `x${i}` }))]
    let moitie = 0
    for (let g = 0; g < 50; g++) {
      const s = suite(l, 100, hasard(g))
      expect(s).toHaveLength(100)
      // Les autres ne se touchent jamais : chacun sépare deux pistes de M (59 = 80 - 20 - 1, le minimum possible, à un bout près).
      expect(colles(s, 'artiste')).toBeLessThanOrEqual(61)
      // Entre deux pistes de M, l'album change quand même.
      expect(colles(s, 'album')).toBeLessThanOrEqual(2)
      moitie += s.slice(50).filter((e) => e.artiste !== 'M').length
    }
    expect(moitie / 50).toBeGreaterThan(6)
    expect(moitie / 50).toBeLessThan(14)
  })

  it('un seul artiste : les albums alternent, même avec un album majoritaire', () => {
    const l = [...Array.from({ length: 10 }, (_, i) => ({ id: `g${i}`, artiste: 'A', album: 'gros' })), ...Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, artiste: 'A', album: `p${i % 3}` }))]
    for (let g = 0; g < 50; g++) expect(colles(suite(l, 19, hasard(g)), 'album')).toBe(0)
  })

  it('une compilation (artistes tous différents) majoritaire est séparée aussi', () => {
    const l = [...Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, artiste: `c${i}`, album: 'compile' })), ...Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, artiste: `p${i}`, album: `p${i}` }))]
    for (let g = 0; g < 50; g++) expect(colles(suite(l, 20, hasard(g)), 'album')).toBe(0)
  })

  it('un album seul, des pistes sans album ni artiste, une liste vide', () => {
    const l = Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, artiste: 'A', album: 'B' }))
    expect(new Set(suite(l, 50, hasard(1)).map((e) => e.id)).size).toBe(12)
    expect(suite(Array.from({ length: 5 }, (_, i) => ({ id: `${i}` })), 5, hasard(1))).toHaveLength(5)
    expect(suite([], 5, hasard(1))).toEqual([])
  })

  it('respecte ce qui joue juste avant', () => {
    const l = discotheque(4, 2, 5)
    for (let g = 0; g < 60; g++) expect(suite(l, 1, hasard(g), { artiste: 'a1', album: 'd2' })[0].artiste).not.toBe('a1')
  })

  it('est vraiment au hasard : chaque piste a sa chance en premier', () => {
    const l = discotheque(5, 2, 2)
    const n = new Map<string, number>()
    const rng = hasard(7)
    for (let g = 0; g < 20_000; g++) {
      const id = suite(l, 1, rng)[0].id
      n.set(id, (n.get(id) ?? 0) + 1)
    }
    for (const e of l) {
      expect(n.get(e.id)).toBeGreaterThan(850) // attendu : 1000
      expect(n.get(e.id)).toBeLessThan(1150)
    }
  })

  it('40 000 pistes en temps raisonnable, au complet et avec un artiste énorme', () => {
    const l = discotheque(3000, 2, 7)
    const t = performance.now()
    const s = suite(l, l.length, hasard(3))
    expect(performance.now() - t).toBeLessThan(3000)
    expect(colles(s, 'artiste')).toBe(0)
    const gros = l.map((e, i) => (i % 10 ? { ...e, artiste: 'M' } : e))
    const t2 = performance.now()
    expect(suite(gros, gros.length, hasard(3))).toHaveLength(l.length)
    expect(performance.now() - t2).toBeLessThan(6000)
  })
})

/** Un client comme la page : il garde une file, joue dans l'ordre, et demande la suite quand il en reste peu. */
function client(l: Entree[], o: { lot: number; seuil: number; graine: number; toutExclure?: boolean }) {
  const rng = hasard(o.graine)
  let sac: Sac = sacNeuf()
  const file: string[] = []
  const joues: string[] = []
  return {
    joues,
    get sac() {
      return sac
    },
    joue(n: number) {
      for (let k = 0; k < n; k++) {
        if (file.length - joues.length <= o.seuil) {
          const r = tirer(sac, l, { n: o.lot, exclure: o.toutExclure ? file : file.slice(joues.length), rng })
          sac = r.sac
          expect(r.ids.length).toBeGreaterThan(0)
          file.push(...r.ids)
        }
        const id = file[joues.length]
        joues.push(id)
        sac = noter(sac, id)
      }
    },
  }
}

describe('le sac', () => {
  it.each([
    [500, 50, 10],
    [120, 50, 10],
    [80, 50, 5],
  ])('%i pistes : chacune joue une fois par tour, sur quatre tours', (total, lot, seuil) => {
    const l = discotheque(total / 10, 2, 5)
    for (let g = 0; g < 8; g++) {
      const c = client(l, { lot, seuil, graine: g })
      c.joue(total * 4)
      for (let t = 0; t < 4; t++) expect(new Set(c.joues.slice(t * total, (t + 1) * total)).size, `tour ${t + 1}`).toBe(total)
      const s = c.joues.map((id) => parId(l).get(id)!)
      expect(colles(s, 'artiste') / s.length).toBeLessThan(0.01)
    }
  })

  it('un client qui envoie toute sa file, passé compris, ne bloque pas et ne répète pas dans un tour', () => {
    const l = discotheque(10, 2, 5)
    const c = client(l, { lot: 50, seuil: 10, graine: 4, toutExclure: true })
    c.joue(200)
    expect(new Set(c.joues.slice(0, 100)).size).toBe(100)
    expect(new Set(c.joues.slice(100, 200)).size).toBe(100)
  })

  it('au nouveau tour, les dernières jouées ne reviennent pas tout de suite', () => {
    const l = discotheque(20, 2, 5)
    const c = client(l, { lot: 50, seuil: 1, graine: 9 })
    c.joue(260)
    const dernier = new Map<string, number>()
    let mini = Infinity
    c.joues.forEach((id, i) => {
      if (dernier.has(id)) mini = Math.min(mini, i - dernier.get(id)!)
      dernier.set(id, i)
    })
    expect(mini).toBeGreaterThanOrEqual(50)
  })

  it('ne donne rien de la file `exclure`, et la jonction change d’artiste et d’album', () => {
    const l = discotheque(6, 2, 10)
    for (let g = 0; g < 50; g++) {
      const un = tirer(sacNeuf(), l, { n: 20, rng: hasard(g) })
      const deux = tirer(un.sac, l, { n: 20, exclure: un.ids, rng: hasard(g + 1000) })
      expect(deux.ids.filter((id) => un.ids.includes(id))).toEqual([])
      expect(un.reste).toBe(100)
      expect(deux.reste).toBe(80)
      const [a, b] = [parId(l).get(un.ids.at(-1)!)!, parId(l).get(deux.ids[0])!]
      expect(b.artiste).not.toBe(a.artiste)
    }
  })

  it('une file fermée sans avoir joué remet ses pistes dans le sac', () => {
    const l = discotheque(5, 1, 4)
    const un = tirer(sacNeuf(), l, { n: 15, rng: hasard(1) })
    const sac = noter(un.sac, un.ids[0])
    const deux = tirer(sac, l, { n: 50, exclure: [], rng: hasard(2) })
    expect(deux.ids).toHaveLength(19)
    expect(deux.ids).not.toContain(un.ids[0])
    expect(deux.sac.tour).toBe(1)
  })

  it('une piste seule, un petit album, une piste retirée de la source', () => {
    const une: Entree[] = [{ id: 'x', artiste: 'A' }]
    const a = tirer(sacNeuf(), une, { n: 50, rng: hasard(1) })
    expect(a).toMatchObject({ ids: ['x'], reste: 0 })
    expect(tirer(noter(a.sac, 'x'), une, { n: 50, exclure: ['x'], rng: hasard(1) })).toMatchObject({ ids: ['x'], sac: { tour: 2 } })
    expect(tirer(sacNeuf(), [], { n: 50, rng: hasard(1) }).ids).toEqual([])
    const l = discotheque(1, 1, 10)
    let sac = sacNeuf()
    for (const e of l.slice(0, 9)) sac = noter(sac, e.id)
    expect(tirer(sac, l.slice(0, 9), { n: 5, rng: hasard(1) }).sac.tour).toBe(2)
  })

  it('compte : la fin, ou plus de 30 secondes', () => {
    expect([compte('fin', 5), compte('saut', 31), compte('saut', 30), compte('debut', 200)]).toEqual([true, true, false, false])
  })
})

describe('makeSacs', () => {
  it('reprend après un redémarrage, un fichier par source', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-test-sacs-'))
    const l = discotheque(10, 1, 6)
    const avant = makeSacs(dir)
    const ids = await avant.change('tout', (s) => {
      const r = tirer(s, l, { n: 30, rng: hasard(1) })
      return { sac: r.sac, rend: r.ids }
    })
    await Promise.all(ids.map((id) => avant.change('tout', (s) => ({ sac: noter(s, id), rend: null }))))

    const apres = makeSacs(dir)
    const suite2 = await apres.change('tout', (s) => {
      expect(s.joues).toEqual(ids)
      const r = tirer(s, l, { n: 50, rng: hasard(2) })
      return { sac: r.sac, rend: r.ids }
    })
    expect(suite2).toHaveLength(30)
    expect(suite2.filter((id) => ids.includes(id))).toEqual([])
    expect(await apres.change('aimes', (s) => ({ sac: s, rend: s.joues }))).toEqual([])
    expect(readdirSync(dir).sort()).toEqual(['aimes.json', 'tout.json'])
  })

  it('un fichier abîmé repart à neuf ; une clé bizarre est refusée', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-test-sacs-'))
    writeFileSync(join(dir, 'tout.json'), '{"joues": [1, ')
    writeFileSync(join(dir, 'aimes.json'), '{"joues": "x", "tour": "deux"}')
    const s = makeSacs(dir)
    expect(await s.change('tout', (x) => ({ sac: x, rend: x }))).toEqual(sacNeuf())
    expect(await s.change('aimes', (x) => ({ sac: x, rend: x }))).toEqual(sacNeuf())
    await expect(s.change('../x', (x) => ({ sac: x, rend: x }))).rejects.toThrow()
  })
})
