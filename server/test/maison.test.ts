import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { Maison } from '../src/maison.ts'

const fichier = () => join(mkdtempSync(join(tmpdir(), 'orbite-maison-')), 'core', 'maison.json')

it('garde le rangement sur disque et ne change que ce qui est donné', () => {
  const f = fichier()
  const publie = vi.fn()
  const m = new Maison(f, publie)
  m.regler({ formats: { 3: [{ id: 'notes', c: 2, w: 1, h: 3 }, { id: 'ancien', c: 0, w: 1 }] } })
  m.regler({ caches: ['meteo'] })
  const voulu = { caches: ['meteo'], montres: [], formats: { 3: [{ id: 'notes', c: 2, w: 1, h: 3 }, { id: 'ancien', c: 0, w: 1 }] } }
  expect(publie).toHaveBeenLastCalledWith(voulu)
  expect(new Maison(f, publie).lire()).toEqual(voulu)
  expect(m.regler({ depart: true })).toEqual({ caches: [], montres: [], formats: {} })
})

it('refuse un rangement invalide et survit à un fichier abîmé', () => {
  const f = fichier()
  const m = new Maison(f, () => {})
  for (const p of [null, { caches: ['../x'] }, { formats: { 4: [] } }, { formats: { 1: [{ id: 'a', c: 0, w: 1, h: 5 }] } }, { formats: { 2: [{ id: 'a', c: 1, w: 2 }] } }, { formats: { 1: [{ id: 'a', c: 0, w: 1 }, { id: 'a', c: 0, w: 1 }] } }]) {
    expect(() => m.regler(p)).toThrow('Rangement invalide.')
  }
  m.regler({ caches: ['a'] })
  writeFileSync(f, '{abîmé')
  expect(new Maison(f, () => {}).lire()).toEqual({ caches: [], montres: [], formats: {} })
})
