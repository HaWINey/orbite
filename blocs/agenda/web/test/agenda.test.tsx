import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { instant, jourDe, plus } from '../../temps.ts'
import type { Etat } from '../../types.ts'
import bloc from '../index.tsx'
import { comprendre } from '../Saisie.tsx'
import { colonnes, items, nouvel, type Item } from '../outils.ts'

const auj = jourDe(Date.now()), demain = plus(auj, 1)
const etat = (p: Partial<Etat> = {}): Etat => ({
  evenements: [nouvel({ id: 'e1', titre: 'Dentiste', debut: `${demain}T14:00`, fin: `${demain}T15:00`, lieu: 'Clinique' })],
  taches: [{ id: 't1', titre: 'Payer Hydro', duree: 30, cree: 0 }],
  travail: [
    { type: 'leadRdv', id: 'L1', titre: 'Client Test', quoi: 'Visite', debut: instant(`${demain}T09:00`), fin: instant(`${demain}T10:00`), journee: false, mien: true, modifiable: true, telephone: '4185550100', fiche: '/leads/L1' },
    { type: 'leadRdv', id: 'L2', titre: 'Pas à moi', quoi: 'Visite', debut: instant(`${demain}T09:00`), fin: instant(`${demain}T10:00`), journee: false, mien: false, modifiable: true },
  ],
  chantiers: [], tachesCrm: [{ id: 'c1', titre: 'Rappeler Julie' } as Etat['tachesCrm'][number]],
  places: { t1: { debut: instant(`${demain}T11:00`), fin: instant(`${demain}T11:30`) } } as Etat['places'],
  departs: [], conflits: [], synchro: { active: true, lu: Date.now(), erreur: null, attente: 0 },
  de: instant(plus(auj, -40)), a: instant(plus(auj, 90)), crm: 'https://crm.test', ...p,
})
let link: FakeLink
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
  link.emit('agenda:etat', etat())
  // jsdom n'a pas les fenêtres modales
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', '') }
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.restoreAllMocks()
})
// jsdom n'a pas PointerEvent : un événement de souris du même nom porte les coordonnées.
const pointeur = (el: Element, type: string, clientY: number) =>
  fireEvent(el, Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY }), { pointerId: 1, pointerType: 'mouse' }))
const glisser = (el: Element, dy: number) => (pointeur(el, 'pointerdown', 10), pointeur(el, 'pointermove', 10 + dy), pointeur(el, 'pointerup', 10 + dy))
const Full = bloc.Full!, Card = bloc.Card!

describe('la phrase', () => {
  it('dit ce qu’elle va enregistrer', () => {
    const now = instant('2026-12-22T10:00')
    expect(comprendre('dentiste mercredi 14h', now)).toMatchObject({ evenement: { titre: 'Dentiste', debut: '2026-12-23T14:00' }, dit: expect.stringMatching(/^demain, 14 h à 15 h .*privé$/) })
    expect(comprendre('   ', now)).toBeNull()
  })
  it('Entrée l’enregistre et vide le champ ; une erreur se voit et garde le texte', async () => {
    render(<Card />)
    const champ = screen.getByLabelText('Ajouter à l’agenda') as HTMLInputElement
    fireEvent.change(champ, { target: { value: 'hockey demain 20h' } })
    fireEvent.submit(champ.form!)
    await waitFor(() => expect(champ.value).toBe(''))
    expect(link.acts.at(-1)).toMatchObject({ topic: 'agenda', action: 'enregistrer', data: { evenement: { titre: 'Hockey', debut: `${demain}T20:00` } } })
    link.respond = () => { throw new Error('non') }
    fireEvent.change(champ, { target: { value: 'souper demain 18h' } })
    fireEvent.submit(champ.form!)
    expect((await screen.findByRole('alert')).textContent).toContain('non')
    expect(champ.value).toBe('souper demain 18h')
  })
})

describe('les vues', () => {
  it('le jour : mes choses, pas celles des autres sauf « Toute l’équipe »', () => {
    render(<Full id={`jour~${demain}`} />)
    expect(screen.getAllByText('Client Test').length).toBeGreaterThan(0)
    expect(screen.queryByText('Pas à moi')).toBeNull()
    fireEvent.click(screen.getByText('Toute l’équipe'))
    expect(screen.getAllByText('Pas à moi').length).toBeGreaterThan(0)
  })
  it('la semaine et le mois s’affichent', () => {
    const { unmount } = render(<Full id={`semaine~${demain}`} />)
    expect(screen.getByLabelText('14 h à 15 h, Dentiste')).toBeTruthy()
    unmount()
    render(<Full id={`mois~${demain}`} />)
    expect(screen.getAllByTitle('Dentiste')).toHaveLength(1)
  })
  it('un rendez-vous client glissé demande avant de bouger', async () => {
    render(<Full id={`semaine~${demain}`} />)
    const b = screen.getByLabelText('9 h à 10 h, Client Test')
    glisser(b, 48)
    expect(screen.getByText(/Les rappels au client suivront/)).toBeTruthy()
    expect(link.acts).toEqual([])
    fireEvent.click(screen.getByText('Déplacer'))
    await waitFor(() => expect(link.acts[0]).toMatchObject({ action: 'deplacerTravail', data: { id: 'L1', debut: instant(`${demain}T10:00`), fin: instant(`${demain}T11:00`) } }))
  })
  it('mon événement glissé bouge tout de suite, avec « Annuler »', async () => {
    link.respond = () => ({ id: 'e1' })
    render(<Full id={`semaine~${demain}`} />)
    const b = screen.getByLabelText('14 h à 15 h, Dentiste')
    glisser(b, 24)
    fireEvent.click(await screen.findByText('Annuler'))
    expect(link.acts.map((a: any) => a.data.evenement.debut)).toEqual([`${demain}T14:30`, `${demain}T14:00`])
  })
  it('une tâche se coche', async () => {
    render(<Full id="jour" />)
    fireEvent.click(screen.getByLabelText('C’est fait : Payer Hydro'))
    await waitFor(() => expect(link.acts.at(-1)).toMatchObject({ action: 'tacheFaite', data: { id: 't1', fait: true } }))
  })
})

it('deux blocs en même temps se partagent la largeur, le suivant la reprend', () => {
  const i = (cle: string, debut: number, fin: number) => ({ cle, debut, fin }) as Item
  const c = colonnes([i('a', 0, 10), i('b', 5, 15), i('c', 15, 20)])
  expect([c.get('a'), c.get('b'), c.get('c')]).toEqual([{ c: 0, n: 2 }, { c: 1, n: 2 }, { c: 0, n: 1 }])
  expect(items(etat(), instant(demain), instant(plus(demain, 1))).map((x) => x.titre)).toEqual(['Client Test', 'Payer Hydro', 'Dentiste'])
})
