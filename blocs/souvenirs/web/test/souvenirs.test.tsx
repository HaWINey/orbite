import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { Jour } from '../../types.ts'
import bloc from '../index.tsx'

let link: FakeLink
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const photo = (n: number, date: string, lieu?: string) => ({ id: ID(n), date, ...(lieu ? { lieu } : {}), lien: `http://serveur:2283/photos/${ID(n)}` })

const jour: Jour = {
  etat: 'ok',
  date: '2026-12-20',
  annees: [
    { annee: 2023, ilya: 3, photos: [photo(1, '2023-12-20', 'Gaspé'), photo(2, '2023-12-20')] },
    { annee: 2025, ilya: 1, photos: [photo(3, '2025-12-20', 'Québec')] },
  ],
}

const Card = () => {
  const C = bloc.Card!
  return <C />
}
const shown = () => screen.getByRole('link', { name: /Ouvrir dans Immich/ })

describe('bloc souvenirs (web)', () => {
  it('se déclare sur la Maison, avec une vue pleine page', () => {
    expect(bloc).toMatchObject({ name: 'souvenirs', title: 'Souvenirs', sessionKind: 'souvenirs' })
    expect(bloc.place).toBe('cote')
  })

  it('s’abonne aux souvenirs du jour et attend sans planter', () => {
    render(<Card />)
    expect(link.subscribed.has('souvenirs:jour')).toBe(true)
    expect(screen.getByRole('region', { name: 'Souvenirs' })).toBeTruthy()
  })

  it('sans clé : explique, discrètement, comment ajouter la clé d’API', () => {
    render(<Card />)
    act(() => link.emit('souvenirs:jour', { etat: 'sans-cle' }))
    expect(screen.getByText('Ajoute une clé d’API Immich')).toBeTruthy()
    const steps = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(steps).toHaveLength(3)
    expect(steps[0]).toContain('Clés d’API')
    expect(steps[1]).toContain('~/.config/orbite/config.json')
    expect(steps[1]).toContain('"apiKey"')
    expect(steps[2]).toContain('systemctl --user restart orbite')
    expect(screen.queryByRole('button', { name: /./ })?.className ?? '').not.toContain('primary')
  })

  it('un jour sans souvenir : une carte discrète, pas un vide', () => {
    render(<Card />)
    act(() => link.emit('souvenirs:jour', { etat: 'vide', date: '2026-12-20' }))
    expect(screen.getByText(/Aucun souvenir un 20 décembre/)).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('Immich en erreur : le message du serveur', () => {
    render(<Card />)
    act(() => link.emit('souvenirs:jour', { etat: 'erreur', date: '2026-12-20', message: 'Immich ne répond pas (http://127.0.0.1:2283).' }))
    expect(screen.getByText('Immich ne répond pas (http://127.0.0.1:2283).')).toBeTruthy()
  })

  it('montre la photo la plus récente avec « IL Y A N ANS », la date en police pixel et le lieu', () => {
    render(<Card />)
    act(() => link.emit('souvenirs:jour', jour))
    expect(screen.getByRole('region', { name: 'SOUVENIRS · IL Y A 1 AN' })).toBeTruthy()
    const a = shown()
    expect(a.getAttribute('href')).toBe(`http://serveur:2283/photos/${ID(3)}`)
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toContain('noopener')
    const img = a.querySelector('img')!
    expect(img.getAttribute('src')).toBe(`/api/b/souvenirs/thumb/${ID(3)}`)
    expect(img.getAttribute('alt')).toBe('Photo du 20 décembre 2025 · Québec')
    expect(screen.getByText('20 DÉC. 2025')).toBeTruthy()
    expect(screen.getByText('Québec')).toBeTruthy()
  })

  it('les points du bas changent de photo (et d’année dans le titre)', () => {
    render(<Card />)
    act(() => link.emit('souvenirs:jour', jour))
    const dots = screen.getAllByRole('button', { name: /^Photo \d sur 3$/ })
    expect(dots).toHaveLength(3)
    expect(dots[0].getAttribute('aria-current')).toBe('true')
    fireEvent.click(dots[2])
    expect(shown().getAttribute('href')).toBe(`http://serveur:2283/photos/${ID(2)}`)
    expect(screen.getByRole('region', { name: 'SOUVENIRS · IL Y A 3 ANS' })).toBeTruthy()
    expect(screen.getByText('20 DÉC. 2023')).toBeTruthy()
  })

  it('défile doucement tout seul, une photo à la fois', () => {
    vi.useFakeTimers()
    render(<Card />)
    act(() => link.emit('souvenirs:jour', jour))
    expect(shown().getAttribute('href')).toContain(ID(3))
    act(() => vi.advanceTimersByTime(7000))
    expect(shown().getAttribute('href')).toContain(ID(1))
    act(() => vi.advanceTimersByTime(7000))
    expect(shown().getAttribute('href')).toContain(ID(2))
    act(() => vi.advanceTimersByTime(7000))
    expect(shown().getAttribute('href')).toContain(ID(3))
  })

  it('ne défile pas tout seul si l’appareil demande moins de mouvement', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
    vi.useFakeTimers()
    render(<Card />)
    act(() => link.emit('souvenirs:jour', jour))
    act(() => vi.advanceTimersByTime(30_000))
    expect(shown().getAttribute('href')).toContain(ID(3))
  })

  it('les flèches, le clavier et le pavé tactile changent de photo, en boucle et sans fondu', () => {
    const { container } = render(<Card />)
    act(() => link.emit('souvenirs:jour', jour))
    const stage = container.querySelector('.souv-stage')!
    expect(stage.className).not.toContain('quick')
    fireEvent.click(screen.getByRole('button', { name: 'Photo suivante' }))
    expect(shown().getAttribute('href')).toContain(ID(1))
    expect(stage.className).toContain('quick')
    fireEvent.click(screen.getByRole('button', { name: 'Photo précédente' }))
    fireEvent.click(screen.getByRole('button', { name: 'Photo précédente' }))
    expect(shown().getAttribute('href')).toContain(ID(2))
    shown().focus()
    fireEvent.keyDown(shown(), { key: 'ArrowRight' })
    expect(shown().getAttribute('href')).toContain(ID(3))
    expect(document.activeElement).toBe(shown())
    expect(fireEvent.wheel(stage, { deltaX: 80, deltaY: 2 })).toBe(false)
    expect(shown().getAttribute('href')).toContain(ID(1))
    // Le défilement vertical reste à la page.
    expect(fireEvent.wheel(stage, { deltaX: 2, deltaY: 80 })).toBe(true)
    expect(shown().getAttribute('href')).toContain(ID(1))
  })

  it('tenir une flèche fait défiler vite, et relâcher arrête sans photo de trop', () => {
    vi.useFakeTimers()
    render(<Card />)
    act(() => link.emit('souvenirs:jour', jour))
    const next = screen.getByRole('button', { name: 'Photo suivante' })
    // jsdom perd `button` sur fireEvent.pointerDown : un MouseEvent le garde.
    fireEvent(next, new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    act(() => vi.advanceTimersByTime(350 + 130))
    expect(shown().getAttribute('href')).toContain(ID(2))
    fireEvent.pointerUp(next)
    fireEvent.click(next)
    act(() => vi.advanceTimersByTime(1000))
    expect(shown().getAttribute('href')).toContain(ID(2))
  })

  it('glisser le doigt change d’une photo sans ouvrir Immich', () => {
    render(<Card />)
    act(() => link.emit('souvenirs:jour', jour))
    // jsdom n'a pas toujours PointerEvent : on pose les champs à la main.
    const ptr = (type: string, x: number, y = 0) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
      Object.defineProperty(e, 'pointerType', { value: 'touch' })
      fireEvent(shown(), e)
    }
    ptr('pointerdown', 200)
    ptr('pointermove', 150)
    ptr('pointermove', 60)
    ptr('pointerup', 60)
    expect(shown().getAttribute('href')).toContain(ID(1))
    expect(fireEvent.click(shown())).toBe(false)
    // Un geste vertical ne change rien.
    ptr('pointerdown', 200, 0)
    ptr('pointermove', 160, 120)
    ptr('pointerup', 160, 120)
    expect(shown().getAttribute('href')).toContain(ID(1))
  })

  it('avec plus de 10 photos, une barre permet de sauter partout d’un geste', () => {
    render(<Card />)
    const photos = Array.from({ length: 12 }, (_, k) => photo(k + 1, '2025-12-20'))
    act(() => link.emit('souvenirs:jour', { etat: 'ok', date: '2026-12-20', annees: [{ annee: 2025, ilya: 1, photos }] }))
    expect(screen.getByText('1/12')).toBeTruthy()
    fireEvent.change(screen.getByRole('slider', { name: 'Défiler les photos' }), { target: { value: '9' } })
    expect(shown().getAttribute('href')).toContain(ID(9))
    expect(screen.getByText('9/12')).toBeTruthy()
  })

  describe('vidéos', () => {
    let play: ReturnType<typeof vi.fn>
    beforeEach(() => {
      vi.useFakeTimers()
      play = vi.fn(async function (this: HTMLVideoElement) {
        fireEvent.play(this)
      })
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play as never)
      vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
      vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
        fireEvent.pause(this)
      })
    })
    afterEach(() => vi.restoreAllMocks())
    const v = { ...photo(1, '2025-12-20', 'Gaspé'), video: true as const }
    const jourDe = (x: object): Jour => ({ etat: 'ok', date: '2026-12-20', annees: [{ annee: 2025, ilya: 1, photos: [{ ...v, ...x }, photo(2, '2025-12-20')] }] })
    const url = `/api/b/souvenirs/video/${ID(1)}`
    const attend = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    const video = () => document.querySelector('video')

    it('part seule et muette, retient le défilement, puis passe à la photo suivante', async () => {
      render(<Card />)
      act(() => link.emit('souvenirs:jour', jourDe({})))
      expect(video()!.hasAttribute('src')).toBe(false)
      // Le cadre prend la forme de l'aperçu, même quand on arrive directement sur la vidéo.
      const apercu = document.querySelector<HTMLImageElement>('.souv-flou')!
      Object.defineProperties(apercu, { naturalWidth: { value: 720 }, naturalHeight: { value: 960 } })
      fireEvent.load(apercu)
      expect(document.querySelector<HTMLElement>('.souv-stage')!.style.getPropertyValue('--forme')).toBe('0.75')
      await attend(400)
      expect(video()!.getAttribute('src')).toBe(url)
      expect(video()!.muted).toBe(true)
      expect(play).toHaveBeenCalledTimes(1)
      await attend(60_000)
      expect(video()).toBeTruthy()
      // La version légère arrive : la lecture en cours ne change pas de fichier.
      act(() => link.emit('souvenirs:jour', jourDe({ leger: true })))
      expect(video()!.getAttribute('src')).toBe(url)
      fireEvent.ended(video()!)
      expect(video()).toBeNull()
      expect(shown().getAttribute('href')).toContain(ID(2))
      fireEvent.click(screen.getByRole('button', { name: 'Photo précédente' }))
      await attend(400)
      expect(video()!.getAttribute('src')).toBe(`${url}?leger=1`)
    })

    it('commandes : pause, son, avancer ; les flèches de la barre ne changent pas de photo', async () => {
      render(<Card />)
      act(() => link.emit('souvenirs:jour', jourDe({})))
      await attend(400)
      fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }))
      expect(screen.getByRole('button', { name: 'Lire la vidéo du 20 décembre 2025 · Gaspé' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Mettre le son' }))
      expect(video()!.muted).toBe(false)
      fireEvent.click(screen.getByRole('button', { name: 'Couper le son' }))
      const barre = screen.getByRole('slider', { name: 'Avancer dans la vidéo' })
      fireEvent.keyDown(barre, { key: 'ArrowRight' })
      expect(video()).toBeTruthy()
      Object.defineProperty(video()!, 'duration', { value: 20, configurable: true })
      fireEvent.durationChange(video()!)
      fireEvent.change(barre, { target: { value: '12' } })
      expect(video()!.currentTime).toBe(12)
      expect(screen.getByText('0:12/0:20')).toBeTruthy()
    })

    it('mouvement réduit : attend un toucher ; en erreur : propose Immich', async () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
      render(<Card />)
      act(() => link.emit('souvenirs:jour', jourDe({})))
      await attend(5_000)
      expect(play).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: /^Lire la vidéo/ }))
      await attend(0)
      expect(play).toHaveBeenCalledTimes(1)
      fireEvent.error(video()!)
      expect(screen.getByRole('link', { name: 'L’ouvrir dans Immich' }).getAttribute('href')).toBe(v.lien)
    })
  })

  it('la vue pleine page montre toutes les photos, par année, et peut relire Immich', async () => {
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('souvenirs:jour', jour))
    expect(screen.getByRole('heading', { name: /2025 · il y a 1 an/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /2023 · il y a 3 ans/ })).toBeTruthy()
    expect(screen.getAllByRole('img')).toHaveLength(3)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Relire Immich' })))
    expect(link.acts).toEqual([{ topic: 'souvenirs', action: 'rafraichir', data: undefined }])
  })
})
