import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { propre, Titres } from '../titre.ts'
import type { Item } from '../types.ts'

const u = (id: string, text = id): Item => ({ id, kind: 'user', ts: 1, text })
const c = (id: string, text = id): Item => ({ id, kind: 'text', ts: 1, text })

function monte(reponse: () => unknown) {
  const vus: string[] = []
  let now = 1_000_000
  const file = join(mkdtempSync(join(tmpdir(), 'orbite-test-titres-')), 'titres.json')
  const demande = async (_s: string, d: string) => (vus.push(d), reponse())
  const neuf = () => new Titres(file, demande, { log: () => {}, now: () => now })
  return { vus, neuf, t: neuf(), avance: (ms: number) => (now += ms) }
}

it('revu à chaque nouveau message, une fois que Claude a réagi ; gardé sur le disque', async () => {
  let titre = 'Bug des messages'
  const m = monte(() => ({ titre }))
  expect(await m.t.revois('c1', [u('a')])).toBe(false)
  expect(await m.t.revois('c1', [u('a'), c('b')], 'Premier titre')).toBe(true)
  expect(m.vus[0]).toContain('Premier titre')
  m.avance(60_000)
  expect(await m.t.revois('c1', [u('a'), c('b'), c('b2')])).toBe(false)
  expect(m.vus).toHaveLength(1)
  titre = 'Onglets du haut'
  expect(await m.t.revois('c1', [u('a'), c('b'), u('d'), c('e')])).toBe(true)
  expect(m.neuf().lis('c1')).toBe('Onglets du haut')
  // Un long travail sans nouveau message : revu aussi, au bout de 10 minutes.
  m.avance(601_000)
  expect(await m.t.revois('c1', [u('a'), c('b'), u('d'), c('e'), c('f')])).toBe(false)
  expect(m.vus).toHaveLength(3)
})

it('en panne : l’ancien titre reste, sans insister', async () => {
  let ok = true
  const m = monte(() => {
    if (!ok) throw new Error('limite')
    return { titre: '« Bon titre. »' }
  })
  await m.t.revois('c1', [u('a'), c('b')])
  ok = false
  m.avance(60_000)
  const l = [u('a'), c('b'), u('d'), c('e')]
  expect(await m.t.revois('c1', l)).toBe(false)
  m.avance(60_000)
  await m.t.revois('c1', l)
  expect(m.vus).toHaveLength(2)
  expect(m.t.lis('c1')).toBe('Bon titre')
  expect(propre(12)).toBe('')
})
