import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmButton } from '../core/ui.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Un vrai navigateur : Entrée sur un bouton qui a le focus = clic. */
const enter = (el: Element) => {
  fireEvent.keyDown(el, { key: 'Enter' })
  fireEvent.click(el)
}

describe('ConfirmButton', () => {
  it('ouverte au clavier, un second Entrée ne confirme pas (le focus est sur « Annuler »)', async () => {
    const onConfirm = vi.fn()
    render(<ConfirmButton confirm="Arrêter crm ?" onConfirm={onConfirm}>Arrêter</ConfirmButton>)
    const trigger = screen.getByRole('button', { name: 'Arrêter' })
    trigger.focus()
    await act(async () => enter(trigger))
    expect(screen.getByRole('group', { name: 'Arrêter crm ?' })).toBeTruthy()
    const focused = document.activeElement as HTMLElement
    expect(focused.textContent).toBe('Annuler')
    await act(async () => enter(focused))
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('après « Annuler », le focus revient au bouton de départ', async () => {
    render(<ConfirmButton confirm="Supprimer ?" onConfirm={() => {}}>Supprimer</ConfirmButton>)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Supprimer' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Annuler' })))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Supprimer' }))
  })

  it('après le délai de 8 s, le focus revient aussi au bouton de départ', async () => {
    vi.useFakeTimers()
    render(<ConfirmButton confirm="Redémarrer ?" onConfirm={() => {}}>Redémarrer</ConfirmButton>)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Redémarrer' })))
    await act(async () => void vi.advanceTimersByTime(8000))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Redémarrer' }))
  })

  it('« Oui » confirme', async () => {
    const onConfirm = vi.fn()
    render(<ConfirmButton confirm="Arrêter ?" onConfirm={onConfirm}>Arrêter</ConfirmButton>)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Arrêter' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui' })))
    expect(onConfirm).toHaveBeenCalledOnce()
  })
})
