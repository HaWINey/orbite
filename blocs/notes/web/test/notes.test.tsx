import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink, surDon, type FichierServeur } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'
import { lienDepuis, quand } from '../nouvelle.ts'
import { Panneau } from '../Panneau.tsx'
import { DELAI } from '../Pleine.tsx'

let link: FakeLink
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
  location.hash = '#/'
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.useRealTimers()
})

const flush = () => act(async () => {})

const resume = (id: string, titre: string, extra: Record<string, unknown> = {}) => ({
  id,
  titre,
  extrait: `extrait de ${titre}`,
  epingle: false,
  modifie: Date.UTC(2026, 11, 20, 19, 2),
  ...extra,
})
const note = (id: string, texte: string, extra: Record<string, unknown> = {}) => ({
  id,
  texte,
  titre: texte.split('\n')[0].replace(/^#+\s*/, '') || 'Sans titre',
  version: `v-${texte.length}`,
  epingle: false,
  modifie: Date.UTC(2026, 11, 20, 19, 2),
  ...extra,
})

describe('bloc notes (web) : la déclaration', () => {
  it('carte en bas de la Maison, session pleine page, onglet téléphone, commandes ⌘K', () => {
    expect(bloc).toMatchObject({ name: 'notes', place: 'cote', sessionKind: 'notes', tab: { label: 'Notes', icon: 'note' } })
    expect(bloc.commands?.map((c) => c.label)).toContain('Nouvelle note')
  })

  it('« Nouvelle note » crée une note vide et l’ouvre', async () => {
    link.respond = () => ({ id: '2026-12-20-14h02' })
    const r = await bloc.commands!.find((c) => c.label === 'Nouvelle note')!.run()
    expect(r).toBeUndefined() // rien à afficher dans un toast
    expect(link.acts).toEqual([{ topic: 'notes', action: 'creer', data: { texte: '' } }])
    expect(location.hash).toBe('#/s/notes/2026-12-20-14h02')
  })

  it('« Nouvelle note » depuis une session la lie à cette session (ou au conteneur)', async () => {
    link.respond = () => ({ id: 'n' })
    location.hash = '#/s/term/claude-crm'
    await bloc.commands!.find((c) => c.label === 'Nouvelle note')!.run()
    expect(link.acts[0].data).toEqual({ texte: '', session: 'claude-crm' })
    expect(lienDepuis('#/s/claude/claude')).toEqual({ session: 'claude' })
    expect(lienDepuis('#/s/docker/plex')).toEqual({ conteneur: 'plex' })
    expect(lienDepuis('#/s/notes/x')).toEqual({})
    expect(lienDepuis('#/s/term/a%20b')).toEqual({})
    expect(lienDepuis('#/s/term/%E0%A4%A')).toEqual({})
  })

  it('les dates sont à l’heure du Québec', () => {
    const t = Date.UTC(2026, 11, 20, 19, 2) // 14 h 02 à Québec
    expect(quand(t, t + 60_000)).toBe('14:02')
    expect(quand(t, t + 3 * 86_400_000)).toMatch(/^20 déc/)
  })
})

describe('bloc notes (web) : la carte', () => {
  it('montre seulement les notes épinglées, comme la maquette', () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() =>
      link.emit('notes:liste', [
        resume('a', 'Serveur à faire', { epingle: true }),
        resume('b', 'Idées Orbite', { epingle: true }),
        resume('c', 'Épicerie'),
      ]),
    )
    expect(screen.getByText('Serveur à faire').closest('a')?.getAttribute('href')).toBe('#/s/notes/a')
    expect(screen.getByText('Idées Orbite')).toBeTruthy()
    expect(screen.queryByText('Épicerie')).toBeNull()
    expect(screen.getByText('Toutes les notes (3)').closest('a')?.getAttribute('href')).toBe('#/t/notes')
  })

  it('sans note épinglée : un état vide calme', () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() => link.emit('notes:liste', []))
    expect(screen.getByText('Aucune note pour l’instant.')).toBeTruthy()
  })

  it('« + nouvelle » crée une note et l’ouvre ; une erreur s’affiche sous la carte', async () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() => link.emit('notes:liste', []))
    link.respond = () => ({ id: 'neuve' })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '+ nouvelle' })))
    expect(link.acts[0]).toMatchObject({ topic: 'notes', action: 'creer' })
    expect(location.hash).toBe('#/s/notes/neuve')
    link.respond = () => {
      throw new Error('déconnecté')
    }
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '+ nouvelle' })))
    expect(screen.getByRole('alert').textContent).toMatch(/Pas de lien avec le serveur/)
  })
})

describe('bloc notes (web) : la pleine page', () => {
  it('liste les notes, épinglées marquées, la note ouverte mise en évidence', () => {
    const Full = bloc.Full!
    render(<Full id="b" />)
    act(() => link.emit('notes:liste', [resume('a', 'Serveur à faire', { epingle: true }), resume('b', 'Idées Orbite')]))
    const items = screen.getAllByRole('link').filter((a) => a.className === 'nb-item')
    expect(items.map((a) => a.getAttribute('href'))).toEqual(['#/s/notes/a', '#/s/notes/b'])
    expect(items[1].getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('img', { name: 'épinglée' })).toBeTruthy()
  })

  it('cherche en plein texte par le serveur', async () => {
    vi.useFakeTimers()
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('notes:liste', [resume('a', 'Serveur à faire'), resume('b', 'Idées Orbite')]))
    link.respond = (_t, action) => (action === 'chercher' ? [{ id: 'b', titre: 'Idées Orbite', extrait: '…redémarrer plex…' }] : null)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'plex' } })
    await act(async () => vi.advanceTimersByTime(200))
    expect(link.acts).toEqual([{ topic: 'notes', action: 'chercher', data: { q: 'plex' } }])
    expect(screen.queryByText('Serveur à faire')).toBeNull()
    expect(screen.getByText('…redémarrer plex…')).toBeTruthy()
  })

  it('ouvre le texte dans l’éditeur et enregistre après un moment de calme', async () => {
    vi.useFakeTimers()
    const Full = bloc.Full!
    render(<Full id="a" />)
    expect(link.subscribed.has('notes:note:a')).toBe(true)
    act(() => link.emit('notes:note:a', note('a', '# Serveur à faire\nPlex')))
    const zone = screen.getByRole('textbox', { name: /Texte de la note/ }) as HTMLTextAreaElement
    expect(zone.value).toBe('# Serveur à faire\nPlex')
    link.respond = () => ({ version: 'v2', modifie: Date.now() })
    fireEvent.change(zone, { target: { value: '# Serveur à faire\nPlex et robot-musique' } })
    await act(async () => vi.advanceTimersByTime(DELAI - 50))
    expect(link.acts).toEqual([])
    await act(async () => vi.advanceTimersByTime(100))
    expect(link.acts).toEqual([
      { topic: 'notes', action: 'enregistrer', data: { id: 'a', texte: '# Serveur à faire\nPlex et robot-musique', version: 'v-22' } },
    ])
    expect(screen.getByText(/enregistrée/)).toBeTruthy()
    // La suivante part avec la nouvelle version.
    fireEvent.change(zone, { target: { value: 'X' } })
    await act(async () => vi.advanceTimersByTime(DELAI + 10))
    expect(link.acts[1].data).toEqual({ id: 'a', texte: 'X', version: 'v2' })
  })

  it('enregistre tout de suite en quittant le champ ou la note', async () => {
    const Full = bloc.Full!
    const { unmount } = render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    const zone = screen.getByRole('textbox', { name: /Texte de la note/ })
    fireEvent.change(zone, { target: { value: 'Deux' } })
    await act(async () => fireEvent.blur(zone))
    expect(link.acts.map((a) => (a.data as any).texte)).toEqual(['Deux'])
    fireEvent.change(zone, { target: { value: 'Trois' } })
    unmount()
    await flush()
    expect(link.acts.map((a) => (a.data as any).texte)).toEqual(['Deux', 'Trois'])
  })

  it('une mise à jour du serveur n’écrase jamais une frappe pas encore enregistrée', async () => {
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    const zone = screen.getByRole('textbox', { name: /Texte de la note/ }) as HTMLTextAreaElement
    fireEvent.change(zone, { target: { value: 'Un, puis ma frappe' } })
    act(() => link.emit('notes:note:a', note('a', 'Texte d’un autre appareil')))
    expect(zone.value).toBe('Un, puis ma frappe')
  })

  it('sans frappe en cours, suit la note en direct (autre appareil)', () => {
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    act(() => link.emit('notes:note:a', note('a', 'Écrit sur le téléphone')))
    expect((screen.getByRole('textbox', { name: /Texte de la note/ }) as HTMLTextAreaElement).value).toBe('Écrit sur le téléphone')
  })

  it('conflit : propose de recharger ou de garder sa version', async () => {
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    const zone = screen.getByRole('textbox', { name: /Texte de la note/ }) as HTMLTextAreaElement
    link.respond = () => {
      throw new Error('Cette note a changé ailleurs (un autre appareil ?). Recharge-la avant de continuer.')
    }
    fireEvent.change(zone, { target: { value: 'Ma version' } })
    await act(async () => fireEvent.blur(zone))
    expect(screen.getByRole('alert').textContent).toMatch(/changé ailleurs/)
    link.respond = () => ({ version: 'v9', modifie: 1 })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Garder ma version' })))
    expect(link.acts.at(-1)).toEqual({ topic: 'notes', action: 'enregistrer', data: { id: 'a', texte: 'Ma version' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('épingler envoie l’action, et l’état suit le serveur', async () => {
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Épingler' })))
    expect(link.acts).toEqual([{ topic: 'notes', action: 'epingler', data: { id: 'a', epingle: true } }])
    act(() => link.emit('notes:note:a', note('a', 'Un', { epingle: true })))
    expect(screen.getByRole('button', { name: 'Épinglée' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('supprimer demande une confirmation dans la page, puis revient à la liste', async () => {
    location.hash = '#/s/notes/a'
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }))
    expect(link.acts).toEqual([])
    expect(screen.getByRole('group', { name: 'Supprimer cette note ?' })).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Supprimer' })))
    expect(link.acts).toEqual([{ topic: 'notes', action: 'supprimer', data: { id: 'a' } }])
    expect(location.hash).toBe('#/t/notes')
  })

  it('lie la note à une session et à un conteneur, et délie', async () => {
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    fireEvent.click(screen.getByRole('button', { name: 'Lier' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Session tmux' }), { target: { value: 'claude-crm' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Conteneur Docker' }), { target: { value: 'plex' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Lier' })))
    expect(link.acts).toEqual([{ topic: 'notes', action: 'lier', data: { id: 'a', session: 'claude-crm', conteneur: 'plex' } }])
    act(() => link.emit('notes:note:a', note('a', 'Un', { session: 'claude-crm', conteneur: 'plex' })))
    expect(screen.getByText('claude-crm').closest('a')?.getAttribute('href')).toBe('#/s/term/claude-crm')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Délier le conteneur plex' })))
    expect(link.acts.at(-1)).toEqual({ topic: 'notes', action: 'lier', data: { id: 'a', conteneur: null } })
  })

  it('refuse un nom de lien avec des espaces, sans rien envoyer', async () => {
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', note('a', 'Un')))
    fireEvent.click(screen.getByRole('button', { name: 'Lier' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Session tmux' }), { target: { value: 'a b' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Lier' })))
    expect(link.acts).toEqual([])
    expect(screen.getByRole('alert').textContent).toMatch(/sans espace/)
  })

  it('une note supprimée ailleurs le dit, au lieu d’un éditeur vide', () => {
    const Full = bloc.Full!
    render(<Full id="a" />)
    act(() => link.emit('notes:note:a', null))
    expect(screen.getByText('Cette note n’existe plus.')).toBeTruthy()
  })
})

describe('panneau à côté d’une conversation', () => {
  const etat = { projets: [{ id: 'orbite', name: 'Orbite' }], sessions: { 'claude-orbite': { projet: 'orbite' } } }
  const montrer = () => {
    render(<Panneau session="claude-orbite" />)
    act(() => (link.emit('projets:etat', etat), link.emit('notes:liste', [resume('a', 'À moi', { projet: 'orbite' }), resume('b', 'Autre')])))
  }

  it('les notes du projet d’abord ; une autre se range d’un toucher', async () => {
    montrer()
    const t = document.body.textContent!
    expect(t.indexOf('À moi')).toBeLessThan(t.indexOf('Mes autres notes'))
    expect(t.indexOf('Mes autres notes')).toBeLessThan(t.indexOf('extrait de Autre'))
    fireEvent.click(screen.getByRole('button', { name: 'Mettre « Autre » dans Orbite' }))
    await flush()
    expect(link.acts).toEqual([{ topic: 'notes', action: 'lier', data: { id: 'b', projet: 'orbite' } }])
  })

  it('une nouvelle note naît dans le projet et s’ouvre sur place', async () => {
    montrer()
    link.respond = () => ({ id: 'n' })
    fireEvent.click(screen.getByRole('button', { name: 'Nouvelle note' }))
    await flush()
    expect(link.acts[0]).toEqual({ topic: 'notes', action: 'creer', data: { texte: '', projet: 'orbite' } })
    act(() => link.emit('notes:note:n', note('n', '')))
    expect(screen.getByRole('textbox')).toBeTruthy()
    expect(location.hash).toBe('#/')
  })

  it('« Donner à Claude » enregistre puis joint la note, sans rien envoyer', async () => {
    montrer()
    link.respond = (_t, a) => (a === 'chemin' ? '/n/a.md' : { version: 'v2', modifie: 1 })
    fireEvent.click(screen.getByRole('button', { name: /À moi/ }))
    act(() => link.emit('notes:note:a', note('a', 'À moi')))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'À moi, suite' } })
    fireEvent.click(screen.getByRole('button', { name: 'Donner à Claude' }))
    await flush()
    expect(link.acts.map((x) => x.action)).toEqual(['enregistrer', 'chemin'])
    expect(screen.getByRole('status').textContent).toContain('Jointe à ton message')
    let recu: FichierServeur[] = []
    surDon('claude-orbite', (l) => (recu = l))()
    expect(recu).toEqual([{ nom: 'À moi', path: '/n/a.md' }])
  })
})
