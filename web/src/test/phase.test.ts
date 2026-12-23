import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { applyPhase, setFrozenPhase, usePhase } from '../core/phase.ts'

afterEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
})

describe('phase', () => {
  it('applyPhase pose data-phase sur <html>', () => {
    applyPhase('crepuscule')
    expect(document.documentElement.dataset.phase).toBe('crepuscule')
  })

  it('usePhase respecte un moment figé (localStorage orbite.phase)', () => {
    localStorage.setItem('orbite.phase', 'aube')
    const { result } = renderHook(() => usePhase())
    expect(result.current).toBe('aube')
    expect(document.documentElement.dataset.phase).toBe('aube')
  })

  it('setFrozenPhase change le moment en direct, null revient à l’heure', () => {
    const { result } = renderHook(() => usePhase(() => new Date('2026-12-21T01:00:00Z')))
    expect(result.current).toBe('soir')
    act(() => setFrozenPhase('matin'))
    expect(result.current).toBe('matin')
    act(() => setFrozenPhase(null))
    expect(result.current).toBe('soir')
  })

  it('?ph= dans l’adresse fige le moment (aperçu, captures)', () => {
    history.replaceState(null, '', '/?ph=nuit')
    const { result } = renderHook(() => usePhase())
    expect(result.current).toBe('nuit')
  })
})
