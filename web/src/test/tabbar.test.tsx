import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { WebBloc } from '../core/blocs.ts'
import type { Route } from '../core/route.ts'
import { TabBar } from '../shell/TabBar.tsx'

afterEach(cleanup)
const b = (name: string, plus?: true): WebBloc => ({ name, title: name, tab: { label: name, icon: 'box', ...(plus ? { plus } : {}) } })
const barre = (blocs: WebBloc[], route: Route = { view: 'maison' } as Route) => <TabBar blocs={blocs} route={route} atoi={0} onSearch={() => {}} />
const noms = () => within(screen.getByRole('navigation')).getAllByRole('button').map((x) => x.textContent)
const SIX = [b('Sessions'), b('Docker', true), b('Musique'), b('Cinéma'), b('Fichiers', true), b('Notes', true)]

it('quatre onglets ou moins : pas de « Plus »', () => {
  render(barre(SIX.slice(0, 4)))
  expect(noms()).toEqual(['Maison', 'Sessions', 'Docker', 'Musique', 'Cinéma', 'Chercher'])
})
it('trop d’onglets : le reste s’ouvre sous « Plus », se ferme avec Échap, dehors ou en choisissant', () => {
  render(barre(SIX))
  expect(noms()).toEqual(['Maison', 'Sessions', 'Musique', 'Cinéma', 'Chercher', 'Plus'])
  const plus = screen.getByRole('button', { name: 'Plus' })
  const menu = () => screen.queryByRole('group', { name: 'Plus d’onglets' })
  fireEvent.click(plus)
  expect(within(menu()!).getAllByRole('button').map((x) => x.textContent)).toEqual(['Docker', 'Fichiers', 'Notes'])
  fireEvent.keyDown(menu()!, { key: 'Escape' })
  expect(menu()).toBeNull()
  fireEvent.click(plus)
  fireEvent.pointerDown(document.body)
  expect(menu()).toBeNull()
  fireEvent.click(plus)
  fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
  expect(location.hash).toBe('#/t/Notes')
  expect(menu()).toBeNull()
})
it('un onglet de trop sans `plus` ne déborde jamais ; « Plus » s’allume quand on y est', () => {
  render(barre(['A', 'B', 'C', 'D', 'E'].map((n) => b(n)), { view: 'tab', name: 'E' } as Route))
  expect(noms()).toEqual(['Maison', 'A', 'B', 'C', 'Chercher', 'Plus'])
  expect(screen.getByRole('button', { name: 'Plus' }).getAttribute('aria-current')).toBe('true')
})
