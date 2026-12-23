import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineBloc, setLink, surMicro, trouver } from '@orbite/core'
import { poserBlocs } from '@orbite/core/assistant.ts'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'
import { Micro } from '../Micro.tsx'
import { annuler, ecouter, lirePrise } from '../enregistre.ts'
import { envoyer, lireEtat, recommencer } from '../etat.ts'

let link: FakeLink
const note = vi.fn((c: Record<string, string>) => `Noté : ${c.texte}`)
const envoi = vi.fn(() => 'Parti.')
const geste = vi.fn()
const faux = defineBloc({
  name: 'faux', title: 'Faux', assistant: {
    geste, contexte: () => ({ a: 1 }),
    ordres: [
      { nom: 'faux_note', quoi: 'noter', champs: { texte: 'x' }, faire: note },
      { nom: 'faux_envoi', quoi: 'envoyer', confirmer: () => 'Envoyer ça ?', faire: envoi },
      { nom: 'faux_casse', quoi: 'casse', faire: () => { throw new Error('Introuvable.') } },
    ],
  },
})
const lent = defineBloc({ name: 'casse', title: 'Cassé', assistant: { contexte: () => { throw new Error('non') } } })
beforeEach(() => {
  setLink((link = new FakeLink()))
  poserBlocs([faux, lent, bloc])
  vi.clearAllMocks()
})
afterEach(() => {
  annuler()
  cleanup()
  recommencer()
  setLink(null)
  vi.unstubAllGlobals()
})
const repond = (ordres: object[], dit = '') => (link.respond = (_t, a) => (a === 'demander' ? { dit, ordres } : null))

it('comprend, agit et montre le résultat', async () => {
  repond([{ nom: 'faux_note', champs: { texte: 'lait' } }, { nom: 'faux_casse', champs: {} }])
  const Haut = bloc.Haut!
  render(<Haut />)
  fireEvent.click(screen.getByRole('button', { name: 'Parler à Orbite' }))
  fireEvent.change(screen.getByLabelText('Demande à Orbite'), { target: { value: 'note lait' } })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Envoyer' })))
  await act(async () => {})
  expect(screen.getByText('Noté : lait')).toBeTruthy()
  expect(screen.getByText('Introuvable.')).toBeTruthy()
  expect(geste).toHaveBeenCalled()
  const d = link.acts.find((a) => a.action === 'demander')!.data as any
  expect(d.contexte).toMatchObject({ faux: { a: 1 } })
  expect(d.ordres.map((o: any) => o.nom)).toContain('faux_envoi')
})

it('ce qui envoie attend un « Oui »', async () => {
  repond([{ nom: 'faux_envoi', champs: {} }])
  const Haut = bloc.Haut!
  render(<Haut />)
  await act(() => envoyer('envoie'))
  expect(screen.getByText('Envoyer ça ?')).toBeTruthy()
  expect(envoi).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui' })))
  expect(envoi).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Oui' })).toBeNull()
})

it('une panne se dit et n’empêche pas la suite', async () => {
  link.respond = () => { throw new Error('déconnecté') }
  await envoyer('allô')
  expect(lireEtat().tours[0]).toMatchObject({ pense: false, erreur: expect.stringMatching(/Pas de lien/) })
  repond([], 'Oui ?')
  await envoyer('encore')
  expect(lireEtat().tours[1].dit).toBe('Oui ?')
  expect((link.acts.filter((a) => a.action === 'demander')[1].data as any).avant[0].moi).toBe('allô')
})

function fauxMicro() {
  const stop = vi.fn()
  class Rec {
    static isTypeSupported = () => true
    state = 'inactive'
    mimeType = 'audio/webm'
    ondataavailable?: (e: { data: Blob }) => void
    onstop?: () => void
    start() { this.state = 'recording' }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['x']) }); this.onstop?.() }
  }
  vi.stubGlobal('MediaRecorder', Rec)
  vi.stubGlobal('AudioContext', undefined)
  const piste = { stop, addEventListener() {} }
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [piste], getAudioTracks: () => [piste] }) } })
  return stop
}

it('dicte dans une boîte : toucher, parler, toucher', async () => {
  const stop = fauxMicro()
  const micro: boolean[] = []
  const off = surMicro((on) => micro.push(on))
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ texte: ' Corrige le bug. ' }))))
  const onTexte = vi.fn()
  render(<Micro onTexte={onTexte} />)
  expect(screen.queryByRole('button')).toBeNull()
  act(() => link.emit('assistant:etat', { voix: true }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Dicter' })))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Arrêter la dictée' })))
  await vi.waitFor(() => expect(onTexte).toHaveBeenCalledWith('Corrige le bug.'))
  expect(stop).toHaveBeenCalled()
  expect(micro).toEqual([true, false])
  off()
})

it('annulé pendant la permission : le micro se referme et rien ne part', async () => {
  const stop = fauxMicro()
  const envoie = vi.fn()
  vi.stubGlobal('fetch', envoie)
  const p = ecouter({ pour: 'x', onTexte: vi.fn(), onErreur: vi.fn() })
  annuler()
  await p
  expect(stop).toHaveBeenCalled()
  expect(envoie).not.toHaveBeenCalled()
  expect(lirePrise().phase).toBe('repos')
})

it('retrouve un nom mal dit, mais n’invente pas', () => {
  const l = ['Intro Sitcom', 'Rap québ', 'Souper']
  expect(trouver(l, (x) => x, 'intro sitcom')).toBe('Intro Sitcom')
  expect(trouver(l, (x) => x, 'ma playlist intro sitcom')).toBe('Intro Sitcom')
  expect(trouver(l, (x) => x, 'jazz')).toBeUndefined()
})

it('la grande barre est sur la Maison seulement, et ouvre le panneau', () => {
  const Barre = bloc.Barre!
  const Haut = bloc.Haut!
  location.hash = '#/'
  const r = render(<><Haut /><Barre /></>)
  act(() => link.emit('assistant:etat', { voix: true }))
  expect(screen.getByRole('button', { name: 'Parle à Orbite' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Écrire à Orbite' }))
  expect(screen.getByRole('dialog', { name: 'Parler à Orbite' })).toBeTruthy()
  r.unmount()
  location.hash = '#/t/musique'
  render(<Barre />)
  expect(screen.queryByRole('button', { name: 'Écrire à Orbite' })).toBeNull()
  location.hash = '#/'
})
