import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { oublierTout } from '../api.ts'
import { bascule, jouer, jouerExtrait, MiniLecteur, PleinEcran } from '../lecteur/index.ts'
import { ATTENTE } from '../lecteur/MiniLecteur.tsx'
import { decoder, hauteurs, oublierOndes } from '../lecteur/onde.ts'
import { angleBras, cerclePixels } from '../lecteur/Vinyle.tsx'
import { Barres } from '../lecteur/Visualiseur.tsx'
import { chercherA, lireEtat, recommencer } from '../lecteur/moteur.ts'
import { cat, demande, FauxAudio, fauxFetch, piste, pistes, souffle } from './lecteur-faux.ts'

let link: FakeLink
const album = { type: 'album', id: 'b1', nom: 'Fleuve' } as const
beforeEach(() => {
  FauxAudio.tous = []
  FauxAudio.casse = () => false
  FauxAudio.refus = null
  vi.stubGlobal('Audio', FauxAudio)
  setLink((link = new FakeLink()))
  localStorage.clear()
  location.hash = ''
  oublierTout()
  oublierOndes()
  recommencer()
  fauxFetch(() => ({ ips: 20, bandes: 24, d: btoa(String.fromCharCode(...new Array(48).fill(100))) }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setLink(null)
})
const lance = (n = 4, index = 0) => act(async () => {
  jouer(pistes(n), { index, source: album })
  await souffle()
})

describe('le mini-lecteur', () => {
  it('n’existe pas tant que rien ne joue, ni sur la page lecture', async () => {
    const { container } = render(<MiniLecteur />)
    expect(container.innerHTML).toBe('')
    await lance()
    expect(screen.getByText('Titre 0')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ouvrir le lecteur/ }).getAttribute('href')).toBe('#/s/musique/lecture')
    act(() => {
      location.hash = '#/s/musique/lecture'
      dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(container.innerHTML).toBe('')
  })
  it('s’en va un peu après l’arrêt, revient avec la musique, et la chanson reste prête', async () => {
    const { container } = render(<MiniLecteur />)
    await lance()
    vi.useFakeTimers()
    try {
      const attend = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
      fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
      await attend(ATTENTE - 100)
      expect(container.querySelector('.musl-mini')).toBeTruthy()
      await attend(150)
      expect(container.querySelector('.musl-quai.part')).toBeTruthy()
      await attend(400)
      expect(container.innerHTML).toBe('')
      expect(lireEtat().piste?.id).toBe('p0')
      await act(async () => bascule())
      expect(container.querySelector('.musl-mini')).toBeTruthy()
      // Repartie avant la fin de l'attente : elle ne bouge pas.
      await act(async () => bascule())
      await attend(1000)
      await act(async () => bascule())
      await attend(ATTENTE * 2)
      expect(container.querySelector('.musl-quai.part')).toBeNull()
      expect(container.querySelector('.musl-mini')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
  it('sa barre avance dans la chanson, au lâcher', async () => {
    render(<MiniLecteur />)
    await lance()
    const b = screen.getByLabelText('Avancer dans la chanson')
    fireEvent.pointerDown(b)
    fireEvent.change(b, { target: { value: '120' } })
    expect(lireEtat().position).toBe(0)
    fireEvent.pointerUp(b)
    expect(lireEtat().position).toBe(120)
  })
  it('commande la lecture et montre l’extrait', async () => {
    render(<MiniLecteur />)
    await lance()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Pause' })))
    expect(lireEtat().enLecture).toBe(false)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Suivante' })))
    expect(screen.getByText('Titre 1')).toBeTruthy()
    await act(async () => {
      jouerExtrait(cat())
      link.emit('musique:telechargements', [demande({ etat: 'telecharge', progres: 0.42, source: 'soulseek' })])
      await souffle()
    })
    expect(screen.getByText('Extrait · Téléchargement 42 % · Soulseek')).toBeTruthy()
  })
})

describe('le plein écran', () => {
  it('invite à mélanger quand rien ne joue', async () => {
    const appels = fauxFetch(() => ({ pistes: pistes(3), reste: 0 }))
    render(<PleinEcran />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Mélanger toute ma musique/ }))
      await souffle(30)
    })
    expect(appels[0].corps.source).toEqual({ type: 'tout' })
    expect(lireEtat().melange).toBe(true)
  })
  it('titre, artiste et album mènent à leur page ; la qualité est affichée', async () => {
    render(<PleinEcran />)
    await lance()
    expect(screen.getByRole('link', { name: 'Titre 0' }).getAttribute('href')).toBe('#/s/musique/album%3Ab0')
    expect(screen.getByRole('link', { name: 'Artiste 0' }).getAttribute('href')).toBe('#/s/musique/artiste%3Aa0')
    expect(screen.getByRole('button', { name: /Qualité FLAC/ })).toBeTruthy()
  })
  it('bascule du vinyle au visualiseur et garde le choix', async () => {
    localStorage.setItem('orbite:musique:vue2', 'vinyle')
    const { container, unmount } = render(<PleinEcran />)
    await lance()
    expect(container.querySelector('.musl-platine')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Voir le visualiseur' }))
      await souffle(20)
    })
    expect(container.querySelector('.musl-visu')).toBeTruthy()
    unmount()
    const { container: c2 } = render(<PleinEcran />)
    expect(c2.querySelector('.musl-visu')).toBeTruthy()
    await act(() => souffle(20))
  })
  it('la pochette seule est la vue de départ, et le choix reste', async () => {
    const { container, unmount } = render(<PleinEcran />)
    await lance()
    expect(container.querySelector('.musl-seule')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Vinyle' }))
    expect(container.querySelector('.musl-seule')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pochette' }))
    expect(container.querySelector('.musl-platine')).toBeNull()
    unmount()
    expect(render(<PleinEcran />).container.querySelector('.musl-seule')).toBeTruthy()
  })
  it('glisser à gauche : la prochaine ; à droite : celle d’avant ; ni en défilant, ni sur le disque', async () => {
    const { container } = render(<PleinEcran />)
    await lance(4, 1)
    const heure = vi.spyOn(performance, 'now')
    const glisse = async (el: Element, x: number, y = 0, ms = 400) => {
      await act(async () => {
        heure.mockReturnValue(1000)
        fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 200 }] })
        for (const f of [0.5, 1]) {
          heure.mockReturnValue(1000 + ms * f)
          fireEvent.touchMove(el, { touches: [{ clientX: 200 + x * f, clientY: 200 + y * f }] })
        }
        fireEvent.touchEnd(el, { changedTouches: [{ clientX: 200 + x, clientY: 200 + y }] })
        await souffle()
      })
      return lireEtat().index
    }
    const page = container.querySelector('.musl')!
    expect(await glisse(page, -120, 20)).toBe(2)
    // Même en plein milieu : la pochette d'avant est à l'écran, c'est elle qui part.
    act(() => chercherA(50))
    expect(await glisse(page, 120)).toBe(1)
    expect(await glisse(page, -80, 200)).toBe(1)
    expect(await glisse(page, -30)).toBe(1)
    // Un petit coup sec suffit ; une tape qui tremble, non.
    expect(await glisse(page, -30, 0, 90)).toBe(2)
    expect(await glisse(page, 30, 0, 90)).toBe(1)
    expect(await glisse(page, -10, 0, 90)).toBe(1)
    expect(await glisse(screen.getByLabelText('Avancer dans la chanson'), -120)).toBe(1)
    const mini = render(<MiniLecteur />)
    expect(await glisse(mini.container.querySelector('.musl-mini')!, -30, 0, 90)).toBe(2)
    heure.mockRestore()
  })
  it('la barre saute au lâcher, pas pendant le glissement', async () => {
    render(<PleinEcran />)
    await lance()
    const b = screen.getByLabelText('Avancer dans la chanson')
    fireEvent.pointerDown(b)
    fireEvent.change(b, { target: { value: '90' } })
    expect(lireEtat().position).toBe(0)
    fireEvent.pointerUp(b)
    expect(lireEtat().position).toBe(90)
  })
  it('la file : retirer, déplacer au clavier et en glissant, vider', async () => {
    render(<PleinEcran />)
    await lance(5)
    const file = within(screen.getByRole('region', { name: 'File d’attente' }))
    const ordre = () => lireEtat().file.map((p) => p.id).join(' ')
    fireEvent.click(file.getByRole('button', { name: 'Retirer Titre 2' }))
    expect(ordre()).toBe('p0 p1 p3 p4')
    fireEvent.keyDown(file.getByRole('button', { name: /Déplacer Titre 3/ }), { key: 'ArrowUp' })
    expect(ordre()).toBe('p0 p3 p1 p4')
    const poignee = file.getByRole('button', { name: /Déplacer Titre 3/ })
    fireEvent(poignee, new MouseEvent('pointerdown', { bubbles: true, clientY: 10, button: 0 }))
    fireEvent(poignee, new MouseEvent('pointermove', { bubbles: true, clientY: 125 }))
    fireEvent(poignee, new MouseEvent('pointerup', { bubbles: true, clientY: 125 }))
    expect(ordre()).toBe('p0 p1 p4 p3')
    fireEvent.click(file.getByRole('button', { name: 'Vider' }))
    expect(ordre()).toBe('p0')
  })
  it('un extrait est annoncé comme tel', async () => {
    render(<PleinEcran />)
    await act(async () => {
      jouerExtrait(cat())
      await souffle()
    })
    expect(screen.getByText('Extrait 30 s')).toBeTruthy()
    act(() => link.emit('musique:telechargements', [demande({ etat: 'echec', detail: 'Personne ne la partage' })]))
    expect(screen.getByText('Personne ne la partage')).toBeTruthy()
  })
})

describe('le spectre et la platine', () => {
  it('interpole entre deux images et reste dans les bornes', () => {
    const o = decoder({ ips: 20, bandes: 2, d: btoa(String.fromCharCode(0, 255, 255, 0)) })
    const s = new Float32Array(2)
    expect([...hauteurs(o, 0.025, s)]).toEqual([0.5, 0.5])
    expect([...hauteurs(o, 99, s)]).toEqual([1, 0])
    expect([...hauteurs(o, -1, s)]).toEqual([0, 1])
  })
  it('les crêtes tiennent, puis retombent jusqu’au repos', () => {
    const b = new Barres(1)
    b.avance([1], 0.03)
    b.avance([0], 0.1)
    expect(b.h[0]).toBeCloseTo(0.76)
    expect(b.crete[0]).toBe(1)
    let n = 0
    while (b.avance([0], 0.1) && n < 100) n++
    expect(n).toBeLessThan(40)
    expect(b.crete[0]).toBeLessThan(0.01)
  })
  it('le bras avance vers le centre et le cercle est fermé', () => {
    expect(angleBras(0)).toBeLessThan(angleBras(0.5))
    expect(angleBras(9)).toBe(angleBras(1))
    expect(cerclePixels(24)).toMatch(/^polygon\([\d.% ,]+\)$/)
  })
  it('sans image, une pochette en pixels', async () => {
    const { container } = render(<MiniLecteur />)
    await act(async () => {
      jouer([piste(0), piste(1, { image: 'x' })], { source: album })
      await souffle()
    })
    expect(container.querySelector('.mu-pixels')).toBeTruthy()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Suivante' })))
    fireEvent.error(container.querySelector('.musl-pochette img')!)
    expect(container.querySelector('.mu-pixels')).toBeTruthy()
  })
})
