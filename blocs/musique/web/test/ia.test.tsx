import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { Mix, Piste, PisteCat, Propose, Suggestions } from '../../types.ts'
import bloc from '../index.tsx'
import { oublierTout, vers } from '../api.ts'
import { lireEtat, recommencer } from '../lecteur/moteur.ts'
import { oublierIA } from '../pages/ia.tsx'
import { oublierLots } from '../pages/lots.ts'
import { oublierPlaylists } from '../pages/suivi.ts'
import { FauxPlaylists } from './playlists-faux.ts'

const p = (i: number, x: Partial<Piste> = {}): Piste => ({ id: `p${i}`, titre: `Titre ${i}`, artiste: 'Brume', artisteId: 'ar1', album: 'Quai', albumId: 'al1', duree: 65, qualite: 'flac', ...x })
const c = (n: number): PisteCat => ({ cat: n, titre: `Cat ${n}`, artiste: 'Givre', artisteCat: 5, album: 'Neige', albumCat: 7, duree: 200, extrait: true })
const la = (i: number): Propose => ({ cle: `s${i}`, artiste: 'Brume', titre: `Titre ${i}`, raison: `Raison ${i}`, ici: p(i) })
const loin = (n: number): Propose => ({ cle: `c${n}`, artiste: 'Givre', titre: `Cat ${n}`, raison: `Raison ${n}`, cat: c(n) })
const MIX: Mix = { jour: '2026-12-22', titre: 'Café noir', mot: 'On repart en douceur.', pistes: Array.from({ length: 30 }, (_, i) => p(i + 100)) }
const ACCUEIL = { recents: [], ajoutes: [], playlists: [], plusJouees: [], aimes: 0, total: { pistes: 9, albums: 2, artistes: 1 } }

const Pleine = bloc.Full!
let link: FakeLink
let faux: FauxPlaylists
let gardees: Suggestions
let mix: () => Mix | null
let ia: (action: string, d: any) => unknown
let demandes: string[]
beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '#/')
  oublierTout()
  oublierLots()
  oublierPlaylists()
  oublierIA()
  recommencer()
  setLink((link = new FakeLink()))
  demandes = []
  gardees = { titres: [], le: null }
  mix = () => MIX
  ia = () => null
  faux = new FauxPlaylists((id) => p(Number(id.slice(1))), (v) => act(() => link.emit('musique:playlists', { v })))
  faux.poser('m1', 'Route', [{ cle: 'k1', piste: p(1) }])
  link.respond = async (_, a, d) => (a.startsWith('playlist') ? faux.agir(a, d) : ia(a, d))
  link.emit('musique:playlists', { v: 1 })
  for (const m of ['play', 'pause', 'load'] as const) vi.spyOn(HTMLMediaElement.prototype, m).mockImplementation((() => Promise.resolve()) as never)
  vi.stubGlobal('fetch', async (u: string) => {
    demandes.push(u)
    const ch = new URL(u, 'http://x').pathname.replace('/api/b/musique/', '')
    try {
      const x = ch === 'mix' ? mix() : ch === 'accueil' ? ACCUEIL : ch === 'playlists' ? faux.liste() : ch.startsWith('playlist/') ? faux.page(ch.slice(9)) : ch.startsWith('ia/') ? gardees : ch === 'radio' ? { pistes: [] } : undefined
      return x === undefined ? new Response(JSON.stringify({ error: 'Introuvable.' }), { status: 404 }) : new Response(JSON.stringify(x))
    } catch (e) {
      return new Response(JSON.stringify({ error: (e as Error).message }), { status: 503 })
    }
  })
})
afterEach(() => {
  cleanup()
  setLink(null)
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const actes = (nom: string) => link.acts.filter((a) => a.action === nom).map((a) => a.data)
const clic = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
const attente = <T,>() => {
  let ok!: (v: T) => void
  let non!: (e: Error) => void
  const promesse = new Promise<T>((a, b) => ((ok = a), (non = b)))
  return { promesse, ok, non }
}
const esprit = () => within(screen.getByRole('region', { name: 'Dans le même esprit' }))

describe('dans le même esprit', () => {
  const ouvrir = async () => {
    const v = render(<Pleine id="playlist:m1" />)
    await screen.findByRole('region', { name: 'Dans le même esprit' })
    await waitFor(() => expect(demandes.some((u) => u.endsWith('ia/suggestions/m1'))).toBe(true))
    return v
  }
  it('n’appelle Claude que sur un geste, et le résultat attend si on quitte la page', async () => {
    const a = attente<Suggestions>()
    ia = () => a.promesse
    const v = await ouvrir()
    await screen.findByRole('button', { name: 'Propose-moi des titres' })
    expect(link.acts).toEqual([])
    await clic('Propose-moi des titres')
    expect(actes('iaSuggerer')).toEqual([{ id: 'm1' }])
    expect(esprit().getByRole('status').textContent).toContain('Route')
    v.unmount()
    await ouvrir()
    expect(screen.queryByRole('button', { name: 'Propose-moi des titres' })).toBeNull()
    await act(async () => a.ok({ titres: [la(5), loin(1)], le: 5 }))
    expect(screen.getByText('Raison 5')).toBeTruthy()
    expect(screen.getByText(/le télécharge/)).toBeTruthy()
    expect(actes('iaSuggerer')).toHaveLength(1)
  })
  it('garder ajoute à la playlist, passer ôte la ligne ; rien d’autre n’est demandé', async () => {
    gardees = { titres: [la(5), loin(1), la(6)], le: 5 }
    ia = (_, d) => {
      if (d.garde) faux.agir('playlistAjouter', { id: d.id, titres: [{ cat: 1 }] })
      return { titres: [], le: 5 } // une réponse en avance sur l'écran ne vide pas la liste
    }
    await ouvrir()
    await screen.findByText('Raison 5')
    await clic('Garder Cat 1 et la télécharger')
    await waitFor(() => expect(screen.queryByText('Raison 1')).toBeNull())
    expect(await screen.findByRole('row', { name: /Cat 1, Givre/ })).toBeTruthy()
    expect(screen.getByText('« Cat 1 » ajoutée, elle se télécharge')).toBeTruthy()
    await clic('Passer Titre 5')
    await waitFor(() => expect(screen.queryByText('Raison 5')).toBeNull())
    expect(screen.getByText('Raison 6')).toBeTruthy()
    expect(link.acts.map((a) => [a.action, (a.data as any).cle, (a.data as any).garde])).toEqual([['iaJuger', 'c1', true], ['iaJuger', 's5', false]])
  })
  it('un refus du serveur ramène la ligne et offre de réessayer', async () => {
    gardees = { titres: [la(5)], le: 5 }
    ia = () => { throw new Error('Le disque est plein.') }
    await ouvrir()
    await screen.findByText('Raison 5')
    await clic('Garder Titre 5')
    expect(screen.getByRole('alert').textContent).toContain('Le disque est plein.')
    expect((screen.getByRole('button', { name: 'Garder Titre 5' }) as HTMLButtonElement).disabled).toBe(false)
    ia = () => gardees
    await clic('Réessayer')
    expect(actes('iaJuger')).toHaveLength(2)
    await waitFor(() => expect(screen.queryByText('Raison 5')).toBeNull())
  })
  it('l’erreur de Claude est dite telle quelle, avec réessayer', async () => {
    ia = () => { throw new Error('Claude est occupé.') }
    await ouvrir()
    await screen.findByRole('button', { name: 'Propose-moi des titres' })
    await clic('Propose-moi des titres')
    expect(screen.getByRole('alert').textContent).toContain('Claude est occupé.')
    ia = () => ({ titres: [la(8)], le: 9 })
    await clic('Réessayer')
    expect(screen.getByText('Raison 8')).toBeTruthy()
  })
  it('écouter joue la piste ou l’extrait, sans jamais télécharger', async () => {
    gardees = { titres: [la(5), loin(1)], le: 5 }
    await ouvrir()
    await screen.findByText('Raison 5')
    await clic('Écouter Titre 5')
    expect(lireEtat().piste?.id).toBe('p5')
    await clic('Écouter un extrait de Cat 1')
    expect(lireEtat().extrait?.cat).toBe(1)
    expect(actes('telecharger')).toEqual([])
  })
})

describe('fais-moi une playlist', () => {
  const demander = async () => {
    await clic('Du rap québécois pour la route')
    expect(link.acts).toEqual([])
    await clic('Fais-moi ça')
  }
  it('exemple, attente, départ et retour, puis le résultat ; il survit à un rechargement', async () => {
    const a = attente<unknown>()
    ia = () => a.promesse
    const v = render(<Pleine id="demande" />)
    await demander()
    expect(actes('iaPlaylist')).toEqual([{ demande: 'Du rap québécois pour la route' }])
    v.unmount()
    await act(async () => a.ok({ nom: 'Bitume', titres: [la(5), la(6), loin(1)] }))
    const w = render(<Pleine id="demande" />)
    expect((screen.getByLabelText('Nom de la playlist') as HTMLInputElement).value).toBe('Bitume')
    w.unmount()
    oublierIA()
    render(<Pleine id="demande" />)
    expect(screen.getByText('Raison 6')).toBeTruthy()
  })
  it('retirer, remettre, renommer, puis créer et télécharger exactement ce qui reste', async () => {
    ia = () => ({ nom: 'Bitume', titres: [la(5), loin(1), loin(2), la(6)] })
    render(<Pleine id="demande" />)
    await demander()
    await clic('Retirer Cat 1')
    expect(screen.getByRole('button', { name: 'Créer et télécharger 1' })).toBeTruthy()
    await clic('Annuler')
    expect(screen.getAllByText(/^Raison/).map((e) => e.textContent)).toEqual(['Raison 5', 'Raison 1', 'Raison 2', 'Raison 6'])
    await clic('Retirer Titre 5')
    await clic('Jouer celle déjà là')
    expect(lireEtat().file.map((x) => x.id)).toEqual(['p6'])
    fireEvent.change(screen.getByLabelText('Nom de la playlist'), { target: { value: ' Nuit ' } })
    await clic('Créer et télécharger 2')
    expect(actes('playlistCreer')).toEqual([{ nom: 'Nuit', titres: [{ cat: 1 }, { cat: 2 }, { piste: 'p6' }], telecharger: true }])
    expect(location.hash).toBe(vers(`playlist:${faux.fiches[1].id}`))
  })
  it('« Créer » ne télécharge rien, et un refus garde la proposition', async () => {
    ia = () => ({ nom: 'Route', titres: [la(5), loin(1)] })
    render(<Pleine id="demande" />)
    await demander()
    await clic('Créer')
    expect(actes('playlistCreer')).toMatchObject([{ telecharger: false }])
    expect(screen.getByRole('alert').textContent).toBe('Une playlist porte déjà ce nom.')
    expect(screen.getByText('Raison 5')).toBeTruthy()
  })
  it('l’erreur garde la demande et se réessaie', async () => {
    ia = () => { throw new Error('Claude ne répond pas.') }
    render(<Pleine id="demande" />)
    await demander()
    expect(screen.getByRole('alert').textContent).toContain('Claude ne répond pas.')
    expect((screen.getByLabelText('Ta demande') as HTMLTextAreaElement).value).toBe('Du rap québécois pour la route')
    ia = () => ({ nom: 'Bitume', titres: [la(5)] })
    await clic('Réessayer')
    expect(screen.getByText('Raison 5')).toBeTruthy()
  })
})

describe('le Mix du matin', () => {
  it('passe en tête le matin, après le reste de la journée', async () => {
    const ordre = async (ph: string) => {
      history.replaceState(null, '', `?ph=${ph}#/`)
      const v = render(<Pleine id="accueil" />)
      const m = await screen.findByRole('region', { name: 'Mix du matin' })
      await screen.findByText('Café noir')
      const avant = !!(m.compareDocumentPosition(screen.getByRole('region', { name: 'Ta musique' })) & Node.DOCUMENT_POSITION_FOLLOWING)
      v.unmount()
      return avant
    }
    expect([await ordre('matin'), await ordre('soir')]).toEqual([true, false])
    history.replaceState(null, '', '/#/')
  })
  it('se joue de la Maison ; pas de Mix, pas de ligne', async () => {
    const Card = bloc.Card!
    const v = render(<Card />)
    fireEvent.click(await screen.findByRole('button', { name: 'Lire le Mix du matin' }))
    expect(lireEtat()).toMatchObject({ piste: { id: 'p100' }, source: { nom: 'Mix du matin' } })
    v.unmount()
    oublierTout()
    mix = () => null
    render(<Card />)
    await act(async () => void (await new Promise((f) => setTimeout(f, 10))))
    expect(screen.queryByText('Mix du matin')).toBeNull()
  })
  it('la page : le mot, les 30 titres, et « Garder » une seule fois', async () => {
    render(<Pleine id="mix" />)
    expect(await screen.findByText('On repart en douceur.')).toBeTruthy()
    expect(screen.getByText(/mardi 22 décembre · 30 titres/)).toBeTruthy()
    await clic('Garder en playlist')
    const [d] = actes('playlistCreer') as any[]
    expect([d.nom, d.titres.length, d.titres[0]]).toEqual(['Café noir, 22 décembre', 30, { piste: 'p100' }])
    expect(await screen.findByRole('link', { name: 'Gardé, voir la playlist' })).toBeTruthy()
  })
  it('dit l’erreur du serveur et réessaie', async () => {
    mix = () => { throw new Error('Jellyfin dort.') }
    render(<Pleine id="mix" />)
    expect((await screen.findByRole('alert')).textContent).toContain('Jellyfin dort.')
    mix = () => MIX
    await clic('Réessayer')
    expect(await screen.findByText('On repart en douceur.')).toBeTruthy()
  })
})
