import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc, { type Etat, type Histoire } from '../index.tsx'
import { axe, charge, debit, environ, heure, indiceDebut, paire } from '../format.ts'

const G = 1024 ** 3
const NBSP = /[  ]/g
const txt = (el: Element | null) => (el?.textContent ?? '').replace(NBSP, ' ')

let link: FakeLink
beforeEach(() => setLink((link = new FakeLink())))
afterEach(() => {
  cleanup()
  setLink(null)
})

// 20 déc. 2026, 22 h 20 UTC = 17 h 20 au Québec
const T = Date.UTC(2026, 11, 20, 22, 20)
const etat = (o: Partial<Etat> = {}): Etat => ({
  coeurs: 12,
  seuil: 8,
  bootAt: Date.now() - (17 * 60 + 51) * 60_000 - 30_000,
  charge: [10.3, 6.52, 7.44],
  eleveDepuis: T,
  habituel: 2,
  memoire: { total: 31.2 * G, utilise: 9.2 * G },
  disques: [
    { point: '/', taille: 466.4 * G, utilise: 301 * G, libre: 135 * G },
    { point: '/mnt/nas', taille: 43 * 1024 * G, utilise: 26 * 1024 * G, libre: 17 * 1024 * G },
  ],
  reseau: [
    { nom: 'eno1', rx: 1.2 * 1024 * 1024, tx: 300 * 1024 },
    { nom: 'tailscale0', rx: 0, tx: 0 },
  ],
  ...o,
})

describe('format', () => {
  it('nombres à la québécoise', () => {
    expect(charge(10.3)).toBe('10,30')
    expect(environ(2)).toBe('2')
    expect(environ(1.84)).toBe('1,8')
    expect(paire(9.2 * G, 31.2 * G)).toBe('9,2 / 31 Go')
    expect(paire(301 * G, 466.4 * G)).toBe('301 / 466 Go')
    expect(paire(8.7 * 1024 * G, 14.4 * 1024 * G).replace(NBSP, ' ')).toBe('8,7 / 14 To')
    expect(debit(1.2 * 1024 * 1024)).toBe('1,2 Mo/s')
    expect(debit(300 * 1024)).toBe('300 Ko/s')
    expect(debit(0)).toBe('0 o/s')
  })

  it('heures du Québec', () => {
    expect(heure(T)).toBe('17 h 20')
    // de hier 17 h 20 à aujourd'hui 17 h 20 : repères aux heures rondes
    expect(axe(T - 86_400_000, T)).toEqual(['hier 17 h', '23 h', '5 h', '11 h', 'maint.'])
    expect(axe(Date.UTC(2026, 11, 20, 5, 0), Date.UTC(2026, 11, 21, 5, 0))).toEqual(['hier minuit', '6 h', 'midi', '18 h', 'maint.'])
  })

  it('place le début de l’épisode dans la série', () => {
    expect(indiceDebut(null, 0, 10, 144)).toBeUndefined()
    expect(indiceDebut(500, 0, 10, 144)).toBe(50)
    expect(indiceDebut(-500, 0, 10, 144)).toBe(0)
    expect(indiceDebut(99_999, 0, 10, 144)).toBe(144)
  })
})

describe('bloc serveur (web)', () => {
  it('se déclare dans la colonne Serveur, avec une vue pleine page', () => {
    expect(bloc).toMatchObject({ name: 'serveur', place: 'serveur', sessionKind: 'serveur' })
    expect(bloc.tab).toBeUndefined()
  })

  it('la carte attend les mesures, puis montre la charge, la marée et les faits', () => {
    const Card = bloc.Card!
    const { container } = render(<Card />)
    expect(screen.getByText(/En attente des mesures/)).toBeTruthy()
    expect(link.subscribed.has('serveur:etat')).toBe(true)
    expect(link.subscribed.has('serveur:histoire')).toBe(true)
    act(() => {
      link.emit('serveur:histoire', { debut: T - 86_400_000, pas: 600_000, l: Array(144).fill(2) } satisfies Histoire)
      link.emit('serveur:etat', etat())
    })
    const big = screen.getByText('10,30')
    expect(big.className).toBe('big warn')
    expect(screen.getByText('charge (1 min)')).toBeTruthy()
    expect(txt(container.querySelector('.hint'))).toBe("Élevée depuis 17 h 20, d'habitude autour de 2.")
    expect(screen.getByRole('img', { name: /Charge du serveur sur 24 heures/ })).toBeTruthy()
    const facts = txt(container.querySelector('.facts'))
    expect(facts).toContain('Mémoire')
    expect(facts).toContain('9,2 / 31 Go')
    expect(facts).toContain('301 / 466 Go')
    // Comme la maquette : Mémoire, Disque (puis Conteneurs, Sauvegarde) ; réseau et « en ligne » sont dans la vue pleine page.
    expect(facts).not.toContain('Réseau')
    expect(container.querySelector('.axis')?.children.length).toBe(5)
    expect(container.querySelector('a.plink')?.getAttribute('href')).toBe('#/s/serveur/charge')
  })

  it('charge calme : pas de jaune', () => {
    const Card = bloc.Card!
    const { container } = render(<Card />)
    act(() => link.emit('serveur:etat', etat({ charge: [1.5, 2, 2], eleveDepuis: null, habituel: 1.84 })))
    expect(screen.getByText('1,50').className).toBe('big')
    expect(txt(container.querySelector('.hint'))).toBe("Calme, d'habitude autour de 1,8.")
    expect(container.querySelector('.warn')).toBeNull()
  })

  it('disque presque plein en rouge (panne à venir)', () => {
    const Card = bloc.Card!
    const { container } = render(<Card />)
    act(() => link.emit('serveur:etat', etat({ disques: [{ point: '/', taille: 100 * G, utilise: 95 * G, libre: 5 * G }] })))
    expect(txt(container.querySelector('.v.bad'))).toBe('95 / 100 Go')
    expect(container.querySelector('canvas.meter.bad')).toBeTruthy()
  })

  it('Conteneurs et Sauvegarde (maquette) : lus des blocs docker et sauvegardes, s’ils sont là', () => {
    const Card = bloc.Card!
    const { container } = render(<Card />)
    act(() => link.emit('serveur:etat', etat()))
    expect(txt(container.querySelector('.facts'))).not.toContain('Conteneurs')
    const c = (etat: string) => ({ etat })
    act(() => {
      link.emit('docker:etat', { ok: true, projets: [{ conteneurs: [c('marche'), c('marche'), c('plante')] }, { conteneurs: [c('boucle'), c('arrete')] }] })
      link.emit('sauvegardes:etat', {
        maj: T,
        sans: [],
        planifierHref: '#/',
        sources: [
          { id: 'crm-base', titre: 'CRM · base de données', statut: 'ok', derniereReussite: new Date(Date.now() - 86_400_000).setUTCHours(7, 30, 0, 0), lignes: [], jours: [] },
        ],
      })
    })
    const facts = txt(container.querySelector('.facts'))
    expect(facts).toContain('2 en marche · 2 plantés')
    expect(container.querySelector('.facts .v .bad')?.textContent).toBe('2 plantés')
    expect(facts).toMatch(/CRM (auj\.|hier) 0[23]:30 ✓/)
    expect(container.querySelector('.facts a[href="#/s/sauvegardes/nas"]')).toBeTruthy()
  })

  it('la vue pleine page montre 1/5/15, chaque partition et chaque interface', () => {
    const Full = bloc.Full!
    const { container } = render(<Full id="charge" />)
    act(() => link.emit('serveur:etat', etat()))
    for (const x of ['10,30', '6,52', '7,44', '/', '/mnt/nas', 'eno1', 'tailscale0']) expect(screen.getByText(x)).toBeTruthy()
    expect(txt(container)).toContain('26 / 43 To')
    expect(screen.getByText('6,52').className).toBe('big')
    expect(screen.getByText('10,30').className).toBe('big warn')
  })

  it('une commande ⌘K ouvre la vue pleine page', () => {
    expect(bloc.commands?.map((c) => c.label)).toEqual(['Serveur : la charge en grand'])
  })
})
