import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { Accueil, Demande, Piste, PisteCat, Recherche } from '../../types.ts'
import bloc from '../index.tsx'
import { mmss, oublierTout, vers } from '../api.ts'
import { bascule, jouer, lireEtat, recommencer } from '../lecteur/moteur.ts'
import { oublierFiltres } from '../pages/Bibliotheque.tsx'
import { dessin } from '../pages/dessin.ts'
import { rangeesAlbum } from '../pages/Details.tsx'
import { meilleur } from '../pages/Playlist.tsx'
import { LETTRES, Lot, lettreDe, oublierLots } from '../pages/lots.ts'
import { lirePage } from '../pages/Pleine.tsx'
import { oublierRecherche } from '../pages/Recherche.tsx'
import { oublierPlaylists } from '../pages/suivi.ts'

const p = (i: number, x: Partial<Piste> = {}): Piste => ({ id: `p${i}`, titre: `Titre ${i}`, artiste: 'Brume', artisteId: 'ar1', album: 'Quai', albumId: 'al1', duree: 65, qualite: 'flac', ...x })
const c = (n: number, x: Partial<PisteCat> = {}): PisteCat => ({ cat: n, titre: `Cat ${n}`, artiste: 'Givre', artisteCat: 5, album: 'Neige', albumCat: 7, duree: 200, extrait: true, ...x })
const ACCUEIL: Accueil = {
  recents: [{ id: 'al1', titre: 'Quai', artiste: 'Brume' }], ajoutes: [], playlists: [{ id: 'pl1', nom: 'Route', pistes: 3 }], plusJouees: [p(1)], aimes: 2,
  total: { pistes: 42496, albums: 3413, artistes: 1204 },
}
const Pleine = bloc.Full!
let link: FakeLink
let demandes: string[]
let repondre: (chemin: string, q: URLSearchParams) => unknown

beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '#/')
  oublierTout()
  oublierLots()
  oublierFiltres()
  oublierRecherche()
  oublierPlaylists()
  recommencer()
  link = new FakeLink()
  setLink(link)
  demandes = []
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  repondre = (ch) => (ch === 'accueil' ? ACCUEIL : ch === 'playlists' ? ACCUEIL.playlists : undefined)
  vi.stubGlobal('fetch', async (u: string) => {
    demandes.push(u)
    const x = new URL(u, 'http://x')
    const r = await repondre(x.pathname.replace('/api/b/musique/', ''), x.searchParams)
    return r === undefined ? new Response(JSON.stringify({ error: 'Introuvable.' }), { status: 404 }) : new Response(JSON.stringify(r))
  })
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const page = (n: number, debut: number, total: number, f: (i: number) => unknown) => ({ items: Array.from({ length: Math.min(n, total - debut) }, (_, i) => f(debut + i)), total, debut })

describe('petites choses', () => {
  it('écrit les durées et lit les pages', () => {
    expect([mmss(65), mmss(3725), mmss(NaN)]).toEqual(['1:05', '1:02:05', '0:00'])
    expect([lirePage(''), lirePage('album:a:b')]).toEqual([['accueil', ''], ['album', 'a:b']])
  })
  it('classe comme Jellyfin : sans article ni accent', () => {
    expect(['The Beatles', 'Écume', '50 Cent', 'A-ha', '…Trail'].map(lettreDe)).toEqual(['B', 'E', '#', 'A', 'T'])
  })
  it('dessine toujours la même pochette pour le même nom, sans couleur en dur', () => {
    expect(dessin('Quai')).toEqual(dessin(' quai '))
    expect(dessin('Quai')).not.toEqual(dessin('Marée'))
    expect(dessin('Quai').every((t) => /^[a-z0-9-]+$/.test(t.c) && t.c !== 'flag')).toBe(true)
  })
  it('sépare les disques', () => {
    expect(rangeesAlbum([p(1, { disque: 1 }), p(2, { disque: 2 })]).map((r) => r.type)).toEqual(['disque', 'piste', 'disque', 'piste'])
    expect(rangeesAlbum([p(1), p(2)]).map((r) => r.type)).toEqual(['piste', 'piste'])
  })
  it('ne prend jamais une version en concert ni un autre artiste pour un manquant', () => {
    const m = { artiste: 'Givre', titre: 'Le port', rang: 1 }
    expect(meilleur(m, [c(1, { titre: 'Le port (Live)' }), c(2, { titre: 'Le Port', artiste: 'Autre' })])).toBeUndefined()
    expect(meilleur(m, [c(1, { titre: 'Le port (Live)' }), c(3, { titre: 'Le Port (feat. Lune)' })])?.cat).toBe(3)
  })
  it('trouve une lettre dans une très longue liste en lisant peu de pages', async () => {
    const total = 42_000
    repondre = (_, q) => page(100, Number(q.get('debut')), total, (i) => ({ nom: `${LETTRES[Math.floor((i / total) * 27)]}${i}` }))
    const lot = new Lot<{ nom: string }>('artistes')
    const i = await lot.trouverLettre('M', (x) => x.nom)
    expect(lot.at(i)!.nom[0]).toBe('M')
    expect(lot.at(i - 1)?.nom[0] ?? 'L').toBe('L')
    expect(demandes.length).toBeLessThan(14)
  })
})

describe('accueil et carte', () => {
  it('montre les chiffres, et relit depuis le cache au retour', async () => {
    const r = render(<Pleine id="" />)
    await screen.findByText(/42.496 titres/)
    r.unmount()
    render(<Pleine id="accueil" />)
    expect(screen.getByText(/42.496 titres/)).toBeTruthy()
    expect(demandes.filter((u) => u.endsWith('/accueil'))).toHaveLength(1)
  })
  it('dit l’erreur et permet de réessayer', async () => {
    repondre = () => undefined
    render(<Pleine id="accueil" />)
    expect((await screen.findByRole('alert')).textContent).toContain('Introuvable.')
    repondre = () => ACCUEIL
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    await screen.findByText(/42.496 titres/)
  })
  it('les playlists passent en premier ; « Reprendre » repart la chanson arrêtée', async () => {
    const r = render(<Pleine id="accueil" />)
    const listes = await screen.findByRole('region', { name: 'Tes playlists' })
    await within(listes).findByText('Route')
    expect(listes.compareDocumentPosition(screen.getByRole('region', { name: 'Ta musique' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Reprendre/ })).toBeNull()
    act(() => { jouer([p(1)], { source: { type: 'liste' } }); bascule() })
    act(() => void fireEvent.click(screen.getByRole('button', { name: /Reprendre/ })))
    expect(lireEtat().enLecture).toBe(true)
    expect(screen.queryByRole('button', { name: /Reprendre/ })).toBeNull()
    r.unmount()
  })
  it('la carte mélange tout', async () => {
    const Card = bloc.Card!
    repondre = (ch) => (ch === 'melange' ? { pistes: [p(1), p(2)], reste: 9 } : ch === 'mix' ? null : ACCUEIL)
    render(<Card />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Mélanger tout' })))
    await waitFor(() => expect(lireEtat().file.length).toBeGreaterThan(0))
    expect(demandes.some((u) => u.endsWith('/melange'))).toBe(true)
  })
})

describe('les titres', () => {
  beforeEach(() => {
    repondre = (ch, q) => (ch === 'titres' ? page(100, Number(q.get('debut')), 42_000, (i) => p(i)) : ch === 'playlists' ? [] : undefined)
  })
  it('garde la vraie longueur avec peu de lignes, et lit au double clic', async () => {
    render(<Pleine id="titres" />)
    await screen.findByRole('row', { name: 'Titre 3, Brume' })
    const g = screen.getByRole('grid')
    expect(g.getAttribute('aria-rowcount')).toBe('42000')
    expect(parseInt(g.querySelector<HTMLElement>('.mu-long')!.style.height)).toBe(42_000 * 54)
    expect(within(g).getAllByRole('row').length).toBeLessThan(40)
    fireEvent.doubleClick(screen.getByRole('row', { name: 'Titre 3, Brume' }))
    expect(lireEtat().piste?.id).toBe('p3')
    expect(lireEtat().index).toBe(3)
  })
  it('se conduit au clavier', async () => {
    render(<Pleine id="titres" />)
    const l = await screen.findByRole('row', { name: 'Titre 0, Brume' })
    l.focus()
    fireEvent.keyDown(l, { key: 'ArrowDown' })
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Titre 1, Brume'))
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
    expect(lireEtat().piste?.id).toBe('p1')
  })
  it('ouvre le menu, ajoute à la file, et Échap ferme sans quitter la page', async () => {
    render(<Pleine id="titres" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Plus de choix pour Titre 2' }))
    const m = screen.getByRole('menu')
    expect(fireEvent.keyDown(within(m).getAllByRole('menuitem')[0], { key: 'Escape' })).toBe(false)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Plus de choix pour Titre 2' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ajouter à la file' }))
    expect(lireEtat().file.map((x) => x.id)).toEqual(['p2'])
    expect(screen.getByText('Ajoutée à la file')).toBeTruthy()
  })
  it('le cœur change tout de suite, et revient si le serveur refuse', async () => {
    render(<Pleine id="titres" />)
    link.respond = () => { throw new Error('Jellyfin ne répond pas') }
    fireEvent.click(await screen.findByRole('button', { name: 'Aimer Titre 1' }))
    expect(screen.getByRole('button', { name: 'Ne plus aimer Titre 1' })).toBeTruthy()
    await screen.findByText('Jellyfin ne répond pas')
    expect(screen.getByRole('button', { name: 'Aimer Titre 1' })).toBeTruthy()
    link.respond = () => null
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Aimer Titre 1' })))
    expect(link.acts.at(-1)).toEqual({ topic: 'musique', action: 'aimer', data: { id: 'p1', aime: true } })
  })
})

describe('chercher et télécharger', () => {
  const R = (q: string, x: Partial<Recherche> = {}): Recherche => ({ q, ici: { pistes: [p(1)], albums: [], artistes: [] }, catalogue: { pistes: [c(1), c(2, { locale: p(1) })], albums: [], artistes: [] }, ...x })
  const taper = (v: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: v } })

  it('ignore une réponse en retard', async () => {
    const attente: Record<string, (r: Recherche) => void> = {}
    repondre = (ch, q) => (ch === 'chercher' ? new Promise((ok) => (attente[q.get('q')!] = ok)) : [])
    render(<Pleine id="recherche" />)
    taper('abc')
    await waitFor(() => expect(attente.abc).toBeTruthy())
    taper('abcd')
    await waitFor(() => expect(attente.abcd).toBeTruthy())
    await act(async () => attente.abcd(R('abcd', { ici: { pistes: [p(9)], albums: [], artistes: [] }, catalogue: null })))
    await screen.findByText('Titre 9')
    await act(async () => attente.abc(R('abc')))
    expect(screen.queryByText('Titre 1')).toBeNull()
  })
  it('▶ demande la chanson et joue l’extrait ; ce que l’utilisateur a n’est pas offert deux fois', async () => {
    repondre = (ch) => (ch === 'chercher' ? R('neige') : [])
    render(<Pleine id="recherche" />)
    taper('neige')
    const cat = await screen.findByRole('region', { name: 'À télécharger' })
    expect(within(cat).queryByText('Cat 2')).toBeNull()
    await act(async () => fireEvent.click(within(cat).getByRole('button', { name: 'Lire Cat 1' })))
    expect(link.acts).toEqual([{ topic: 'musique', action: 'telecharger', data: { type: 'piste', cat: 1 } }])
    expect(lireEtat().extrait?.cat).toBe(1)
    const d: Demande = { id: 'd', cat: c(1), etat: 'telecharge', progres: 0.42, le: 1 }
    act(() => link.emit('musique:telechargements', [d]))
    expect(within(cat).getByText('42 %')).toBeTruthy()
    await act(async () => fireEvent.click(within(cat).getByRole('button', { name: 'Lire Cat 1' })))
    expect(link.acts).toHaveLength(1)
  })
  it('catalogue muet : la bibliothèque reste là', async () => {
    repondre = (ch) => (ch === 'chercher' ? R('quai', { catalogue: null }) : [])
    render(<Pleine id="recherche" />)
    taper('quai')
    await screen.findByText('Titre 1')
    expect(screen.getByRole('alert').textContent).toContain('Le catalogue ne répond pas')
  })
  it('confirme une discographie avec le nombre d’albums', async () => {
    repondre = (ch) => (ch === 'catalogue/artiste/5' ? { artiste: { cat: 5, nom: 'Givre' }, albums: [1, 2, 3].map((n) => ({ cat: n, titre: `A${n}`, artiste: 'Givre', artisteCat: 5 })), pistes: [] } : [])
    render(<Pleine id="cat-artiste:5" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Toute la discographie' }))
    expect(link.acts).toEqual([])
    expect(screen.getByRole('group', { name: /les 3 albums/ })).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Oui, tout' })))
    expect(link.acts[0]).toEqual({ topic: 'musique', action: 'telecharger', data: { type: 'artiste', cat: 5 } })
  })
  it('un manquant se télécharge par sa vraie fiche du catalogue', async () => {
    repondre = (ch) =>
      ch === 'playlist/pl1' ? { playlist: { id: 'pl1', nom: 'Route', pistes: 1 }, pistes: [p(1)], manquants: [{ artiste: 'Givre', titre: 'Cat 1', rang: 1 }], rangees: [{ cle: 'a', manque: { artiste: 'Givre', titre: 'Cat 1' } }, { cle: 'b', piste: p(1) }], version: '1' } : ch === 'chercher' ? R('x') : []
    render(<Pleine id="playlist:pl1" />)
    const b = await screen.findByRole('button', { name: 'Télécharger Cat 1' })
    await act(async () => fireEvent.click(b))
    await waitFor(() => expect(link.acts[0]?.data).toEqual({ type: 'piste', cat: 1 }))
  })
  it('téléchargements : progrès, YouTube en attendant mieux, et les gestes de chaque état', async () => {
    render(<Pleine id="telechargements" />)
    const d = (id: string, x: Partial<Demande>): Demande => ({ id, cat: c(Number(id)), etat: 'attente', le: Number(id), ...x })
    act(() => link.emit('musique:telechargements', [
      d('1', { etat: 'telecharge', progres: 0.5, source: 'soulseek' }), d('2', { etat: 'echec' }), d('3', { etat: 'prete', source: 'youtube', qualite: 'youtube', chercheMieux: true, piste: p(3) }),
    ]))
    const l = (n: number) => within(screen.getByRole('listitem', { name: `Cat ${n}, Givre` }))
    expect(l(1).getByText('50 %')).toBeTruthy()
    expect(l(3).getByText('Copie YouTube, FLAC encore cherché')).toBeTruthy()
    await act(async () => fireEvent.click(l(1).getByRole('button', { name: 'Annuler' })))
    await act(async () => fireEvent.click(l(2).getByRole('button', { name: 'Réessayer' })))
    fireEvent.click(l(3).getByRole('button', { name: 'Mauvaise version' }))
    await act(async () => fireEvent.click(l(3).getByRole('button', { name: 'Oui' })))
    expect(link.acts.map((a) => a.action)).toEqual(['annuler', 'reessayer', 'mauvaise'])
  })
})

describe('retrouver sa place', () => {
  it('la position revient avec l’historique, pas sur une nouvelle visite', async () => {
    repondre = (ch, q) => (ch === 'titres' ? page(100, Number(q.get('debut')), 5000, (i) => p(i)) : [])
    location.hash = vers('titres')
    const r = render(<Pleine id="titres" />)
    await screen.findByText('Titre 3')
    const zone = () => document.querySelector<HTMLElement>('.mu-defile')!
    zone().scrollTop = 900
    fireEvent.scroll(zone())
    const etat = history.state
    r.unmount()
    history.replaceState(null, '')
    const r2 = render(<Pleine id="titres" />)
    expect(zone().scrollTop).toBe(0)
    r2.unmount()
    history.replaceState(etat, '')
    render(<Pleine id="titres" />)
    expect(zone().scrollTop).toBe(900)
  })
})
