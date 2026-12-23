import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { oublierTout } from '../api.ts'
import { bascule, jouer, PleinEcran, suivant } from '../lecteur/index.ts'
import { ecart, enSecondes, GLITCH } from '../lecteur/main.ts'
import { lireEtat, recommencer } from '../lecteur/moteur.ts'
import { FauxAudio, fauxFetch, pistes, souffle } from './lecteur-faux.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] })
  FauxAudio.tous = []
  FauxAudio.casse = () => false
  FauxAudio.refus = null
  vi.stubGlobal('Audio', FauxAudio)
  setLink(new FakeLink())
  localStorage.clear()
  localStorage.setItem('orbite:musique:vue2', 'vinyle')
  oublierTout()
  recommencer()
  fauxFetch(() => ({}))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); setLink(null) })

const son = () => FauxAudio.tous.find((a) => a.src)!
let zone: HTMLElement
async function monter() {
  const { container } = render(<PleinEcran />)
  await act(async () => { jouer(pistes(3), { source: { type: 'liste' } }); await souffle() })
  await act(async () => { vi.advanceTimersByTime(1000); son().avance(60); await souffle() })
  zone = container.querySelector('.musl-prise')!
  zone.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect
  return container
}
/** Le doigt à `tours` tours du départ, sur un cercle de 80 pixels. */
const geste = (type: string, tours = 0) =>
  act(async () => {
    const a = tours * 2 * Math.PI
    zone.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100 + 80 * Math.cos(a), clientY: 100 + 80 * Math.sin(a) }))
    await souffle()
  })
const passe = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it('un tour vaut 1,8 s, par le plus court chemin', () => {
  expect(enSecondes(2 * Math.PI)).toBeCloseTo(1.8)
  expect(ecart(3, -3)).toBeCloseTo(2 * Math.PI - 6)
  expect(ecart(-3, 3)).toBeCloseTo(6 - 2 * Math.PI)
})

it('tient la chanson, la ramène en arrière et repart de là, sans la compter comme une pause', async () => {
  await monter()
  await geste('pointerdown')
  expect(son().paused).toBe(true)
  expect(lireEtat().enLecture).toBe(true)
  for (let i = 1; i <= 20; i++) { await passe(30); await geste('pointermove', -i / 8) } // 2 tours et demi en arrière
  expect(lireEtat().position).toBeLessThan(57)
  await passe(200)
  await geste('pointerup', -2.5)
  expect(son().currentTime).toBeCloseTo(60 - 4.5, 1)
  expect(son().paused).toBe(false)
  expect(lireEtat().enLecture).toBe(true)
})

it('en pause, le disque se déplace mais ne repart pas', async () => {
  await monter()
  await act(async () => { bascule(); await souffle() })
  await geste('pointerdown')
  for (let i = 1; i <= 8; i++) { await passe(30); await geste('pointermove', i / 8) }
  await passe(200)
  await geste('pointerup', 1)
  expect(son().paused).toBe(true)
  expect(son().currentTime).toBeCloseTo(61.8, 1)
  expect(lireEtat().enLecture).toBe(false)
})

it('une tape fait bégayer, puis la chanson continue ; la vue ne change pas', async () => {
  const c = await monter()
  await geste('pointerdown')
  await passe(60)
  await geste('pointerup')
  fireEvent.click(zone)
  expect(c.querySelector('.musl-disque.glitch')).toBeTruthy()
  await passe(1200)
  expect(c.querySelector('.musl-disque.glitch')).toBeNull()
  expect(c.querySelector('.musl-platine')).toBeTruthy()
  expect(son().currentTime).toBeCloseTo(60 + GLITCH, 1)
  expect(son().paused).toBe(false)
})

it('lancé fort en arrière, il continue sur son élan', async () => {
  await monter()
  await geste('pointerdown')
  for (let i = 1; i <= 6; i++) { await passe(16); await geste('pointermove', -i / 8) }
  await geste('pointerup', -0.75)
  const lache = 60 - 0.75 * 1.8
  await passe(3000)
  expect(son().currentTime).toBeLessThan(lache - 0.3)
  expect(son().paused).toBe(false)
})

it('une autre chanson enlève la main', async () => {
  await monter()
  await geste('pointerdown')
  await act(async () => { suivant(); await souffle() })
  await passe(1200)
  expect(lireEtat()).toMatchObject({ index: 1, enLecture: true })
  expect(FauxAudio.tous.some((a) => !a.paused)).toBe(true)
})

it('rattrapé pendant son élan, il reste où il est rendu', async () => {
  await monter()
  await geste('pointerdown')
  for (let i = 1; i <= 6; i++) { await passe(16); await geste('pointermove', -i / 8) }
  await geste('pointerup', -0.75)
  await geste('pointerdown', -0.75)
  await passe(300)
  await geste('pointerup', -0.75)
  expect(son().currentTime).toBeCloseTo(60 - 0.75 * 1.8, 1)
  expect(son().paused).toBe(false)
})
