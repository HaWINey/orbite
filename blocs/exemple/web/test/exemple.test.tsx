import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

describe('bloc exemple (web)', () => {
  it('se déclare pour la colonne Serveur, avec une session pleine page', () => {
    expect(bloc).toMatchObject({ name: 'exemple', place: 'serveur', sessionKind: 'exemple' })
  })

  it('la carte affiche le compteur publié par le serveur, en direct', () => {
    const Card = bloc.Card!
    render(<Card />)
    expect(link.subscribed.has('exemple:compteur')).toBe(true)
    act(() => link.emit('exemple:compteur', { n: 1234 }))
    expect(screen.getByText('1 234')).toBeTruthy()
    act(() => link.emit('exemple:compteur', { n: 1235 }))
    expect(screen.getByText('1 235')).toBeTruthy()
  })

  it('« Me le signaler » envoie l’action signaler', async () => {
    const Card = bloc.Card!
    render(<Card />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Me le signaler' })))
    expect(link.acts).toEqual([{ topic: 'exemple', action: 'signaler', data: undefined }])
  })

  it('remettre à zéro demande une confirmation dans la page', async () => {
    const Card = bloc.Card!
    render(<Card />)
    fireEvent.click(screen.getByRole('button', { name: 'Remettre à zéro' }))
    expect(link.acts).toEqual([])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui' })))
    expect(link.acts).toEqual([{ topic: 'exemple', action: 'reset', data: undefined }])
  })

  it('la vue pleine page montre le compteur en grand', () => {
    const Full = bloc.Full!
    render(<Full id="compteur" />)
    act(() => link.emit('exemple:compteur', { n: 7 }))
    expect(screen.getByText('7')).toBeTruthy()
  })
})
