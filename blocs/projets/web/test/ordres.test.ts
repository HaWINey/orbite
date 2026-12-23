import { afterEach, beforeEach, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { assistant } from '../ordres.ts'

let link: FakeLink
beforeEach(() => {
  setLink((link = new FakeLink()))
  link.emit('projets:etat', { projets: [{ id: 'orbite', name: 'Orbite', cwd: '/x' }, { id: 'crm', name: 'CRM', cwd: '/y' }] })
  link.respond = () => ({ session: 'claude-orbite-5' })
})
afterEach(() => setLink(null))
const o = assistant.ordres![0]

it('ouvre une nouvelle conversation dans le bon projet, avec la demande, après un « Oui »', async () => {
  expect(o.confirmer!({ projet: 'Orbite', message: 'Clarifie' })).toContain('« Clarifie »')
  await o.faire({ projet: 'orbite', message: 'Clarifie' })
  expect(link.acts).toEqual([{ topic: 'projets', action: 'ouvrir', data: { id: 'orbite', texte: 'Clarifie' } }])
  expect(location.hash).toBe('#/s/claude/claude-orbite-5')
})
it('projet inconnu : rien ne part', async () => {
  await expect(o.faire({ projet: 'jardin' })).rejects.toThrow(/Je ne trouve pas/)
  expect(link.acts).toEqual([])
})
