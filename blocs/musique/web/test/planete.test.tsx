import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Planete } from '../../types.ts'
import { oublierTout } from '../api.ts'
import { jouer } from '../lecteur/index.ts'
import { lireEtat, recommencer } from '../lecteur/moteur.ts'
import { placer, repartir, systeme, viser } from '../pages/ciel.ts'
import { PagePlanete } from '../pages/Planete.tsx'
import { FauxAudio, fauxFetch, piste, pistes, souffle, type Appel } from './lecteur-faux.ts'

const astre = (i: number, n: number) => ({ id: `a${i}`, nom: `Artiste ${i}`, poids: Math.round(Math.sqrt((n - i) / n) * 1000) / 1000, ecoutes: (n - i) * 3, genre: 'Reggae' })
const poids = (n: number) => Array.from({ length: n }, (_, i) => astre(i, n).poids)

describe('la géométrie du ciel', () => {
  it('chaque artiste a sa place, de 0 à 40', () => {
    for (let n = 0; n <= 40; n++) expect(repartir(n).reduce((a, b) => a + b, 0)).toBe(n)
    expect(repartir(3)).toEqual([1, 1, 1])
    expect(repartir(40)).toEqual([3, 6, 8, 10, 13])
  })
  it('les plus écoutés sont plus près et plus gros', () => {
    const { lunes } = systeme(poids(40), 390, 480)
    for (let i = 1; i < 40; i++) {
      expect(lunes[i].a).toBeGreaterThanOrEqual(lunes[i - 1].a)
      expect(lunes[i].r).toBeLessThanOrEqual(lunes[i - 1].r)
    }
  })
  it.each([[390, 460], [390, 620], [320, 380], [1170, 800], [1900, 900], [740, 300]])('à %i sur %i, personne ne sort du cadre, à aucun moment', (W, H) => {
    for (const n of [1, 3, 12, 40]) {
      const s = systeme(poids(n), W, H)
      for (let d = 0; d < Math.PI * 2; d += 0.05) {
        for (const l of s.lunes) {
          const p = placer(s, l, 0, d)
          expect(Math.min(p.x - p.r, p.y - p.r, W - p.x - p.r, H - p.y - p.r)).toBeGreaterThanOrEqual(0)
        }
      }
    }
  })
  it('le doigt : la plus proche gagne, 44 px au moins, jamais une lune cachée', () => {
    const s = systeme(poids(3), 390, 480)
    const p = (x: number, y: number, z = 1, r = 10) => ({ x, y, z, r })
    expect(viser(s, [p(100, 100), p(120, 100)], 108, 100)).toBe(0)
    expect(viser(s, [p(100, 100), p(120, 100)], 112, 100)).toBe(1)
    expect(viser(s, [p(50, 50)], 50, 71)).toBe(0)
    expect(viser(s, [p(50, 50)], 50, 74)).toBe(-1)
    expect(viser(s, [p(s.cx, s.cy, -0.5)], s.cx, s.cy)).toBe(-1)
    expect(viser(s, [p(s.cx, s.cy, 0.5)], s.cx, s.cy)).toBe(0)
  })
})

describe('la page', () => {
  let astres: Planete['astres']
  let appels: Appel[]
  beforeEach(() => {
    FauxAudio.tous = []
    vi.stubGlobal('Audio', FauxAudio)
    setLink(new FakeLink())
    localStorage.clear()
    oublierTout()
    recommencer()
    astres = Array.from({ length: 40 }, (_, i) => astre(i, 40))
    appels = fauxFetch((ch) => (ch === '/planete' ? { astres } : { pistes: pistes(3), reste: 0 }))
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    setLink(null)
  })
  const ouvre = () => act(async () => {
    render(<PagePlanete />)
    await souffle(30)
  })

  it('une liste équivalente, une seule étape de Tab, les flèches et Échap', async () => {
    await ouvre()
    const b = [...screen.getByRole('list', { name: /Tes artistes/ }).querySelectorAll('button')]
    expect(b).toHaveLength(40)
    expect(b[0].textContent).toBe('Artiste 0, 120 écoutes')
    expect(b.filter((x) => x.tabIndex === 0)).toHaveLength(1)
    act(() => b[0].focus())
    fireEvent.keyDown(b[0], { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(b[39])
    fireEvent.click(b[39])
    expect(screen.getByRole('region', { name: 'Artiste 39' })).toBeTruthy()
    fireEvent.keyDown(b[39], { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Artiste 39' })).toBeNull()
  })
  it('choisir montre les chiffres ; Écouter mélange l’artiste ; Voir mène à sa page', async () => {
    await ouvre()
    fireEvent.click(screen.getByRole('button', { name: /^Artiste 2,/ }))
    expect(screen.getByText('114 écoutes')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Voir l’artiste' }).getAttribute('href')).toBe('#/s/musique/artiste%3Aa2')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Écouter' }))
      await souffle(30)
    })
    expect(appels.find((a) => a.chemin === '/melange')?.corps.source).toEqual({ type: 'artiste', id: 'a2', nom: 'Artiste 2' })
    expect(lireEtat().melange).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    expect(lireEtat().enLecture).toBe(false)
  })
  it('dit qui joue, par son id ou par son nom', async () => {
    await ouvre()
    await act(async () => {
      jouer([piste(1), piste(9, { artisteId: 'autre-fiche', artiste: 'ARTISTE 7' })], { source: { type: 'liste' } })
      await souffle()
    })
    expect(screen.getByRole('button', { name: /en lecture/ }).textContent).toContain('Artiste 1,')
    await act(async () => {
      jouer([piste(9, { artisteId: 'autre-fiche', artiste: 'ARTISTE 7' })], { source: { type: 'liste' } })
      await souffle()
    })
    expect(screen.getByRole('button', { name: /en lecture/ }).textContent).toContain('Artiste 7,')
  })
  it('un ciel vide propose de la musique', async () => {
    astres = []
    await ouvre()
    expect(screen.getByText('Ton ciel est encore vide')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Mélanger ma musique/ }))
      await souffle(30)
    })
    expect(appels.find((a) => a.chemin === '/melange')?.corps.source).toEqual({ type: 'tout' })
  })
  it('une panne se dit et se réessaie', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('coupé'))))
    await ouvre()
    expect(screen.getByRole('alert').textContent).toContain('Pas de lien')
    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeTruthy()
  })
})
