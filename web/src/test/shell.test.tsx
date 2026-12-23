import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineBloc, type WebBloc } from '../core/blocs.ts'
import { setLink } from '../core/runtime.ts'
import { FakeLink } from '../core/testing.ts'
import type { AToiEntry, BlocStatus } from '../core/types.ts'
import { navigate } from '../core/route.ts'
import { discover } from '../registry.ts'
import { App } from '../shell/App.tsx'

let link: FakeLink
beforeEach(() => {
  // Le bloc « casse » plante exprès : React le signale dans la console.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  link = new FakeLink()
  setLink(link)
  localStorage.clear()
  location.hash = '#/'
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  setLink(null)
})

const status = (name: string, s: BlocStatus['status'] = 'ok', error?: string): BlocStatus => ({ name, title: name, icon: 'spark', status: s, error, server: true })

const carte = (name: string, place: WebBloc['place'], extra: Partial<WebBloc> = {}) =>
  defineBloc({ name, title: name.toUpperCase(), place, Card: () => <div>carte {name}</div>, ...extra })

const blocs = [
  carte('sessions', 'encours', {
    sessionKind: 'term',
    Full: ({ id }) => <div>plein écran {id}</div>,
    tab: { label: 'Sessions', icon: 'term' },
    commands: [{ label: 'Nouvelle session', run: () => 'ok' }],
  }),
  carte('serveur', 'serveur'),
  carte('notes', 'bas'),
  carte('eteint', 'cote'),
  carte('casse', 'cote', { Card: () => { throw new Error('rendu impossible') } }),
]

const items: AToiEntry[] = [
  { id: 'c:1', bloc: 'c', since: 1, title: 'claude-crm veut lancer les tests', detail: 'npm test', severity: 'ask', href: '#/s/term/claude-crm',
    actions: [{ label: 'Approuver', topic: 'c', action: 'approve', primary: true }, { label: 'Refuser', topic: 'c', action: 'deny' }] },
  { id: 'd:1', bloc: 'd', since: 2, title: 'banc-portail est planté', severity: 'fault',
    actions: [{ label: 'Redémarrer', topic: 'd', action: 'restart', confirm: 'Redémarrer banc-portail ?' }] },
]

function boot() {
  render(<App all={blocs} />)
  act(() => {
    link.emit('core:blocs', [status('sessions'), status('serveur'), status('notes'), status('eteint', 'disabled'), status('casse'), status('boom', 'error', 'kaboom')])
    link.emit('core:host', { name: 'monserveur', user: 'Alex', bootAt: Date.now() - (17 * 60 + 51) * 60_000, dev: false })
  })
}

describe('registre des blocs', () => {
  it('découvre les exports par défaut et trie par ordre puis par nom', () => {
    const b = (name: string, order?: number) => ({ default: defineBloc({ name, title: name, order }) })
    expect(discover({ a: b('zeta', 1), b: b('alpha'), c: {}, d: b('beta', 1) }).map((x) => x.name)).toEqual(['beta', 'zeta', 'alpha'])
  })
  it('defineBloc refuse un nom invalide ou un Full sans sessionKind', () => {
    expect(() => defineBloc({ name: 'Pas Bon', title: 'x' })).toThrow()
    expect(() => defineBloc({ name: 'x', title: 'x', Full: () => null })).toThrow()
  })
})

describe('Maison', () => {
  it('la barre du haut : ORBITE, le serveur et depuis quand il est en ligne', () => {
    boot()
    expect(screen.getByText('monserveur')).toBeTruthy()
    expect(screen.getByText(/en ligne depuis 17 h 51/)).toBeTruthy()
  })

  it('salue par le prénom et range les cartes par place ; un bloc éteint disparaît', () => {
    boot()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^(Bonjour|Bon après-midi|Bonsoir) Alex$/)
    const encours = screen.getByRole('region', { name: 'En cours' })
    expect(within(encours).getByText('carte sessions')).toBeTruthy()
    expect(screen.getByText('carte serveur')).toBeTruthy()
    expect(screen.getByText('carte notes')).toBeTruthy()
    expect(screen.queryByText('carte eteint')).toBeNull()
  })

  it('un bloc en erreur est montré, les autres restent', () => {
    boot()
    expect(screen.getByText(/Ce bloc a planté au démarrage : kaboom/)).toBeTruthy()
    expect(screen.getByText(/Le bloc CASSE a planté à l'affichage : rendu impossible/)).toBeTruthy()
    expect(screen.getByText('carte notes')).toBeTruthy()
  })

  it('« À toi » vide : rien ne t’attend', () => {
    boot()
    act(() => link.emit('core:atoi', []))
    expect(screen.getByText(/Rien ne t'attend/)).toBeTruthy()
  })

  it('« À toi » : les éléments, le bouton corail agit, la confirmation est dans la page', async () => {
    boot()
    act(() => link.emit('core:atoi', items))
    const desk = document.querySelector('.hero .atoi') as HTMLElement
    expect(within(desk).getByText('2')).toBeTruthy()
    const approve = within(desk).getByRole('button', { name: 'Approuver' })
    expect(approve.className).toContain('primary')
    await act(async () => fireEvent.click(approve))
    expect(link.acts).toEqual([{ topic: 'c', action: 'approve', data: undefined }])
    fireEvent.click(within(desk).getByRole('button', { name: 'Redémarrer' }))
    expect(link.acts).toHaveLength(1)
    expect(within(desk).getByText('Redémarrer banc-portail ?')).toBeTruthy()
    await act(async () => fireEvent.click(within(desk).getByRole('button', { name: 'Oui' })))
    expect(link.acts.at(-1)).toEqual({ topic: 'd', action: 'restart', data: undefined })
  })

  it('une action refusée par le serveur affiche son erreur', async () => {
    link.respond = () => {
      throw new Error('Docker ne répond pas')
    }
    boot()
    act(() => link.emit('core:atoi', items))
    const desk = document.querySelector('.hero .atoi') as HTMLElement
    await act(async () => fireEvent.click(within(desk).getByRole('button', { name: 'Approuver' })))
    expect(within(desk).getByRole('alert').textContent).toBe('Docker ne répond pas')
  })

  it('« Ouvrir » mène à la session', () => {
    boot()
    act(() => link.emit('core:atoi', items))
    const desk = document.querySelector('.hero .atoi') as HTMLElement
    fireEvent.click(within(desk).getByRole('button', { name: 'Ouvrir' }))
    expect(location.hash).toBe('#/s/term/claude-crm')
  })

  it('indique la reconnexion quand le lien coupe', async () => {
    boot()
    act(() => link.setStatus('reconnecting'))
    expect(await screen.findByText('reconnexion…', {}, { timeout: 2000 })).toBeTruthy()
  })
})

describe('Session', () => {
  it('#/s/<kind>/<id> rend le Full du bloc, avec « N autres choses à toi »', async () => {
    boot()
    act(() => link.emit('core:atoi', items))
    await act(async () => {
      location.hash = '#/s/term/crm-dev'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(screen.getByText('plein écran crm-dev')).toBeTruthy()
    expect(document.querySelector('.top .back')!.textContent).toBe('Maison')
    expect(document.querySelector('.others .n')!.textContent).toBe('2')
  })

  it('Échap revient à la Maison, sauf dans un champ', async () => {
    boot()
    await act(async () => {
      location.hash = '#/s/term/x'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    const input = document.createElement('input')
    document.body.appendChild(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(location.hash).toBe('#/s/term/x')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(location.hash).toBe('#/')
    input.remove()
  })

  it('une session sans bloc correspondant le dit simplement', async () => {
    boot()
    await act(async () => {
      location.hash = '#/s/inconnu/x'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(screen.getByText(/Cette session n'existe pas/)).toBeTruthy()
  })
})

describe('Téléphone et palette', () => {
  it('les onglets du bas : Maison, les blocs qui déclarent tab, Chercher', () => {
    boot()
    const nav = screen.getByRole('navigation', { name: 'Onglets' })
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Maison', 'Sessions', 'Chercher'])
  })

  it('⌘K ouvre la palette ; on filtre sans accents ; Entrée lance la commande', async () => {
    boot()
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const input = screen.getByRole('textbox', { name: 'Commande' })
    fireEvent.change(input, { target: { value: 'nouvelle sess' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Nouvelle session'])
    fireEvent.change(input, { target: { value: 'crepuscule' } })
    expect(screen.getByText('Moment : figer crépuscule')).toBeTruthy()
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.documentElement.dataset.phase).toBe('crepuscule')
    localStorage.clear()
  })

  it('commandes dynamiques : relues à chaque ouverture ; un bloc qui plante ne casse pas la palette', async () => {
    let names = ['crm-dev']
    const dyn = [
      defineBloc({ name: 'dyn', title: 'Dyn', dynamicCommands: () => names.map((n) => ({ label: `Ouvrir ${n}`, run: () => navigate(`#/s/term/${n}`) })) }),
      defineBloc({ name: 'boum', title: 'Boum', dynamicCommands: () => { throw new Error('boum') } }),
    ]
    render(<App all={dyn} />)
    act(() => link.emit('core:blocs', [status('dyn'), status('boum')]))
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    fireEvent.change(screen.getByRole('textbox', { name: 'Commande' }), { target: { value: 'ouvrir' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ouvrir crm-dev'])
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    names = ['crm-dev', 'claude-crm']
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const input = screen.getByRole('textbox', { name: 'Commande' })
    fireEvent.change(input, { target: { value: 'claude-crm' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ouvrir claude-crm'])
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
    expect(location.hash).toBe('#/s/term/claude-crm')
  })

  it('commandTopics : la palette s’y abonne tant qu’elle est ouverte et relit les commandes à chaque valeur', () => {
    const b = defineBloc({
      name: 'sess', title: 'Sess', commandTopics: ['sess:list'],
      dynamicCommands: () => ((link.peek('sess:list') as string[] | undefined) ?? []).map((n) => ({ label: `Ouvrir ${n}`, run: () => {} })),
    })
    render(<App all={[b]} />)
    act(() => link.emit('core:blocs', [status('sess')]))
    expect(link.subscribed.has('sess:list')).toBe(false)
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    expect(link.subscribed.has('sess:list')).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'Commande' }), { target: { value: 'ouvrir' } })
    expect(screen.queryAllByRole('option')).toEqual([])
    act(() => link.emit('sess:list', ['crm-dev']))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ouvrir crm-dev'])
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    expect(link.subscribed.has('sess:list')).toBe(false)
  })

  it('Ctrl+K dans un terminal ([data-keep-esc]) reste au terminal : la palette ne s’ouvre pas', () => {
    boot()
    const term = document.createElement('div')
    term.setAttribute('data-keep-esc', '')
    const inner = document.createElement('textarea')
    term.appendChild(inner)
    document.body.appendChild(term)
    const ev = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    act(() => void inner.dispatchEvent(ev))
    expect(screen.queryByRole('textbox', { name: 'Commande' })).toBeNull()
    expect(ev.defaultPrevented).toBe(false)
    act(() => void inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true })))
    expect(screen.getByRole('textbox', { name: 'Commande' })).toBeTruthy()
    term.remove()
  })
})
