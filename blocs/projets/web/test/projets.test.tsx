import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import claude from '../../../claude/web/index.tsx'
import terminal from '../../../terminal/web/index.tsx'
import { phrase } from '../Carte.tsx'
import { deplacer } from '../glisser.ts'
import bloc from '../index.tsx'
import { pixels } from '../Planete.tsx'

let link: FakeLink
beforeEach(() => {
  setLink((link = new FakeLink()))
  location.hash = '#/'
})
afterEach(() => {
  cleanup()
  setLink(null)
})
const projet = (id: string, name: string, recentes: object[] = []) => ({ id, name, cwd: `/docker/${id}`, createdAt: 1, count: 2, live: 0, at: 1, recentes })
const etat = {
  projets: [projet('crm', 'CRM', [{ id: 'v1', title: 'Vieille', at: 1 }]), projet('orbite', 'Orbite', [{ id: 'v2', title: 'Numéros SMS', at: 1 }]), projet('site', 'Site')],
  sans: 3,
  corbeille: 0,
  sessions: { 'claude-crm': { projet: 'crm', conv: 'c1', title: 'Factures en double' }, x: { conv: 'c2', title: 'Autre chose' } },
}
const session = (id: string, kind = 'idle') => ({ id, cwd: '/x', state: { kind, since: Date.now() }, lines: ['J’ai trouvé le doublon.', '✓ cd /docker/crm; npm test'] })
const fiche = (id: string) => within(document.querySelector<HTMLElement>(`[data-projet="${id}"]`)!)
const noms = () => [...document.querySelectorAll('[data-projet] .pj-nom b')].map((b) => b.textContent)
const montrer = (list: object[] = []) => {
  const P = bloc.Card!
  render(<P />)
  act(() => (link.emit('projets:etat', etat), link.emit('claude:sessions', list)))
}

it('chaque session est dans la fiche de son projet, avec le sujet de la conversation', () => {
  expect(bloc.place).toBe('encours')
  montrer([session('claude-crm'), session('x', 'menu')])
  const s = within(fiche('crm').getByRole('group', { name: 'Session claude-crm' }))
  expect(s.getByText('Factures en double')).toBeTruthy()
  expect(s.getByText('J’ai trouvé le doublon.')).toBeTruthy()
  expect(fiche('sans').getByText('Autre chose')).toBeTruthy()
  fireEvent.click(s.getByRole('button', { name: /Factures/ }))
  expect(location.hash).toBe('#/s/claude/claude-crm')
})

it('le bloc claude ne répète pas les sessions, mais les montre si les projets sont absents', () => {
  const C = claude.Card!
  render(<C />)
  act(() => link.emit('claude:sessions', [session('claude-crm')]))
  expect(screen.getByRole('group', { name: 'Session claude-crm' })).toBeTruthy()
  act(() => link.emit('projets:etat', etat))
  expect(screen.queryByRole('group')).toBeNull()
})

it('sans session ouverte : on reprend ou on démarre depuis la fiche', async () => {
  montrer()
  await act(async () => fireEvent.click(fiche('orbite').getByRole('button', { name: /Numéros SMS/ })))
  await act(async () => fireEvent.click(fiche('site').getByRole('button', { name: 'Nouvelle session dans Site' })))
  expect(link.acts).toEqual([
    { topic: 'projets', action: 'reprendre', data: { conv: 'v2' } },
    { topic: 'projets', action: 'ouvrir', data: { id: 'site' } },
  ])
})

it('supprimer demande confirmation, sans ouvrir la session', async () => {
  montrer([session('claude-crm')])
  const s = within(fiche('crm').getByRole('group', { name: 'Session claude-crm' }))
  fireEvent.click(s.getByRole('button', { name: 'Supprimer' }))
  expect(link.acts).toEqual([])
  await act(async () => fireEvent.click(s.getByRole('button', { name: 'Oui' })))
  expect(link.acts).toEqual([{ topic: 'projets', action: 'supprimer', data: { session: 'claude-crm' } }])
  expect(location.hash).toBe('#/')
})

it('au clavier : l’ordre change tout de suite, part au serveur, et la poignée garde le focus', async () => {
  montrer()
  await act(async () => fireEvent.keyDown(screen.getByRole('button', { name: /^Déplacer CRM, position 1 sur 3/ }), { key: 'ArrowUp' }))
  expect(link.acts).toEqual([])
  act(() => void fireEvent.keyDown(screen.getByRole('button', { name: /^Déplacer CRM/ }), { key: 'ArrowDown' }))
  expect(noms()).toEqual(['Orbite', 'CRM', 'Site'])
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Déplacer CRM, position 2 sur 3/ }))
  expect(link.acts).toEqual([{ topic: 'projets', action: 'ordonner', data: { ids: ['orbite', 'crm', 'site'] } }])
  await act(async () => {})
})

it('la mémoire se lit mise en page, et s’écrit seulement après « Modifier »', async () => {
  link.act = (async (topic: string, action: string, data: unknown) => (link.acts.push({ topic, action, data } as any), action === 'memoire' ? { text: '# Mémoire\n\n## Décisions\n\n- Bleu' } : { ok: true })) as any
  const F = bloc.Full!
  render(<F id="crm" />)
  await act(async () => (link.emit('projets:etat', etat), link.emit('projets:liste:crm', [])))
  expect(screen.getByRole('heading', { name: 'Décisions' })).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Modifier' })))
  fireEvent.change(screen.getByRole('textbox', { name: 'Mémoire du projet' }), { target: { value: 'neuf' } })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' })))
  expect(link.acts.at(-1)).toMatchObject({ action: 'memoire-ecrire', data: { id: 'crm', text: 'neuf' } })
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('déplacer, la dernière phrase lisible, et une planète stable par projet', () => {
  expect(deplacer(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a'])
  expect(deplacer(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
  expect(phrase(['Il reste **un** test.', '→ npm test', '✓ cd /x'])).toBe('Il reste un test.')
  expect(phrase(['→ npm test'])).toBeUndefined()
  expect(pixels('crm')).toEqual(pixels('crm'))
  expect(pixels('crm')).not.toEqual(pixels('orbite'))
})

it('la barre : chaque session ouverte à un toucher, partout, sans bouger selon son état', () => {
  const B = bloc.Barre!
  render(<B />)
  expect(screen.queryByRole('navigation')).toBeNull()
  act(() => {
    link.emit('projets:etat', etat)
    link.emit('claude:sessions', [session('x', 'menu'), session('claude-crm')])
    link.emit('terminal:sessions', [{ name: 'claude-crm', hidden: false }, { name: 'serveur', hidden: false }, { name: 'cache', hidden: true }])
  })
  const liens = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'))
  expect(liens()).toEqual(['#/s/claude/claude-crm', '#/s/claude/x', '#/s/term/serveur'])
  expect(screen.getByRole('link', { name: 'Factures en double, CRM, Au repos' })).toBeTruthy()
  act(() => link.emit('claude:sessions', [session('claude-crm', 'menu'), session('x')]))
  expect(liens()).toEqual(['#/s/claude/claude-crm', '#/s/claude/x', '#/s/term/serveur'])
  act(() => {
    fireEvent.keyDown(document.body, { code: 'Digit2', key: '2', ctrlKey: true })
    window.dispatchEvent(new Event('hashchange'))
  })
  expect(location.hash).toBe('#/s/claude/x')
  expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('#/s/claude/x')
})

it('« Commencer » réunit projet, Claude et terminal ; le bloc terminal ne répète pas ses boutons', async () => {
  const [P, T] = [bloc.Card!, terminal.Card!]
  render(<><P /><T /></>)
  act(() => (link.emit('projets:etat', etat), link.emit('claude:sessions', []), link.emit('terminal:sessions', [])))
  const c = within(screen.getByRole('group', { name: 'Commencer' }))
  expect(c.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Nouveau projet', 'Nouveau Claude', 'Terminal'])
  expect(screen.getAllByRole('button', { name: 'Nouveau Claude' })).toHaveLength(1)
  fireEvent.click(c.getByRole('button', { name: 'Nouveau Claude' }))
  expect(screen.getByRole('form', { name: 'Nouveau Claude' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  fireEvent.click(screen.getByRole('button', { name: 'Nouveau projet' }))
  expect(screen.getByRole('form', { name: 'Nouveau projet' })).toBeTruthy()
})

it('la barre : le X enlève l’onglet sans fermer la session ; la rouvrir le remet', async () => {
  const B = bloc.Barre!
  render(<B />)
  act(() => (link.emit('projets:etat', etat), link.emit('claude:sessions', [session('claude-crm'), session('x')])))
  const va = (h: string) => act(() => ((location.hash = h), void window.dispatchEvent(new Event('hashchange'))))
  va('#/s/claude/claude-crm')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Enlever Factures en double de la barre' })))
  expect(location.hash).toBe('#/')
  expect(link.acts).toEqual([{ topic: 'projets', action: 'cacher', data: { cle: 'claude-crm' } }])
  await act(async () => window.dispatchEvent(new Event('hashchange')))
  await act(async () => link.emit('projets:etat', { ...etat, caches: ['claude-crm'] }))
  expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['#/s/claude/x'])
  expect(link.acts).toHaveLength(1)
  va('#/s/claude/claude-crm')
  expect(link.acts.at(-1)).toEqual({ topic: 'projets', action: 'montrer', data: { cle: 'claude-crm' } })
})
