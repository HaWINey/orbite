import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { Etat, Numero } from '../../types.ts'
import bloc, { jourDe } from '../index.tsx'

let link: FakeLink
beforeEach(() => setLink((link = new FakeLink())))
afterEach(() => { cleanup(); setLink(null) })

const photo = { fichier: 'ia-1.jpg', legende: 'Un robot', credit: 'AFP', genre: 'Photo' as const }
const n: Numero = {
  v: 1, id: '2026-12-22', fait: 1, annonce: true, resume: 'Au menu : un robot.',
  articles: [
    { id: 'ia-1', rubrique: 'ia', place: 'une', titre: 'Le robot chante', paragraphes: ['Il chante.', 'Il danse.'], pourToi: 'Rien à faire.', sources: [{ nom: 'La Presse', url: 'https://www.lapresse.ca/a' }], photo },
    { id: 'metier-1', rubrique: 'metier', place: 'une', titre: 'Le béton sèche', paragraphes: ['Il sèche.'], sources: [{ nom: 'Constructo', url: 'https://c.ca/b' }] },
  ],
}
const s = (id: string, titre: string) => ({ id, resume: '', minutes: 4, titres: [{ titre, rubrique: 'ia' as const, place: 'une' as const }], photo })
const etat: Etat = { numeros: [s('2026-12-22', 'Le robot chante'), s('2026-12-21', 'L’érable coule')], enCours: null, erreur: null, prochain: Date.parse('2026-12-23T11:30:00Z') }

it('la carte montre la une et sa photo, ou annonce le premier numéro', () => {
  const Card = bloc.Card!
  render(<Card />)
  act(() => link.emit('journal:etat', { ...etat, numeros: [] }))
  expect(screen.getByText(/premier numéro arrive mercredi 23 décembre/)).toBeTruthy()
  act(() => link.emit('journal:etat', etat))
  expect(screen.getByText('Le robot chante').closest('a')!.getAttribute('href')).toBe('#/s/journal/2026-12-22')
  expect(screen.getByAltText('Un robot').getAttribute('src')).toBe('/api/b/journal/photo/2026-12-22/ia-1.jpg')
})

it('le numéro se lit au complet et les avis partent, puis se retirent', async () => {
  const Full = bloc.Full!
  render(<Full id="dernier" />)
  act(() => { link.emit('journal:etat', etat) })
  act(() => { link.emit('journal:numero:2026-12-22', n); link.emit('journal:avis', {}) })
  expect(screen.getByText('Il danse.')).toBeTruthy()
  expect(screen.getByText(/Un robot\. Photo/).textContent).toBe('Un robot. Photo\u00a0: AFP')
  expect(screen.getByRole('link', { name: 'La Presse' }).getAttribute('rel')).toContain('noopener')
  expect(screen.queryByRole('button', { name: 'Le Québec' })).toBeNull() // rubrique vide : pas de bouton
  link.respond = () => ({})
  const plus = () => screen.getAllByRole('button', { name: 'Plus comme ça' })[0]
  await act(async () => fireEvent.click(plus()))
  act(() => link.emit('journal:avis', { '2026-12-22/ia-1': 1 }))
  expect(plus().getAttribute('aria-pressed')).toBe('true')
  await act(async () => fireEvent.click(plus()))
  expect(link.acts.map((a) => (a.data as { avis: unknown }).avis)).toEqual([1, null])
})

it('les archives se cherchent sans accents', () => {
  const Full = bloc.Full!
  render(<Full id="archives" />)
  act(() => link.emit('journal:etat', etat))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'erable' } })
  expect(screen.getByText('L’érable coule')).toBeTruthy()
  expect(screen.queryByText('Le robot chante')).toBeNull()
})

it('dit la date du Québec', () => expect(jourDe('2026-12-22')).toBe('mardi 22 décembre 2026'))

it('changer de numéro ne plante pas quand scrollIntoView rend une promesse (navigateurs récents)', () => {
  const proto = Element.prototype as { scrollIntoView?: unknown }
  const avant = proto.scrollIntoView
  proto.scrollIntoView = () => Promise.resolve()
  try {
    const Full = bloc.Full!
    const { rerender, unmount } = render(<Full id="dernier" />)
    act(() => link.emit('journal:etat', etat))
    rerender(<Full id="archives" />)
    expect(screen.getByRole('searchbox')).toBeTruthy()
    unmount()
  } finally {
    proto.scrollIntoView = avant
  }
})
