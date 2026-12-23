import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { Accueil, Fiche, Titre } from '../../server/types.ts'
import bloc from '../index.tsx'
import { duree, endroit } from '../outils.ts'

const T = (n: number, x: Partial<Titre> = {}): Titre => ({ cle: `film:${n}`, sorte: 'film', tmdb: n, titre: `Film ${n}`, annee: 2020, note: 7.5, chezToi: true, ...x })
const ACCUEIL: Accueil = {
  etat: 'ok', tirage: 1, cherche: false, reprendre: [T(1, { avance: 0.5, episode: 'S5 É3' })], categories: [{ id: 'comedie-action', nom: 'Comédie d’action', nb: 19 }],
  rayons: [{ id: 'a', nom: 'Le grand coup', ou: 'chez-toi', theme: 'braquage', titres: [T(2)] }, { id: 'b', nom: 'Si tu as aimé X', ou: 'decouvrir', titres: [T(3, { chezToi: false })] }],
}
const FICHE: Fiche = { ...T(3, { chezToi: false }), resume: 'Un résumé.', genres: ['Action'], avec: [], de: [], bande: { cle: 'abcdefghijk', nom: 'VF' }, semblables: [] }
const Pleine = bloc.Full!
let link: FakeLink
let fiche: Fiche
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
  fiche = FICHE
  link.emit('cinema:accueil:tout', ACCUEIL)
  link.emit('cinema:teles', { liste: [{ id: 'S1', nom: 'Alex', modele: 'Roku', repond: true, allumee: true }], choisie: 'S1', cherche: false, aCherche: true })
  link.respond = (_, a) => (a === 'fiche' ? fiche : a === 'categorie' ? { id: 'comedie-action', nom: 'Comédie d’action', chezToi: [T(5)], decouvrir: [] } : a === 'surprise' ? T(9) : a === 'ouvrir' ? { joue: true, message: 'C’est parti sur Alex.' } : null)
})
afterEach(() => { cleanup(); setLink(null) })

describe('Cinéma (écran)', () => {
  it('adresses et durées', () => {
    expect(endroit('')).toEqual({ vue: 'accueil' })
    expect(endroit('serie/12')).toEqual({ vue: 'titre', cle: 'serie:12', sorte: 'serie' })
    expect(endroit('film/x')).toEqual({ vue: 'accueil' })
    expect([duree(100), duree(120), duree(45)]).toEqual(['1 h 40', '2 h', '45 min'])
  })
  it('montre les rayons, dit ce qui est à ajouter, rebrasse', async () => {
    render(<Pleine id="" />)
    expect(screen.getByRole('button', { name: 'Film 1, 2020, S5 É3' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Film 3, 2020, à ajouter' })).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Rebrasser' })) })
    expect(link.acts.at(-1)).toMatchObject({ topic: 'cinema', action: 'rebrasser' })
    fireEvent.click(screen.getByRole('button', { name: /Comédie d’action/ }))
    expect(location.hash).toBe('#/s/cinema/cat/comedie-action')
  })
  it('une catégorie se remplit et change à la demande', async () => {
    render(<Pleine id="cat/comedie-action" />)
    await screen.findByRole('button', { name: 'Film 5, 2020' })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'D’autres idées' })) })
    expect(link.acts.at(-1)).toMatchObject({ action: 'categorie', data: { tour: 1 } })
  })
  it('un film absent : bande-annonce, puis Télécharger ; rien ne part sans le toucher', async () => {
    render(<Pleine id="film/3" />)
    const b = await screen.findByRole('button', { name: 'Télécharger' })
    expect(document.querySelector('iframe')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Bande-annonce' }))
    expect(document.querySelector('iframe')!.src).toContain('youtube-nocookie.com/embed/abcdefghijk')
    expect(link.acts.some((x) => x.action === 'ajouter')).toBe(false)
    fireEvent.click(b)
    await screen.findByText(/Je t’avise/)
    expect(link.acts.filter((x) => x.action === 'ajouter').map((x) => x.data)).toEqual([{ cle: 'film:3', titre: 'Film 3' }])
    expect(screen.queryByRole('button', { name: 'Télécharger' })).toBeNull()
  })
  it('un film de la maison s’ouvre sur la télé ; Échap ferme la fiche', async () => {
    fiche = { ...FICHE, ...T(2) }
    render(<Pleine id="film/2" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir sur la télé' }))
    await screen.findByText('C’est parti sur Alex.')
    expect(link.acts).toContainEqual({ topic: 'cinema', action: 'ouvrir', data: { cle: 'film:2' } })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(location.hash).toBe('#/s/cinema/accueil')
  })
  it('une série : on choisit ses saisons', async () => {
    fiche = { ...FICHE, cle: 'serie:3', sorte: 'serie', saisons: [{ numero: 1, nom: 'Saison 1', episodes: 8, etat: 'ici' }, { numero: 2, nom: 'Saison 2', episodes: 8, etat: 'non' }] }
    render(<Pleine id="serie/3" />)
    const b = await screen.findByRole('button', { name: 'Télécharger la saison' })
    const avant = link.respond!
    link.respond = (s, a, d) => (a === 'episodes' ? [{ numero: 1, titre: 'Chute libre', resume: 'Un prof.', date: '2008-01-20', ici: true, vu: true }] : avant(s, a, d))
    fireEvent.click(screen.getByRole('button', { name: 'Saison 1 : Épisodes' }))
    expect(await screen.findByText('1. Chute libre')).toBeTruthy()
    expect(screen.getByText('Un prof.')).toBeTruthy()
    expect(link.acts.at(-1)).toMatchObject({ action: 'episodes', data: { cle: 'serie:3', saison: 1 } })
    link.respond = avant
    expect((b as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Saison 2/ }))
    fireEvent.click(b)
    await waitFor(() => expect(link.acts.at(-1)).toMatchObject({ action: 'ajouter', data: { cle: 'serie:3', saisons: [2] } }))
  })
  it('« Tout vérifier » règle les bloqués et dit ce qui a été fait', async () => {
    link.emit('cinema:suivi', [{ cle: 'serie:7', titre: 'South Park', etat: 'bloque', detail: 'Faux fichier' }, { cle: 'serie:8', titre: 'Silo', etat: 'telecharge', part: 0.5 }])
    link.respond = (_, a) => (a === 'verifier' ? { remplaces: 2, relances: 0, pasSortis: 0, importes: 0, retires: 0, restes: [{ titre: 'X', raison: 'Y' }] } : null)
    render(<Pleine id="" />)
    fireEvent.click(screen.getByRole('button', { name: 'Tout vérifier' }))
    await screen.findByText('Fait : 2 mauvais fichiers jetés, je cherche d’autres versions. Ça prend quelques minutes, tu peux fermer la page. À voir : X (Y)')
    fireEvent.click(screen.getByRole('button', { name: '2 dans la file' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'South Park : Vérifier' })) })
    expect(link.acts.filter((x) => x.action === 'verifier').map((x) => x.data)).toEqual([{}, { cle: 'serie:7' }])
    expect(screen.queryByRole('button', { name: 'Silo : Vérifier' })).toBeNull()
  })
  it('film, acteur, autre film : on suit, puis « Retour » ramène', async () => {
    fiche = { ...FICHE, avec: [{ id: 6193, nom: 'Leo', role: 'Cobb' }], de: [{ id: 525, nom: 'Chris' }] }
    const avant = link.respond!
    link.respond = (s, a, d) => (a === 'personne' ? { id: 6193, nom: 'Leo', bio: 'Sa vie.', age: 51, sexe: 'homme', naissance: '1974-11-11', titres: [T(2), T(8, { chezToi: false })] } : a === 'partenaires' ? { actuel: { nom: 'V', marie: false, debut: 2023 }, autres: [{ nom: 'B', marie: false, debut: 2005, fin: 2011 }] } : avant(s, a, d))
    const r = render(<Pleine id="film/3" />)
    expect(screen.queryByRole('button', { name: 'Retour' })).toBeNull()
    expect(await screen.findByRole('button', { name: 'Chris' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Leo, Cobb' }))
    expect(location.hash).toBe('#/s/cinema/personne/6193')
    r.rerender(<Pleine id="personne/6193" />)
    for (const x of ['Sa vie.', '51 ans', 'Homme', '11 novembre 1974', /V \(en couple, depuis 2023\)/, /B \(2005 à 2011\)/]) expect(await screen.findByText(x)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Film 8, 2020, à ajouter' }))
    r.rerender(<Pleine id="film/8" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Retour' }))
    expect(location.hash).toBe('#/s/cinema/personne/6193')
    r.rerender(<Pleine id="personne/6193" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Retour' }))
    expect(location.hash).toBe('#/s/cinema/film/3')
  })
  it('une fiche qui rate se redemande', async () => {
    const avant = link.respond!
    link.respond = () => { throw new Error('La base ne répond pas.') }
    render(<Pleine id="film/3" />)
    const b = await screen.findByRole('button', { name: 'Réessayer' })
    link.respond = avant
    fireEvent.click(b)
    expect(await screen.findByText('Un résumé.')).toBeTruthy()
  })
  it('page rechargée sur une fiche : attend la connexion au lieu de rester bloquée', async () => {
    act(() => link.setStatus('reconnecting'))
    render(<Pleine id="film/3" />)
    expect(link.acts).toEqual([])
    await act(async () => link.setStatus('online'))
    expect(await screen.findByText('Un résumé.')).toBeTruthy()
  })
  it('la carte de la Maison montre trois idées au plus', () => {
    const Carte = bloc.Card!
    render(<Carte />)
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })
})
