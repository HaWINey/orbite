import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paroles } from '../../types.ts'
import { oublierTout } from '../api.ts'
import { bascule, chercherA, jouer, jouerExtrait, PleinEcran, suivant } from '../lecteur/index.ts'
import { lireEtat, recommencer } from '../lecteur/moteur.ts'
import { oublierOndes } from '../lecteur/onde.ts'
import { horloge, ligneA } from '../lecteur/Paroles.tsx'
import { actif, cat, FauxAudio, fauxFetch, pistes, souffle, type Appel } from './lecteur-faux.ts'

// Des paroles inventées pour l'essai.
const SYNCHRO: Paroles = {
  etat: 'synchro',
  lignes: [{ t: 10, mot: 'Le quai compte ses bateaux' }, { t: 14, mot: 'La lampe garde le sel' }, { t: 18, mot: '' }, { t: 25, mot: 'On rentre avec la marée' }],
}
let paroles: Record<string, Paroles | Error>
let appels: Appel[]
beforeEach(() => {
  FauxAudio.tous = []
  FauxAudio.casse = () => false
  FauxAudio.refus = null
  vi.stubGlobal('Audio', FauxAudio)
  setLink(new FakeLink())
  localStorage.clear()
  localStorage.setItem('orbite:musique:vue2', 'vinyle')
  location.hash = ''
  oublierTout()
  oublierOndes()
  recommencer()
  paroles = { p0: SYNCHRO, p1: { etat: 'texte', lignes: [{ mot: 'Un phare sans horloge' }, { mot: '' }, { mot: 'Deux rames au sec' }] }, p2: { etat: 'instrumentale', lignes: [] }, p3: { etat: 'aucune', lignes: [] } }
  appels = fauxFetch((ch) => {
    if (!ch.startsWith('/paroles/')) return { ips: 20, bandes: 24, d: btoa(String.fromCharCode(...new Array(48).fill(100))) }
    const p = paroles[ch.slice(9)]
    if (p instanceof Error) throw p
    return p
  })
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  setLink(null)
})
const bouton = () => screen.getByRole('button', { name: 'Paroles' })
const ici = () => document.querySelector('.musl-pl[aria-current]')?.textContent ?? null
const vers = (t: number) => act(async () => actif().avance(t))
async function ouvre(index = 0) {
  const r = render(<PleinEcran />)
  await act(async () => {
    jouer(pistes(4), { index, source: { type: 'album', id: 'b1' } })
    await souffle()
  })
  await act(async () => {
    fireEvent.click(bouton())
    await souffle(30)
  })
  return r
}

describe('la ligne en cours', () => {
  it('se trouve par le temps, un souffle d’avance', () => {
    const l = [{ t: 1, mot: 'a' }, { t: 3, mot: 'b' }, { t: 3, mot: 'c' }]
    expect([0, 0.9, 2, 2.9, 99].map((s) => ligneA(l, s))).toEqual([-1, 0, 0, 2, 2])
    expect(ligneA([], 5)).toBe(-1)
  })
  it('une longue intro est un silence ; les temps sont remis en ordre', () => {
    expect(horloge(SYNCHRO)[0]).toEqual({ t: 0, mot: '' })
    expect(horloge({ etat: 'synchro', lignes: [{ t: 3, mot: 'b' }, { mot: 'sans temps' }, { t: 1, mot: 'a' }] }).map((x) => x.mot)).toEqual(['a', 'b'])
    expect(horloge({ etat: 'texte', lignes: [{ mot: 'a' }] })).toEqual([])
  })
})

describe('les paroles synchronisées', () => {
  it('suivent la position du son, en avant comme en arrière', async () => {
    await ouvre()
    expect(ici()).toBe('')
    await vers(10)
    expect(ici()).toBe('Le quai compte ses bateaux')
    await vers(26)
    expect(ici()).toBe('On rentre avec la marée')
    await act(async () => chercherA(14))
    expect(ici()).toBe('La lampe garde le sel')
    await act(async () => bascule())
    await act(async () => chercherA(11))
    expect(ici()).toBe('Le quai compte ses bateaux')
  })
  it('un réveil allume la ligne entre deux nouvelles du lecteur', async () => {
    await ouvre()
    await vers(5)
    vi.useFakeTimers()
    await act(async () => chercherA(13.1))
    // Le son avance sans prévenir.
    ;(actif() as unknown as { _t: number })._t = 14
    act(() => void vi.advanceTimersByTime(1000))
    expect(ici()).toBe('La lampe garde le sel')
  })
  it('de retour d’arrière-plan, la bonne ligne tout de suite', async () => {
    await ouvre()
    await vers(10)
    ;(actif() as unknown as { _t: number })._t = 30
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(ici()).toBe('On rentre avec la marée')
  })
  it('toucher une ligne y saute', async () => {
    await ouvre()
    fireEvent.click(screen.getByRole('button', { name: 'On rentre avec la marée' }))
    expect(lireEtat().position).toBe(25)
    expect(ici()).toBe('On rentre avec la marée')
  })
  it('défiler arrête le suivi, « Suivre » le ramène ; un toucher sans glisser ne l’arrête pas', async () => {
    const { container } = await ouvre()
    const zone = container.querySelector('.musl-pzone')!
    const suivre = () => screen.queryByRole('button', { name: 'Suivre' })
    fireEvent.touchStart(zone, { touches: [{ clientY: 100 }] })
    fireEvent.touchMove(zone, { touches: [{ clientY: 103 }] })
    expect(suivre()).toBeNull()
    fireEvent.touchMove(zone, { touches: [{ clientY: 60 }] })
    expect(suivre()).toBeTruthy()
    const defile = vi.fn()
    ;(zone as HTMLElement).scrollTo = defile
    await vers(14)
    expect(ici()).toBe('La lampe garde le sel')
    expect(defile).not.toHaveBeenCalled()
    fireEvent.click(suivre()!)
    expect(suivre()).toBeNull()
    expect(defile).toHaveBeenCalled()
    fireEvent.wheel(zone, { deltaY: 40 })
    expect(suivre()).toBeTruthy()
  })
  it('au clavier : une seule étape de Tab, les flèches passent d’une ligne à l’autre', async () => {
    const { container } = await ouvre()
    const lignes = [...container.querySelectorAll<HTMLElement>('.musl-pl')]
    expect(lignes.filter((l) => l.tabIndex === 0)).toHaveLength(1)
    fireEvent.keyDown(lignes[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(lignes[1])
    fireEvent.keyDown(lignes[1], { key: 'End' })
    expect(document.activeElement).toBe(lignes[lignes.length - 1])
  })
})

describe('les autres états', () => {
  it('texte seul : lisible, et on dit qu’il ne suit pas', async () => {
    const { container } = await ouvre(1)
    expect(screen.getByText('Deux rames au sec')).toBeTruthy()
    expect(screen.getByText(/ne suivent pas la musique/)).toBeTruthy()
    expect(container.querySelector('.musl-pl')).toBeNull()
  })
  it('le choix reste d’une chanson à l’autre et après un rechargement', async () => {
    const { unmount } = await ouvre(2)
    expect(screen.getByText('Aucun mot ici, que de la musique.')).toBeTruthy()
    await act(async () => {
      suivant()
      await souffle(30)
    })
    expect(screen.getByText(/Pas de paroles pour cette chanson/)).toBeTruthy()
    unmount()
    await act(async () => {
      render(<PleinEcran />)
      await souffle(30)
    })
    expect(bouton().getAttribute('aria-pressed')).toBe('true')
    await act(async () => void fireEvent.click(bouton()))
    expect(document.querySelector('.musl-paroles')).toBeNull()
    // Rien d'invisible ne reste sur le vinyle : il reçoit tous les touchers.
    expect(document.querySelector('.musl-scene')!.children).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Voir le visualiseur' }).tabIndex).toBe(0)
  })
  it('le vinyle vit toujours derrière', async () => {
    const { container } = await ouvre()
    expect(container.querySelector('.musl-scene .musl-platine')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Son' }))
      await souffle(20)
    })
    expect(container.querySelector('.musl-scene .musl-visu')).toBeTruthy()
    expect(container.querySelector('.musl-paroles')).toBeTruthy()
  })
  it('une panne se dit et se réessaie', async () => {
    paroles.p0 = new Error('réseau')
    await ouvre()
    expect(screen.getByRole('alert').textContent).toContain('Pas de lien avec le serveur')
    paroles.p0 = SYNCHRO
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
      await souffle(30)
    })
    expect(screen.getByRole('button', { name: 'La lampe garde le sel' })).toBeTruthy()
  })
  it('l’extrait n’a pas de paroles et n’en demande pas', async () => {
    await ouvre()
    const avant = appels.length
    await act(async () => {
      jouerExtrait(cat())
      await souffle(20)
    })
    expect(screen.queryByRole('button', { name: 'Paroles' })).toBeNull()
    expect(document.querySelector('.musl-paroles')).toBeNull()
    expect(appels.slice(avant).filter((a) => a.chemin.includes('paroles'))).toEqual([])
  })
})
