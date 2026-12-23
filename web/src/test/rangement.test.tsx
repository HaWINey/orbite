import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineBloc } from '../core/blocs.ts'
import { setLink } from '../core/runtime.ts'
import { FakeLink } from '../core/testing.ts'
import { App } from '../shell/App.tsx'
import { cran, depart, deplacer, ECART, emboiter, places, poser, px, tailler, type Place, type Tuile } from '../shell/rangement.ts'

const p = (id: string, c = 0, w = 1, h: 1 | 2 | 3 | 4 = 1): Place => ({ id, c, w, h })
const t = (id: string, colonne = 1, large = false, hauteur?: 1 | 2 | 3 | 4): Tuile => ({ id, titre: id, rendu: null, colonne, large, hauteur })
const ids = (l: Place[]) => l.map((x) => x.id).join('')
const oui = () => true
const non = () => false
/** Cases vides au-dessus du dernier bloc de leur colonne. */
const trous = (l: Place[], n: number) => {
  const { boites } = poser(l, n, non)
  return Array.from({ length: n }, (_, c) => {
    const col = boites.filter((b) => b.c <= c && c < b.c + b.w)
    return Math.max(0, ...col.map((b) => b.r + b.h)) - col.reduce((s, b) => s + b.h, 0)
  }).reduce((x, y) => x + y, 0)
}

describe('calculs', () => {
  it('un Moyen = deux Petits et leur écart, et ainsi de suite', () => {
    expect(px(2)).toBe(2 * px(1) + ECART)
    expect(px(4)).toBe(2 * px(2) + ECART)
  })
  it('pose chaque bloc au premier endroit libre ; un bloc vide ne laisse pas de trou', () => {
    const { boites, rangs } = poser([p('a', 0, 2, 3), p('b', 2), p('v', 2), p('c', 2), p('d', 0)], 3, (id) => id === 'v')
    expect(Object.fromEntries(boites.map((b) => [b.id, b.r]))).toMatchObject({ a: 0, b: 0, c: 1, d: 3 })
    expect(rangs).toBe(4)
    // Un petit remonte dans le trou laissé au-dessus d'un large.
    expect(poser([p('x', 0, 1, 2), p('L', 0, 2), p('y', 1)], 2, non).boites.map((b) => b.r)).toEqual([0, 2, 0])
  })
  it('déplace dans une autre colonne, à la bonne hauteur, sans sortir de l’écran', () => {
    const l = [p('a'), p('b'), p('c', 1)]
    expect(deplacer(l, 'c', 0, 0.9, 2, oui, non)).toEqual([p('a'), p('c', 0), p('b')])
    expect(ids(deplacer(l, 'a', 0, 9, 2, oui, non))).toBe('bca')
    expect(deplacer([p('l', 0, 2)], 'l', 2, 0, 3, oui, non)).toEqual([p('l', 1, 2)])
  })
  it('garde la place d’un bloc absent et ajoute les nouveaux', () => {
    expect(ids(places([t('a'), t('n')], 1, [{ id: 'eteint', c: 0, w: 1 }, p('a')]))).toBe('eteintan')
  })
  it('garde tel quel un rangement qui a ses tailles', () => {
    const l = [p('b', 1, 1, 3), p('a', 0, 1, 1)]
    expect(places([t('a'), t('b')], 2, l)).toEqual(l)
  })
  it('un rangement d’avant les tailles les reçoit et s’emboîte, sans compter les blocs cachés', () => {
    const vieux = [{ id: 'L', c: 0, w: 2 }, { id: 'a', c: 2, w: 1 }, { id: 'b', c: 2, w: 1 }, { id: 'c', c: 2, w: 1 }, { id: 'k', c: 0, w: 1 }]
    const r = places([t('L', 1, true, 1), t('a', 1, false, 1), t('b', 1, false, 1), t('c', 1, false, 1), t('k')], 3, vieux, (id) => id !== 'k')
    expect(r.at(-1)).toEqual(p('k', 0, 1, 2))
    expect(r[0]).toEqual(p('L', 0, 2))
    expect(poser(r.slice(0, -1), 3, non).rangs).toBe(2)
  })
  it('emboîte sans aucun trou les blocs d’Orbite, à 2 et 3 colonnes, sans en perdre', () => {
    const blocs = [t('encours', 1, true, 3), t('meteo', 3, false, 1), t('agenda', 1, true), t('serveur', 3), t('journal', 3, false, 3), t('calendrier', 1, true, 1), t('musique', 3), t('cinema', 1), t('souvenirs', 2), t('fichiers', 3), t('notes', 1, false, 1)]
    for (const n of [2, 3]) {
      const r = depart(blocs, n)
      expect(new Set(ids(r))).toEqual(new Set(ids(blocs.map((b) => p(b.id)))))
      expect(r).toHaveLength(blocs.length)
      expect(trous(r, n)).toBe(0)
      expect(poser(r, n, non).rangs).toBe(Math.ceil(27 / n))
    }
  })
  it('emboîte n’importe quel mélange de tailles, vite', () => {
    let g = 7
    const de = (k: number) => (g = (g * 48271) % 2147483647) % k
    const debut = performance.now()
    for (let i = 0; i < 100; i++) {
      const l = Array.from({ length: 3 + de(12) }, (_, k) => p(`b${k}`, 0, 1 + de(2), (1 + de(4)) as 1))
      const r = emboiter(l, 3)
      expect(r.map((x) => x.id).sort()).toEqual(l.map((x) => x.id).sort())
      expect(r.every((x) => x.c + x.w <= 3)).toBe(true)
      expect(trous(r, 3)).toBe(0)
    }
    expect((performance.now() - debut) / 100).toBeLessThan(50)
  })
  it('un cran au clavier, et la taille', () => {
    const l = [p('a'), p('x', 1), p('b')]
    expect(ids(cran(l, 'b', 'haut', 2, oui, non))).toBe('bax')
    expect(ids(cran(l, 'a', 'bas', 2, oui, non))).toBe('xba')
    expect(cran(l, 'a', 'haut', 2, oui, non)).toBe(l)
    expect(tailler([p('a', 2)], 'a', 3, { w: 2 })).toEqual([p('a', 1, 2)])
    expect(tailler([p('a', 2)], 'a', 3, { h: 4 })).toEqual([p('a', 2, 1, 4)])
  })
})

describe('sur la Maison', () => {
  let link: FakeLink
  const blocs = ['un', 'deux', 'dk'].map((name) => defineBloc({ name, title: name.toUpperCase(), tab: name === 'un' ? { label: 'Un', icon: 'x' } : undefined, maison: name !== 'dk', Card: () => <section className="pane"><div className="pane-h"><h3>{`barre ${name}`}</h3>{name === 'deux' && <a className="plink" href="#/s/deux/x">voir</a>}</div></section> }))
  const haut = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 100 })
    setLink((link = new FakeLink()))
    localStorage.clear()
    location.hash = '#/'
    render(<App all={blocs} />)
    act(() => link.emit('core:blocs', blocs.map((b) => ({ name: b.name, title: b.title, icon: 'x', status: 'ok', server: true }))))
  })
  afterEach(() => {
    cleanup()
    setLink(null)
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', haut)
  })
  const bloc = (id: string) => document.querySelector(`[data-bloc="${id}"]`)

  it('cache un bloc, l’annule, puis en ajoute un qui n’est pas là au départ', async () => {
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cacher UN' })))
    expect(bloc('un')).toBeNull()
    expect(link.acts.at(-1)).toEqual({ topic: 'core', action: 'maison', data: { caches: ['un'] } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Annuler' })))
    expect(bloc('un')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Réarranger la Maison' }))
    await act(async () => fireEvent.click(within(screen.getByRole('group', { name: 'Blocs cachés' })).getByRole('button', { name: 'Montrer DK' })))
    expect(bloc('dk')).toBeTruthy()
    expect(link.acts.at(-1)!.data).toEqual({ montres: ['dk'] })
  })
  it('change la taille pendant le rangement et la garde sur le serveur', async () => {
    expect(screen.queryByRole('group', { name: 'Taille de UN' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Réarranger la Maison' }))
    const taille = within(screen.getByRole('group', { name: 'Taille de UN' }))
    expect(taille.getByRole('button', { name: 'Moyen' }).getAttribute('aria-pressed')).toBe('true')
    await act(async () => fireEvent.click(taille.getByRole('button', { name: 'Grand' })))
    const { formats } = link.acts.at(-1)!.data as { formats: Record<string, Place[]> }
    expect(Object.values(formats)[0].find((x) => x.id === 'un')).toMatchObject({ h: 3 })
    expect((bloc('un') as HTMLElement).dataset.h).toBe('3')
  })
  it('un clic sur la barre de titre ouvre le bloc, sauf pendant le rangement', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Réarranger la Maison' }))
    fireEvent.click(screen.getByText('barre un'))
    expect(location.hash).toBe('#/')
    fireEvent.click(screen.getByRole('button', { name: 'Terminer le rangement' }))
    fireEvent.click(screen.getByText('barre deux')) // le lien de la fenêtre d'abord
    expect(location.hash).toBe('#/s/deux/x')
    location.hash = '#/'
    fireEvent.click(screen.getByText('barre un')) // sinon l'onglet du bloc
    expect(location.hash).toBe('#/t/un')
  })
  it('suit le rangement venu d’un autre appareil ; si le serveur refuse, revient en arrière et le dit', async () => {
    act(() => link.emit('core:maison', { caches: ['deux'], montres: [], formats: {} }))
    expect(bloc('deux')).toBeNull()
    link.respond = () => { throw new Error('non') }
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cacher UN' })))
    expect(bloc('un')).toBeTruthy()
    expect(screen.getByText(/Rangement pas gardé : non/)).toBeTruthy()
  })
})
