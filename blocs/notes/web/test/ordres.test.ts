import { afterEach, beforeEach, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { assistant } from '../ordres.ts'

let link: FakeLink
beforeEach(() => setLink((link = new FakeLink())))
afterEach(() => setLink(null))
const faire = (nom: string, c: Record<string, string>) => assistant.ordres!.find((o) => o.nom === nom)!.faire(c)

it('écrit une nouvelle note', async () => {
  expect(await faire('notes_creer', { texte: 'Rappeler le fournisseur.' })).toBe('C’est noté : « Rappeler le fournisseur ».')
  expect(link.acts).toEqual([{ topic: 'notes', action: 'creer', data: { texte: 'Rappeler le fournisseur.' } }])
})
it('complète une note sans effacer ce qu’elle contient', async () => {
  link.emit('notes:liste', [{ id: 'n1', titre: 'Liste épicerie', extrait: '', epingle: false, modifie: 1 }])
  link.emit('notes:note:n1', { id: 'n1', titre: 'Liste épicerie', texte: 'Liste épicerie\npain\n', version: 'v1' })
  await faire('notes_completer', { note: 'liste epicerie', texte: 'lait' })
  expect(link.acts[0].data).toEqual({ id: 'n1', texte: 'Liste épicerie\npain\nlait\n', version: 'v1' })
})
