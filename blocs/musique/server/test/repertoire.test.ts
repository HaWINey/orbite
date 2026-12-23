import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Item, Jellyfin } from '../jellyfin.ts'
import { makeRepertoire } from '../repertoire.ts'
import { cleArtiste, coeur, norme, noyau } from '../texte.ts'

const ID = (n: number) => n.toString(16).padStart(32, '0')
const item = (n: number, extra: Partial<Item> = {}): Item => ({
  Id: ID(n), Name: `Titre ${n}`, Artists: [`Artiste ${n % 50}`], Path: `/media/music/a/${n}.${n % 5 ? 'flac' : 'mp3'}`, RunTimeTicks: 180e7, ...extra,
})

function monte(liste: { items: Item[] }) {
  const fichier = join(mkdtempSync(join(tmpdir(), 'orbite-test-rep-')), 'repertoire.json')
  const demandes: string[] = []
  const jf = {
    async items(q: Record<string, string | number>) {
      demandes.push(`page ${q.startIndex ?? 'fin'}`)
      const l = q.sortOrder === 'Descending' ? [...liste.items].reverse() : liste.items
      const d = Number(q.startIndex ?? 0)
      return { Items: l.slice(d, d + Number(q.limit)), TotalRecordCount: 0 }
    },
    async parIds(ids: string[]) {
      demandes.push(`qualité ${ids.length}`)
      return liste.items.filter((i) => ids.includes(i.Id)).map((i) => ({ ...i, MediaSources: [{ MediaStreams: [{ Type: 'Audio', Codec: 'mp3', BitRate: 320_000 }] }] }))
    },
  } as unknown as Jellyfin
  const neuf = () => makeRepertoire({ jf, fichier, now: () => 1e12, log: () => {}, repos: 0 })
  return { rep: neuf(), neuf, demandes, fichier }
}

describe('répertoire', () => {
  it('se construit par pages, lit les débits, puis se recharge du disque', async () => {
    const m = monte({ items: Array.from({ length: 2500 }, (_, i) => item(i)) })
    expect(m.rep.pret()).toBe(false)
    await Promise.all([m.rep.rafraichir(), m.rep.rafraichir()])
    expect(m.demandes.filter((d) => d.startsWith('page'))).toEqual(['page 0', 'page 1000', 'page 2000'])
    expect(m.rep.fiches()).toHaveLength(2500)
    expect([m.rep.fiche(ID(5))?.qualite, m.rep.fiche(ID(6))?.qualite]).toEqual(['320', 'flac'])
    expect(m.rep.vieux()).toBe(false)

    const b = m.neuf()
    await b.charge()
    expect(b.fiches()).toHaveLength(2500)
    expect(b.fiche(ID(5))?.qualite).toBe('320')
    // Relu : les débits déjà connus ne sont pas redemandés.
    m.demandes.length = 0
    await b.rafraichir()
    expect(m.demandes.filter((d) => d.startsWith('qualité'))).toEqual([])
    expect(readFileSync(m.fichier, 'utf8')).toContain('"v":1')
  })

  it('garde l’ancien si Jellyfin perd la moitié des pistes (NAS débranché)', async () => {
    const liste = { items: Array.from({ length: 100 }, (_, i) => item(i)) }
    const m = monte(liste)
    await m.rep.rafraichir()
    liste.items = liste.items.slice(0, 10)
    await m.rep.rafraichir()
    expect(m.rep.fiches()).toHaveLength(100)
  })

  it('ajoute les nouveautés et retire une piste disparue', async () => {
    const liste = { items: Array.from({ length: 10 }, (_, i) => item(i)) }
    const m = monte(liste)
    await m.rep.rafraichir()
    const v = m.rep.version()
    await m.rep.nouveautes()
    expect(m.rep.version()).toBe(v)
    liste.items.push(item(77, { Name: 'Toute neuve' }))
    await m.rep.nouveautes()
    expect(m.rep.cherche('neuve').map((f) => f.id)).toEqual([ID(77)])
    m.rep.retire(ID(77))
    expect(m.rep.cherche('neuve')).toEqual([])
    expect(m.rep.trouver('Artiste 27', 'Toute neuve')).toBeNull()
  })
})

describe('texte', () => {
  it('norme et clé d’artiste', () => {
    expect(norme('Cœur de Pirate — L’Été')).toBe('coeur de pirate l ete')
    expect(cleArtiste('Elton John, Dua Lipa')).toBe('elton john')
    expect(cleArtiste('Daft Punk feat. Romanthony')).toBe('daft punk')
    expect(cleArtiste('AC/DC')).toBe('ac dc')
    expect(cleArtiste('!!!')).toBe('!!!')
  })
  it('coeur : enlève le décor, garde les versions', () => {
    expect(coeur('Bohemian Rhapsody - Remastered 2011')).toBe('bohemian rhapsody')
    expect(coeur('Starboy (Feat. Daft Punk)')).toBe('starboy')
    expect(coeur('RISKE [Clip Officiel]')).toBe('riske')
    expect(coeur('One More Time (Live)')).toBe('one more time live')
    expect(coeur('Cold Heart (PNAU Remix)')).not.toBe(coeur('Cold Heart'))
    expect(noyau('(3 Is) The Magic Number')).toBe('the magic number')
    expect(noyau('One More Time (Live)')).toBe('one more time live')
  })
})
