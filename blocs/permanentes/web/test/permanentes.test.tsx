import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'

let link: FakeLink
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
})
afterEach(() => {
  cleanup()
  setLink(null)
})

const now = Date.now()
const ETAT = {
  at: now,
  up: 5,
  total: 6,
  items: [
    { id: 'tmux:claude', kind: 'tmux', name: 'claude', state: 'ok', detail: 'en marche', since: now - 3 * 3600_000, restart: true, source: '@reboot tmux …' },
    { id: 'worker:crm-worker', kind: 'worker', name: 'crm-worker', state: 'ok', detail: 'vu récemment', seenAt: now - 60_000, period: 2, restart: false, source: '/home/alex/crm-worker.log' },
    { id: 'worker:robot-musique', kind: 'worker', name: 'robot-musique', state: 'warn', detail: 'en retard', seenAt: now - 7 * 60_000, period: 2, restart: false },
    { id: 'container:plex', kind: 'container', name: 'plex', state: 'bad', detail: 'arrêté (code 137)', restart: true },
    { id: 'container:jellyfin', kind: 'container', name: 'jellyfin', state: 'ok', detail: 'en marche · en santé', since: now - 86400_000, restart: true },
    { id: 'service:mon-api', kind: 'service', name: 'mon-api', state: 'unknown', detail: 'systemd ne répond pas', restart: true },
  ],
}

describe('bloc permanentes (web)', () => {
  it('se pose dans « En cours » et ouvre une vue pleine page', () => {
    expect(bloc).toMatchObject({ name: 'permanentes', place: 'encours', sessionKind: 'permanentes' })
    expect(bloc.commands?.length).toBeGreaterThan(0)
  })

  it('la carte montre « Permanentes N/N » et une pastille par permanente, celles qui vont mal d’abord', () => {
    const Card = bloc.Card!
    const { container } = render(<Card />)
    expect(link.subscribed.has('permanentes:etat')).toBe(true)
    act(() => link.emit('permanentes:etat', ETAT))
    expect(screen.getByText('Permanentes 5/6')).toBeTruthy()
    const chips = [...container.querySelectorAll('.chip')].map((c) => [c.textContent, c.querySelector('.dot')?.className])
    expect(chips).toEqual([
      ['plex', 'dot bad'],
      ['robot-musique', 'dot warn'],
      ['claude', 'dot ok'],
      ['crm-worker', 'dot ok'],
      ['jellyfin', 'dot ok'],
      ['mon-api', 'dot idle'],
    ])
    const plex = screen.getByRole('link', { name: /plex : arrêté \(code 137\)/ })
    expect(plex.getAttribute('href')).toBe('#/s/permanentes/plex')
  })

  it('la carte attend le serveur sans planter', () => {
    const Card = bloc.Card!
    render(<Card />)
    expect(screen.getByText('Permanentes …')).toBeTruthy()
  })

  it('la vue pleine page groupe par sorte, dit « vu il y a N min » et propose de redémarrer avec confirmation', async () => {
    const Full = bloc.Full!
    render(<Full id="permanentes" />)
    act(() => link.emit('permanentes:etat', ETAT))
    expect(screen.getByRole('region', { name: 'Sessions tmux' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Watchdogs et workers' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Conteneurs' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Services' })).toBeTruthy()
    expect(screen.getByText(/vu il y a 1 min · toutes les 2 min/)).toBeTruthy()
    expect(screen.getByText(/en retard · vu il y a 7 min/)).toBeTruthy()
    expect(screen.getByText(/en marche · depuis 3 h 00/)).toBeTruthy()

    // un worker ne se redémarre pas
    const workers = screen.getByRole('region', { name: 'Watchdogs et workers' })
    expect(within(workers).queryByRole('button', { name: 'Redémarrer' })).toBeNull()

    const conteneurs = screen.getByRole('region', { name: 'Conteneurs' })
    fireEvent.click(within(conteneurs).getAllByRole('button', { name: 'Redémarrer' })[0])
    expect(link.acts).toEqual([])
    expect(screen.getByText('Redémarrer plex ?')).toBeTruthy()
    link.respond = () => ({ message: 'plex redémarré.' })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui' })))
    expect(link.acts).toEqual([{ topic: 'permanentes', action: 'redemarrer', data: { id: 'container:plex' } }])
  })

  it('montre l’erreur du serveur sous le bouton', async () => {
    const Full = bloc.Full!
    render(<Full id="permanentes" />)
    act(() => link.emit('permanentes:etat', ETAT))
    link.respond = () => {
      throw new Error('La session claude tourne déjà : je n’y touche pas.')
    }
    const tmux = screen.getByRole('region', { name: 'Sessions tmux' })
    fireEvent.click(within(tmux).getByRole('button', { name: 'Redémarrer' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui' })))
    expect(screen.getByRole('alert').textContent).toContain('tourne déjà')
  })

  it('« Vérifier maintenant » relance une sonde', async () => {
    const Full = bloc.Full!
    render(<Full id="permanentes" />)
    act(() => link.emit('permanentes:etat', ETAT))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Vérifier maintenant' })))
    expect(link.acts).toEqual([{ topic: 'permanentes', action: 'actualiser', data: undefined }])
  })

  it('met en avant la permanente ouverte depuis une alerte', () => {
    const Full = bloc.Full!
    const { container } = render(<Full id="plex" />)
    act(() => link.emit('permanentes:etat', ETAT))
    expect(container.querySelector('[data-focus="true"]')?.textContent).toContain('plex')
  })

  it('sans rien à suivre, la vue le dit simplement', () => {
    const Full = bloc.Full!
    render(<Full id="permanentes" />)
    act(() => link.emit('permanentes:etat', { at: now, up: 0, total: 0, items: [] }))
    expect(screen.getByText(/Rien à surveiller/)).toBeTruthy()
  })
})
