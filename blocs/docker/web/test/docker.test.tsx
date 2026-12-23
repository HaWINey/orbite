import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { FakeWS } from '../../../../web/src/test/fakews.ts'
import type { Conteneur, DockerEtat, Projet } from '../../types.ts'
import { depuis, fmtCpu, fmtMem, heureQc } from '../format.ts'
import { urlLogs } from '../Logs.tsx'
import bloc from '../index.tsx'

let n = 0
const c = (nom: string, o: Partial<Conteneur> = {}): Conteneur => ({ id: (++n).toString(16).padStart(12, 'a'), nom, image: `${nom}:1`, etat: 'marche', liens: [], ...o })
const DEUX_SEMAINES = Date.now() - 15 * 24 * 3600_000

const projets: Projet[] = [
  {
    nom: 'banc-portail',
    compose: false,
    conteneurs: [
      c('banc-portail-app', { etat: 'plante', code: 255, depuis: DEUX_SEMAINES }),
      c('banc-portail-pg', { etat: 'plante', code: 255, depuis: DEUX_SEMAINES }),
    ],
  },
  {
    nom: 'crm',
    compose: true,
    dossier: '/docker/crm',
    conteneurs: [c('crm-app', { liens: [{ port: 3010, url: 'http://monserveur:3010' }] }), c('crm-postgres')],
  },
  { nom: 'immich', compose: true, dossier: '/opt/immich', conteneurs: [c('immich_server', { liens: [{ port: 2283, url: 'http://monserveur:2283' }] })] },
  { nom: '', compose: false, conteneurs: [c('ssd-backup'), c('vieux', { etat: 'fini', code: 0 })] },
]
const etat: DockerEtat = { ok: true, projets, comptes: { marche: 4, plante: 2, fini: 1 } }

let link: FakeLink
const WS0 = globalThis.WebSocket
beforeEach(() => {
  setLink((link = new FakeLink()))
  FakeWS.reset()
  ;(globalThis as any).WebSocket = FakeWS
})
afterEach(() => {
  cleanup()
  setLink(null)
  ;(globalThis as any).WebSocket = WS0
})

describe('bloc docker (web)', () => {
  it('se déclare : colonne Serveur, session « docker », onglet Docker sur le téléphone', () => {
    expect(bloc).toMatchObject({ name: 'docker', place: 'serveur', sessionKind: 'docker', tab: { label: 'Docker', icon: 'box' }, maison: false })
    expect(bloc.commands?.map((x) => x.label)).toContain('Docker : tous les conteneurs')
  })

  it('mises en forme en français', () => {
    expect(fmtCpu(0.4)).toBe('0,4 %')
    expect(fmtCpu(12.3)).toBe('12 %')
    expect(fmtMem(205 * 1024 * 1024)).toBe('205 Mo')
    expect(fmtMem(1.9 * 1024 * 1024 * 1024)).toBe('1,9 Go')
    expect(depuis(DEUX_SEMAINES)).toBe('depuis 2 semaines')
    expect(depuis(Date.now() - 3 * 3600_000)).toBe('depuis 3 h')
    // 15 h 00 UTC = 10 h 00 à Québec (heure normale de l'Est)
    expect(heureQc(Date.parse('2026-12-20T15:00:00Z'))).toBe('10:00:00')
  })

  it('la carte : les comptes et les projets plantés', () => {
    const Card = bloc.Card!
    render(<Card />)
    expect(screen.getByText('En attente de Docker…')).toBeTruthy()
    act(() => link.emit('docker:etat', etat))
    expect(screen.getByLabelText('4 en marche, 2 plantés, 1 finis')).toBeTruthy()
    const row = screen.getByText('banc-portail').closest('a')!
    expect(row.getAttribute('href')).toBe('#/s/docker/banc-portail')
    expect(within(row).getByText('2 conteneurs plantés · code 255 · depuis 2 semaines')).toBeTruthy()
    // la carte ne demande pas les stats (elles coûtent à Docker) : seulement la vue pleine page
    expect(link.subscribed.has('docker:stats')).toBe(false)
  })

  it('la carte : Docker absent', () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() => link.emit('docker:etat', { ok: false, erreur: 'Docker ne répond pas : pas de socket /var/run/docker.sock.' }))
    expect(screen.getByText('Docker ne répond pas : pas de socket /var/run/docker.sock.')).toBeTruthy()
  })

  it('pleine page : « À régler » avec Redémarrer (corail, confirmé dans la page)', async () => {
    const Full = bloc.Full!
    render(<Full id="tous" />)
    act(() => link.emit('docker:etat', etat))
    const btn = screen.getByRole('button', { name: 'Redémarrer' })
    expect(btn.className).toContain('primary')
    fireEvent.click(btn)
    expect(link.acts).toEqual([])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui' })))
    expect(link.acts).toEqual([{ topic: 'docker', action: 'relancer', data: { ids: projets[0].conteneurs.map((x) => x.id) } }])
  })

  it('pleine page : un projet s’ouvre, montre CPU et mémoire, et ses actions', async () => {
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('docker:etat', etat))
    expect(link.subscribed.has('docker:stats')).toBe(true)
    act(() => link.emit('docker:stats', { [projets[1].conteneurs[0].id]: { cpu: 0.4, mem: 205 * 1024 * 1024 } }))
    expect(screen.queryByText('crm-app')).toBeNull()
    fireEvent.click(screen.getByText('crm').closest('button')!)
    expect(screen.getByText('crm-app')).toBeTruthy()
    expect(screen.getByText('0,4 % · 205 Mo')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Ouvrir ↗' }).getAttribute('href')).toBe('http://monserveur:3010')
    // arrêter un projet demande une confirmation, puis passe par l'action « projet »
    fireEvent.click(screen.getByRole('button', { name: 'Arrêter' }))
    expect(link.acts).toEqual([])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui' })))
    expect(link.acts).toEqual([{ topic: 'docker', action: 'projet', data: { projet: 'crm', verbe: 'arreter' } }])
  })

  it('#/s/docker/<projet> ouvre ce projet directement', () => {
    const Full = bloc.Full!
    render(<Full id="immich" />)
    act(() => link.emit('docker:etat', etat))
    expect(screen.getByText('immich_server')).toBeTruthy()
    expect(screen.queryByText('crm-app')).toBeNull()
  })

  it('la recherche filtre projets et conteneurs', () => {
    const Full = bloc.Full!
    render(<Full id="tous" />)
    act(() => link.emit('docker:etat', etat))
    fireEvent.change(screen.getByLabelText('Chercher un conteneur ou un projet'), { target: { value: 'postgres' } })
    expect(screen.getByText('crm-postgres')).toBeTruthy()
    expect(screen.queryByText('crm-app')).toBeNull()
    expect(screen.queryByText('immich')).toBeNull()
    fireEvent.change(screen.getByLabelText('Chercher un conteneur ou un projet'), { target: { value: 'zzz' } })
    expect(screen.getByText('Rien ne correspond à « zzz ».')).toBeTruthy()
  })

  it('un conteneur : actions et logs en direct par WebSocket', async () => {
    const Full = bloc.Full!
    render(<Full id="crm" />)
    act(() => link.emit('docker:etat', etat))
    fireEvent.click(screen.getByText('crm-postgres'))
    const panneau = screen.getByLabelText('Conteneur crm-postgres')
    const ws = FakeWS.last()
    expect(ws.url).toBe(urlLogs(projets[1].conteneurs[1].id))
    expect(ws.url).toMatch(/^ws:\/\/[^/]+\/b\/docker\/logs\/a+\d\?tail=300$/)
    act(() => {
      ws.open()
      ws.server({ t: 'debut', nom: 'crm-postgres', etat: 'marche' })
      ws.server({ t: 'l', l: [[0, Date.parse('2026-12-20T15:00:00Z'), 'database system is ready'], [1, 0, 'WARNING: x']] })
    })
    expect(within(panneau).getByText('en direct')).toBeTruthy()
    expect(within(panneau).getByText('database system is ready')).toBeTruthy()
    expect(within(panneau).getByText('10:00:00')).toBeTruthy()
    expect(within(panneau).getByText('WARNING: x').closest('span')!.className).toBe('err')
    act(() => ws.server({ t: 'fin' }))
    expect(within(panneau).getByText('fin des logs')).toBeTruthy()
    // redémarrer le conteneur : confirmation dans la page
    fireEvent.click(within(panneau).getByRole('button', { name: 'Redémarrer' }))
    await act(async () => fireEvent.click(within(panneau).getByRole('button', { name: 'Oui' })))
    expect(link.acts).toEqual([{ topic: 'docker', action: 'conteneur', data: { id: projets[1].conteneurs[1].id, verbe: 'redemarrer' } }])
    // fermer le panneau ferme le WebSocket
    fireEvent.click(within(panneau).getByRole('button', { name: 'Fermer' }))
    expect(ws.readyState).toBe(3)
  })

  it('un conteneur planté : Démarrer en corail, sans confirmation (rien ne s’arrête)', async () => {
    const Full = bloc.Full!
    render(<Full id="banc-portail" />)
    act(() => link.emit('docker:etat', etat))
    fireEvent.click(screen.getByText('banc-portail-app'))
    const panneau = screen.getByLabelText('Conteneur banc-portail-app')
    const btn = within(panneau).getByRole('button', { name: 'Démarrer' })
    expect(btn.className).toContain('primary')
    await act(async () => fireEvent.click(btn))
    expect(link.acts).toEqual([{ topic: 'docker', action: 'conteneur', data: { id: projets[0].conteneurs[0].id, verbe: 'demarrer' } }])
  })
})
