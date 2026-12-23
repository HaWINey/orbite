import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useTrackpad } from '../shell/trackpad.ts'

let recule: ReturnType<typeof vi.spyOn>
let avance: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.useFakeTimers()
  recule = vi.spyOn(history, 'back').mockImplementation(() => {})
  avance = vi.spyOn(history, 'forward').mockImplementation(() => {})
  location.hash = '#/s/note/n1'
  renderHook(() => useTrackpad())
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.innerHTML = ''
})
const roue = (deltaX: number, deltaY = 0, fois = 1, cible: Element = document.body, extra: WheelEventInit = {}) => {
  let e!: WheelEvent
  for (let i = 0; i < fois; i++) cible.dispatchEvent((e = new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true, ...extra })))
  return e
}

it('deux doigts vers la droite : une seule fois en arrière, même avec l’élan', () => {
  expect(roue(-30, 2, 20).defaultPrevented).toBe(true)
  expect(recule).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(200)
  roue(-30, 0, 6)
  expect(recule).toHaveBeenCalledTimes(2)
})
it('un terminal qui avale la molette n’empêche pas de reculer', () => {
  const el = document.createElement('div')
  el.setAttribute('data-keep-esc', '')
  el.addEventListener('wheel', (e) => e.stopPropagation())
  document.body.appendChild(el)
  roue(-50, 0, 5, el)
  expect(recule).toHaveBeenCalledTimes(1)
})
it('vers la gauche : en avant', () => {
  roue(40, 0, 5)
  expect(avance).toHaveBeenCalledTimes(1)
  expect(recule).not.toHaveBeenCalled()
})
it('rien derrière : la Maison', () => {
  roue(-50, 0, 4)
  vi.advanceTimersByTime(400)
  expect(location.hash).toBe('#/')
})
it('défiler, zoomer, ou une petite glissade ne recule pas', () => {
  expect(roue(-20, 60, 20).defaultPrevented).toBe(false)
  vi.advanceTimersByTime(200)
  roue(-50, 0, 5, document.body, { ctrlKey: true })
  vi.advanceTimersByTime(200)
  roue(-30, 0, 2)
  expect(recule).not.toHaveBeenCalled()
})
it('une rangée qui défile encore garde le geste ; rendue au bout, on recule', () => {
  const el = document.createElement('div')
  el.style.overflowX = 'auto'
  Object.defineProperties(el, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } })
  document.body.appendChild(el)
  el.scrollLeft = 200
  roue(-50, 0, 5, el)
  expect(recule).not.toHaveBeenCalled()
  vi.advanceTimersByTime(200)
  el.scrollLeft = 0
  roue(-50, 0, 5, el)
  expect(recule).toHaveBeenCalledTimes(1)
})
