import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { signalerMicro } from '@orbite/core/assistant.ts'
import { FakeLink } from '@orbite/core/testing.ts'
import { oublierTout } from '../api.ts'
import { lireEtat, recommencer } from '../lecteur/moteur.ts'
import { assistant } from '../ordres.ts'

const id = (c: string) => c.repeat(32)
const piste = (c: string, titre: string) => ({ id: id(c), titre, artiste: 'Quelqu’un', duree: 60, qualite: 'flac' })
const faire = (nom: string, c: Record<string, string> = {}) => assistant.ordres!.find((o) => o.nom === nom)!.faire(c)
let link: FakeLink

beforeEach(() => {
  setLink((link = new FakeLink()))
  for (const m of ['play', 'pause', 'load'] as const) vi.spyOn(HTMLMediaElement.prototype, m).mockImplementation((() => Promise.resolve()) as never)
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    const rep = u.endsWith('/playlists') ? [{ id: 'm' + 'a'.repeat(24), nom: 'Intro Sitcom', pistes: 2 }, { id: 'mb', nom: 'Jazz piano', pistes: 0 }]
      : u.includes('/playlist/m') ? { pistes: [piste('1', 'Friends'), piste('2', 'Cheers')] }
      : u.includes('/titres') ? { items: [], total: 0, debut: 0 } : {}
    return new Response(JSON.stringify(rep))
  }))
})
afterEach(() => {
  recommencer()
  oublierTout()
  setLink(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('« joue ma playlist intro sitcom » joue la playlist, dans l’ordre', async () => {
  expect(await faire('musique_jouer', { quoi: 'playlist', nom: 'intro sitcom' })).toBe('Je joue la playlist « Intro Sitcom ».')
  expect(lireEtat()).toMatchObject({ enLecture: true, source: { type: 'playlist', nom: 'Intro Sitcom' } })
  expect(lireEtat().file.map((p) => p.titre)).toEqual(['Friends', 'Cheers'])
})

it('dit ce qu’il ne trouve pas au lieu de jouer autre chose', async () => {
  await expect(faire('musique_jouer', { quoi: 'playlist', nom: 'polka' })).rejects.toThrow(/Je ne trouve pas/)
  await expect(faire('musique_jouer', { quoi: 'chanson', nom: 'xyz' })).rejects.toThrow(/Je ne trouve pas/)
  expect(lireEtat().piste).toBeNull()
})

it('ajoute la chanson qui joue à une playlist', async () => {
  await faire('musique_jouer', { quoi: 'playlist', nom: 'Intro Sitcom' })
  await faire('musique_mettre_dans_playlist', { playlist: 'jazz piano' })
  expect(link.acts).toContainEqual({ topic: 'musique', action: 'playlistAjouter', data: { id: 'mb', titres: [{ piste: id('1') }] } })
})

it('se tait pendant que l’utilisateur parle, puis reprend ; en pause, elle y reste', async () => {
  await faire('musique_jouer', { quoi: 'playlist', nom: 'Intro Sitcom' })
  signalerMicro(true)
  expect(lireEtat().enLecture).toBe(false)
  signalerMicro(false)
  expect(lireEtat().enLecture).toBe(true)
  await faire('musique_commande', { action: 'pause' })
  signalerMicro(true)
  signalerMicro(false)
  expect(lireEtat().enLecture).toBe(false)
})
