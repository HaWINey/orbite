import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { Etat } from '../../types.ts'
import bloc from '../index.tsx'
import { annonces, plage, soleil } from '../phrases.ts'

const d = (s: string) => Date.parse(`${s}:00-05:00`)
const NOW = d('2026-12-21T18:30')
const jour = (j: string, lever: string, coucher: string) => ({ at: d(`${j}T00:00`), ciel: 'neige' as const, min: -9, max: -4, lever: d(`${j}T${lever}`), coucher: d(`${j}T${coucher}`), mm: 0, cm: 1, prob: 50 })
const etat: Etat = {
  lieu: 'Québec', lu: NOW, erreur: null,
  actuel: { temp: -5, ressenti: -8, vent: 4, ciel: 'nuages' },
  heures: [{ at: d('2026-12-21T18:00'), temp: -5, ciel: 'nuages', prob: 40 }],
  episodes: [{ type: 'neige', de: d('2026-12-21T19:00'), a: d('2026-12-21T21:00'), mm: 0, cm: 1.2, prob: 70 }],
  jours: [jour('2026-12-21', '07:27', '15:59'), jour('2026-12-22', '07:28', '16:00')],
}

let link: FakeLink
beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(NOW); setLink((link = new FakeLink())) })
afterEach(() => { cleanup(); setLink(null); vi.restoreAllMocks() })

it('dit les heures simplement', () => {
  expect(plage({ de: d('2026-12-21T22:00'), a: d('2026-12-22T03:00') }, NOW)).toBe('de 22 h à demain 3 h')
  expect(plage({ de: d('2026-12-22T21:00'), a: d('2026-12-23T00:00') }, NOW)).toBe('demain de 21 h à minuit')
  expect(annonces(etat, d('2026-12-21T19:30'))[0].texte).toBe('Il neige jusqu’à 21 h')
  expect(annonces({ ...etat, episodes: [{ ...etat.episodes[0], prob: 21 }] }, NOW)[0].texte).toBe('Neige possible de 19 h à 21 h')
  expect(annonces({ ...etat, episodes: [] }, NOW)[0].texte).toBe('Ni pluie ni neige annoncée d’ici 48 h')
})

it('suit le soleil', () => {
  expect(soleil(etat.jours, d('2026-12-21T07:00'))?.suite).toBe('se lève dans 27 min')
  expect(soleil(etat.jours, d('2026-12-21T14:59'))?.suite).toBe('se couche dans 1 h 00')
  expect(soleil(etat.jours, NOW)?.suite).toBe('se lève demain à 7 h 28')
})

it('affiche la carte et la page', () => {
  const Card = bloc.Card!, Full = bloc.Full!
  render(<Card />)
  act(() => link.emit('meteo:etat', etat))
  expect(screen.getByText('Neige de 19 h à 21 h')).toBeTruthy()
  expect(screen.getByText('15 h 59')).toBeTruthy()
  cleanup()
  render(<Full id="semaine" />)
  act(() => link.emit('meteo:etat', etat))
  expect(screen.getByText('Demain')).toBeTruthy()
})

it('dit quand le service ne répond pas', () => {
  const Card = bloc.Card!
  render(<Card />)
  act(() => link.emit('meteo:etat', { ...etat, actuel: null, lu: null, erreur: 'code 503' }))
  expect(screen.getByText(/ne répond pas/)).toBeTruthy()
})
