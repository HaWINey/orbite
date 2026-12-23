import { afterEach, beforeEach, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { assistant } from '../ordres.ts'

let link: FakeLink
beforeEach(() => setLink((link = new FakeLink())))
afterEach(() => setLink(null))
const faire = (nom: string, c: Record<string, string>) => assistant.ordres!.find((o) => o.nom === nom)!.faire(c)

it('ajoute un événement privé, à la bonne heure', async () => {
  expect(await faire('agenda_evenement', { titre: 'Dentiste', debut: '2027-01-05T14:00' })).toMatch(/Dentiste, mardi 5 janvier à 14 h/)
  expect(link.acts[0]).toMatchObject({ topic: 'agenda', action: 'enregistrer', data: { evenement: { titre: 'Dentiste', debut: '2027-01-05T14:00', fin: '2027-01-05T15:00', genre: 'perso', rappels: [30], journee: false } } })
})
it('refuse une date inventée', async () => {
  await expect(faire('agenda_evenement', { titre: 'X', debut: 'mardi' })).rejects.toThrow(/moment/)
  expect(link.acts).toEqual([])
})
