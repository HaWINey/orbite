import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { ApercuImport, Demande, Piste, PisteCat, RangeePlaylist } from '../../types.ts'
import bloc from '../index.tsx'
import { oublierTout, vers } from '../api.ts'
import { jouer, lireEtat, recommencer } from '../lecteur/moteur.ts'
import { lireColle } from '../pages/ajouter.tsx'
import { oublierFiltres } from '../pages/Bibliotheque.tsx'
import { oublierLots } from '../pages/lots.ts'
import { oublierPlaylists, placerAvant } from '../pages/suivi.ts'
import { FauxPlaylists } from './playlists-faux.ts'

const p = (i: number, x: Partial<Piste> = {}): Piste => ({ id: `p${i}`, titre: `Titre ${i}`, artiste: 'Brume', artisteId: 'ar1', album: 'Quai', albumId: 'al1', duree: 65, qualite: 'flac', ...x })
const c = (n: number, x: Partial<PisteCat> = {}): PisteCat => ({ cat: n, titre: `Cat ${n}`, artiste: 'Givre', artisteCat: 5, album: 'Neige', albumCat: 7, duree: 200, extrait: true, ...x })
const r = (i: number): RangeePlaylist => ({ cle: `k${i}`, piste: p(i) })
const trou = (n: number, cat?: number): RangeePlaylist => ({ cle: `t${n}`, manque: { artiste: 'Givre', titre: `Cat ${n}`, cat } })

const Pleine = bloc.Full!
let link: FakeLink
let faux: FauxPlaylists
let demandes: string[]
let retenue: Promise<unknown> | null
let apercu: ApercuImport
beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '#/')
  oublierTout()
  oublierLots()
  oublierFiltres()
  oublierPlaylists()
  recommencer()
  link = new FakeLink()
  setLink(link)
  demandes = []
  retenue = null
  faux = new FauxPlaylists((id) => p(Number(id.slice(1))), (v) => act(() => link.emit('musique:playlists', { v })))
  faux.poser('m1', 'Route', [r(1), r(2), trou(1), r(3)])
  faux.poser('j1', 'Jazz', [r(7)], 'jellyfin')
  link.respond = async (_, action, d) => {
    if (!action.startsWith('playlist')) return null
    await retenue
    return faux.agir(action, d)
  }
  link.emit('musique:playlists', { v: 1 })
  // jsdom ne mesure rien : une zone de 800 px, pour que le doigt ne soit pas « au bord ».
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 800, left: 0, right: 0, width: 0, height: 800, x: 0, y: 0, toJSON: () => ({}) })
  for (const m of ['play', 'pause', 'load'] as const) vi.spyOn(HTMLMediaElement.prototype, m).mockImplementation((() => Promise.resolve()) as never)
  vi.stubGlobal('fetch', async (u: string) => {
    demandes.push(u)
    const ch = new URL(u, 'http://x').pathname.replace('/api/b/musique/', '')
    const x = ch === 'playlists' ? faux.liste() : ch === 'playlists/apercu' ? apercu : ch.startsWith('playlist/') ? faux.page(ch.slice(9))
      : ch === 'titres' ? { items: [p(1), p(9)], total: 2, debut: 0 }
      : ch === 'album/al1' ? { album: { id: 'al1', titre: 'Quai', artiste: 'Brume' }, pistes: [p(1), p(8)] }
      : ch === 'catalogue/album/7' ? { album: { cat: 7, titre: 'Neige', artiste: 'Givre', artisteCat: 5 }, pistes: [c(1), c(2, { locale: p(2) })] } : undefined
    return x === undefined ? new Response(JSON.stringify({ error: 'Introuvable.' }), { status: 404 }) : new Response(JSON.stringify(x))
  })
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ouvrir = async (id = 'm1', nom = 'Titre 1, Brume') => {
  const v = render(<Pleine id={`playlist:${id}`} />)
  await screen.findByRole('row', { name: nom })
  return v
}
const ordre = () => [...document.querySelectorAll<HTMLElement>('[data-cle]')].map((e) => e.dataset.cle)
const poignee = (t: string) => screen.getByRole('button', { name: `Déplacer ${t} (flèches haut et bas)` })
const menu = async (t: string, choix: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Plus de choix pour ${t}` }))
  await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: choix })))
}
const actes = (nom: string) => link.acts.filter((a) => a.action === nom).map((a) => a.data)
/** jsdom n'a pas de PointerEvent complet : un MouseEvent du même nom porte la position. */
const doigt = (el: Element, type: 'down' | 'move' | 'up' | 'cancel', clientY = 0) => fireEvent(el, new MouseEvent(`pointer${type}`, { bubbles: true, cancelable: true, button: 0, clientY }))
const glisser = (t: string, dy: number, fin: 'up' | 'cancel' = 'up') => {
  const b = poignee(t)
  doigt(b, 'down', 300)
  doigt(b, 'move', 300 + dy)
  return act(async () => void doigt(b, fin))
}

describe('réordonner', () => {
  it('place une ligne avant une autre, sans se perdre', () => {
    const l = [r(1), r(2), r(3)]
    const cles = (x: RangeePlaylist[]) => x.map((y) => y.cle).join()
    expect([cles(placerAvant(l, 'k3', 'k1')), cles(placerAvant(l, 'k1', null)), cles(placerAvant(l, 'k1', 'parti')), cles(placerAvant(l, 'parti', 'k1'))]).toEqual(['k3,k1,k2', 'k2,k3,k1', 'k1,k2,k3', 'k1,k2,k3'])
  })
  it('les manquants gardent leur place, et tout se voit avant la réponse du serveur', async () => {
    await ouvrir()
    expect(ordre()).toEqual(['k1', 'k2', 't1', 'k3'])
    let ok = () => {}
    retenue = new Promise<void>((f) => (ok = f))
    await glisser('Titre 1', 108) // deux lignes de 54 px
    expect(ordre()).toEqual(['k2', 't1', 'k1', 'k3'])
    expect(actes('playlistDeplacer')).toEqual([{ id: 'm1', version: '1', cle: 'k1', avant: 'k3' }])
    // Une deuxième modification attend la version de la première.
    await menu('Titre 3', 'Monter')
    expect(ordre()).toEqual(['k2', 't1', 'k3', 'k1'])
    expect(actes('playlistDeplacer')).toHaveLength(1)
    await act(async () => ok())
    await waitFor(() => expect(actes('playlistDeplacer')[1]).toEqual({ id: 'm1', version: '2', cle: 'k3', avant: 'k1' }))
    await waitFor(() => expect(faux.de('m1').rangees.map((x) => x.cle)).toEqual(['k2', 't1', 'k3', 'k1']))
    expect(ordre()).toEqual(['k2', 't1', 'k3', 'k1'])
  })
  it('un geste interrompu ou Échap ne change rien, et ne quitte pas la page', async () => {
    await ouvrir()
    await glisser('Titre 1', 108, 'cancel')
    doigt(poignee('Titre 1'), 'down', 300)
    doigt(poignee('Titre 1'), 'move', 400)
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
    await act(async () => void doigt(poignee('Titre 1'), 'up'))
    expect(link.acts).toEqual([])
    expect(ordre()).toEqual(['k1', 'k2', 't1', 'k3'])
  })
  it('au clavier : la poignée et Alt + flèche déplacent, le focus suit, la place est annoncée', async () => {
    await ouvrir()
    poignee('Titre 1').focus()
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' }))
    expect(ordre()).toEqual(['k2', 'k1', 't1', 'k3'])
    expect(document.activeElement).toBe(poignee('Titre 1'))
    expect(screen.getByText('Titre 1, place 2 sur 4')).toBeTruthy()
    const l = screen.getByRole('row', { name: 'Titre 3, Brume' })
    l.focus()
    await act(async () => void fireEvent.keyDown(l, { key: 'ArrowUp', altKey: true }))
    expect(ordre()).toEqual(['k2', 'k1', 'k3', 't1'])
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Delete' }))
    expect(ordre()).toEqual(['k2', 'k1', 't1'])
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Cat 1')
  })
  it('430 titres : peu de lignes dans la page, et la ligne tenue reste même hors de l’écran', async () => {
    faux.poser('m9', 'Longue', Array.from({ length: 430 }, (_, i) => r(i)))
    await ouvrir('m9')
    const n = () => document.querySelectorAll('[data-cle]').length
    expect(n()).toBeLessThan(40)
    const zone = document.querySelector<HTMLElement>('.mu-defile')!
    const b = poignee('Titre 1')
    doigt(b, 'down', 300)
    zone.scrollTop = 200 * 54
    await act(async () => {
      fireEvent.scroll(zone)
      await new Promise((f) => setTimeout(f, 60))
    })
    expect(poignee('Titre 1')).toBe(b)
    expect(n()).toBeLessThan(41)
    doigt(b, 'move', 300)
    await act(async () => void doigt(b, 'up'))
    expect(faux.de('m9').rangees[201].cle).toBe('k1')
  })
})

describe('refus et modifications d’ailleurs', () => {
  it('le serveur refuse : la ligne revient, avec sa phrase', async () => {
    await ouvrir()
    link.respond = () => { throw new Error('Le disque est plein.') }
    await menu('Titre 2', 'Retirer de la playlist')
    expect((await screen.findByRole('alert')).textContent).toContain('Le disque est plein.')
    expect(ordre()).toEqual(['k1', 'k2', 't1', 'k3'])
  })
  it('version périmée : le dit et montre la vraie liste', async () => {
    await ouvrir()
    faux.ailleurs('m1', [r(3), r(5)])
    await menu('Titre 2', 'Retirer de la playlist')
    expect((await screen.findByRole('alert')).textContent).toContain('a changé ailleurs')
    await waitFor(() => expect(ordre()).toEqual(['k3', 'k5']))
  })
  it('un titre arrivé ailleurs relit la page', async () => {
    await ouvrir()
    faux.ailleurs('m1', [r(1), r(2), { cle: 't1', piste: p(40) }, r(3)])
    act(() => link.emit('musique:playlists', { v: 99 }))
    await screen.findByRole('row', { name: 'Titre 40, Brume' })
  })
  it('ce qui joue ne bouge pas quand on modifie la playlist en cours', async () => {
    await ouvrir()
    act(() => jouer([p(1), p(2), p(3)], { index: 1, source: { type: 'playlist', id: 'm1' } }))
    const avant = lireEtat()
    const n = vi.mocked(HTMLMediaElement.prototype.pause).mock.calls.length
    await menu('Titre 2', 'Retirer de la playlist')
    await glisser('Titre 1', 108)
    const apres = lireEtat()
    expect([apres.piste, apres.index, apres.file, apres.enLecture]).toEqual([avant.piste, avant.index, avant.file, avant.enLecture])
    expect(vi.mocked(HTMLMediaElement.prototype.pause).mock.calls.length).toBe(n)
  })
})

describe('retirer, renommer, supprimer', () => {
  it('retire puis annule', async () => {
    await ouvrir()
    await menu('Titre 2', 'Retirer de la playlist')
    expect(ordre()).toEqual(['k1', 't1', 'k3'])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Annuler' })))
    await waitFor(() => expect(ordre()).toEqual(['k1', 'k2', 't1', 'k3']))
  })
  it('un déplacement efface l’« Annuler » du retrait d’avant', async () => {
    await ouvrir()
    await menu('Titre 2', 'Retirer de la playlist')
    await glisser('Titre 1', 54)
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull()
  })
  it('renomme sur place ; Échap laisse le nom ; un nom pris revient', async () => {
    await ouvrir()
    await menuPlaylist('Renommer')
    const champ = () => screen.getByRole('textbox', { name: 'Nom de la playlist' })
    fireEvent.change(champ(), { target: { value: 'Autre' } })
    fireEvent.keyDown(champ(), { key: 'Escape' })
    expect(link.acts).toEqual([])
    await menuPlaylist('Renommer')
    fireEvent.change(champ(), { target: { value: 'Autoroute' } })
    await act(async () => void fireEvent.keyDown(champ(), { key: 'Enter' }))
    expect(actes('playlistRenommer')).toEqual([{ id: 'm1', nom: 'Autoroute' }])
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Autoroute')
    await menuPlaylist('Renommer')
    fireEvent.change(champ(), { target: { value: 'jazz' } })
    await act(async () => void fireEvent.keyDown(champ(), { key: 'Enter' }))
    await screen.findByText('Une playlist porte déjà ce nom.')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Autoroute')
  })
  it('supprime, puis la ramène', async () => {
    const v = await ouvrir()
    await menuPlaylist('Supprimer la playlist')
    expect(location.hash).toBe(vers('playlists'))
    v.rerender(<Pleine id="playlists" />)
    await screen.findByText('1 playlist')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Annuler' })))
    expect(location.hash).toBe(vers('playlist:m1'))
    expect(faux.fiches.map((f) => f.nom).sort()).toEqual(['Jazz', 'Route'])
  })
  it('la note sur Finamp : seulement pour celles du majordome', async () => {
    const v = await ouvrir()
    expect(screen.getAllByText(/Finamp/)).toHaveLength(1)
    v.unmount()
    await ouvrir('j1', 'Titre 7, Brume')
    expect(screen.queryByText(/Finamp/)).toBeNull()
  })
})
const menuPlaylist = async (choix: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Modifier la playlist' }))
  await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: choix })))
}

describe('les manquants', () => {
  it('montrent leur téléchargement, et ne se demandent en bloc qu’après confirmation', async () => {
    faux.poser('m2', 'Trous', [r(1), trou(1), trou(2, 2), trou(3)])
    await ouvrir('m2')
    fireEvent.click(screen.getByRole('button', { name: 'Télécharger les 3 manquants' }))
    expect(screen.getByRole('group', { name: /ces 3 titres/ })).toBeTruthy()
    expect(actes('playlistTelecharger')).toEqual([])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui, télécharger' })))
    expect(actes('playlistTelecharger')).toEqual([{ id: 'm2' }])
    await screen.findByText('3 titres en route')
    // Retrouvées par le nom, ou par l'id du catalogue.
    const d = (n: number, x: Partial<Demande>): Demande => ({ id: `d${n}`, cat: c(n), etat: 'telecharge', le: 1, ...x })
    act(() => link.emit('musique:telechargements', [d(1, { progres: 0.4 }), d(2, { etat: 'attente', cat: c(2, { titre: 'Autrement écrit' }) })]))
    expect(within(screen.getByRole('row', { name: /^Cat 1/ })).getByText('40 %')).toBeTruthy()
    expect(within(screen.getByRole('row', { name: /^Cat 2/ })).getByText('En attente')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Télécharger le manquant' })).toBeTruthy()
  })
  it('avec son id du catalogue, un manquant se demande sans chercher', async () => {
    faux.poser('m2', 'Trous', [r(1), trou(2, 2)])
    await ouvrir('m2')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Télécharger Cat 2' })))
    expect(actes('telecharger')).toEqual([{ type: 'piste', cat: 2 }])
    expect(demandes.some((u) => u.includes('chercher'))).toBe(false)
  })
})

describe('ajouter à une playlist', () => {
  const fen = () => within(screen.getByRole('dialog'))
  it('depuis un titre ; dit quand il y est déjà ; Échap ferme et rend le focus', async () => {
    render(<Pleine id="titres" />)
    await screen.findByRole('row', { name: 'Titre 1, Brume' })
    await menu('Titre 1', 'Ajouter à une playlist')
    await act(async () => fireEvent.click(await fen().findByRole('button', { name: /Jazz/ })))
    expect(actes('playlistAjouter')).toEqual([{ id: 'j1', titres: [{ piste: 'p1' }], telecharger: false }])
    await screen.findByText('Ajoutée à « Jazz »')
    expect(screen.queryByRole('dialog')).toBeNull()
    await menu('Titre 1', 'Ajouter à une playlist')
    await act(async () => fireEvent.click(await fen().findByRole('button', { name: /Route/ })))
    await screen.findByText('Déjà dans « Route »')
    screen.getByRole('button', { name: 'Plus de choix pour Titre 9' }).focus()
    await menu('Titre 9', 'Ajouter à une playlist')
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Escape' })).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Plus de choix pour Titre 9')
  })
  it('une playlist déjà lue qui contient le titre le montre d’avance', async () => {
    const v = await ouvrir()
    v.rerender(<Pleine id="titres" />)
    await screen.findByRole('row', { name: 'Titre 1, Brume' })
    await menu('Titre 1', 'Ajouter à une playlist')
    expect((await fen().findByRole('button', { name: /Route.*Déjà dedans/ }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('un refus reste dans la fenêtre', async () => {
    render(<Pleine id="titres" />)
    await screen.findByRole('row', { name: 'Titre 1, Brume' })
    await menu('Titre 1', 'Ajouter à une playlist')
    link.respond = () => { throw new Error('déconnecté') }
    await act(async () => fireEvent.click(await fen().findByRole('button', { name: /Jazz/ })))
    expect(fen().getByRole('alert').textContent).toContain('Pas de lien')
  })
  it('rien trouvé : la fenêtre reste et le dit, sans prétendre que c’était déjà là', async () => {
    render(<Pleine id="titres" />)
    await screen.findByRole('row', { name: 'Titre 1, Brume' })
    await menu('Titre 1', 'Ajouter à une playlist')
    link.respond = () => ({ id: 'j1', version: '1', ajoutes: 0, deja: 0, introuvables: 1 })
    await act(async () => fireEvent.click(await fen().findByRole('button', { name: /Jazz/ })))
    expect(fen().getByRole('alert').textContent).toContain('Introuvable')
  })
  it('un album au complet, avec ce qui y était déjà', async () => {
    render(<Pleine id="album:al1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter à une playlist' }))
    await act(async () => fireEvent.click(await fen().findByRole('button', { name: /Route/ })))
    expect(actes('playlistAjouter')).toEqual([{ id: 'm1', titres: [{ piste: 'p1' }, { piste: 'p8' }], telecharger: false }])
    await screen.findByText('1 titre ajouté à « Route », 1 déjà là')
  })
  it('du catalogue : prévient que ça se télécharge, et prend la copie qu’on a', async () => {
    render(<Pleine id="cat-album:7" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter à une playlist' }))
    expect(fen().getByText(/1 titre à télécharger/)).toBeTruthy()
    await act(async () => fireEvent.click(await fen().findByRole('button', { name: /Route/ })))
    expect(actes('playlistAjouter')).toEqual([{ id: 'm1', titres: [{ cat: 1 }, { piste: 'p2' }], telecharger: true }])
  })
  it('la chanson en cours, depuis la page de lecture', async () => {
    render(<Pleine id="lecture" />)
    act(() => jouer([p(9)], { source: { type: 'tout' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter à une playlist' }))
    fireEvent.click(await fen().findByRole('button', { name: 'Nouvelle playlist' }))
    fireEvent.change(fen().getByLabelText('Nom'), { target: { value: 'Neuve' } })
    await act(async () => fireEvent.click(fen().getByRole('button', { name: 'Créer' })))
    expect(actes('playlistCreer')).toEqual([{ nom: 'Neuve', titres: [{ piste: 'p9' }], telecharger: false }])
    await screen.findByText('« Neuve » créée avec Titre 9')
  })
})

describe('nouvelle playlist', () => {
  const fen = () => within(screen.getByRole('dialog'))
  const debut = async () => {
    render(<Pleine id="playlists" />)
    await screen.findByText('2 playlists')
    fireEvent.click(screen.getAllByRole('button', { name: 'Nouvelle playlist' })[0])
  }
  it('reconnaît un lien ou une liste', () => {
    expect([lireColle(' '), lireColle(' https://open.spotify.com/playlist/x '), lireColle('Brume - Quai\nGivre - Neige')]).toEqual([null, { lien: 'https://open.spotify.com/playlist/x' }, { texte: 'Brume - Quai\nGivre - Neige' }])
  })
  it('avec un nom seulement', async () => {
    await debut()
    expect(document.activeElement).toBe(fen().getByLabelText('Nom'))
    await act(async () => fireEvent.click(fen().getByRole('button', { name: 'Créer' })))
    expect(fen().getByRole('alert').textContent).toBe('Donne-lui un nom.')
    fireEvent.change(fen().getByLabelText('Nom'), { target: { value: 'route' } })
    await act(async () => fireEvent.click(fen().getByRole('button', { name: 'Créer' })))
    expect(fen().getByRole('alert').textContent).toBe('Une playlist porte déjà ce nom.')
    fireEvent.change(fen().getByLabelText('Nom'), { target: { value: 'Neuve' } })
    await act(async () => fireEvent.click(fen().getByRole('button', { name: 'Créer' })))
    expect(location.hash).toMatch(/playlist%3Am\d/)
  })
  it('d’un lien : l’aperçu compte, Entrée ne télécharge rien, et le bouton dit combien', async () => {
    apercu = { nom: 'Été', titres: [{ artiste: 'Brume', titre: 'Titre 1', ici: p(1) }, { artiste: 'Givre', titre: 'Cat 1', cat: c(1) }, { artiste: 'X', titre: 'Perdue' }], tronque: true }
    await debut()
    fireEvent.change(fen().getByLabelText(/Remplir avec/), { target: { value: 'https://open.spotify.com/playlist/abc' } })
    await act(async () => fireEvent.click(fen().getByRole('button', { name: 'Voir l’aperçu' })))
    expect(fen().getAllByRole('listitem').slice(0, 3).map((e) => e.textContent)).toEqual(['1 déjà là', '1 à télécharger', '1 introuvable'])
    expect(fen().getByText(/seulement les 3 premiers/)).toBeTruthy()
    expect((fen().getByLabelText('Nom') as HTMLInputElement).value).toBe('Été')
    await act(async () => void fireEvent.submit(document.querySelector('#mu-nouvelle')!))
    expect(link.acts).toEqual([])
    await act(async () => fireEvent.click(fen().getByRole('button', { name: 'Créer et télécharger 1 titre' })))
    expect(actes('playlistCreer')).toEqual([{ nom: 'Été', titres: [{ piste: 'p1' }, { cat: 1 }, { artiste: 'X', titre: 'Perdue' }], telecharger: true, source: 'https://open.spotify.com/playlist/abc' }])
  })
})
