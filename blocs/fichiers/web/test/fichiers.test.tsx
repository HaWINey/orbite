import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink, surDon, type FichierServeur } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import type { Entree, Liste } from '../../server/types.ts'
import bloc from '../index.tsx'
import { poids, trier, versFichier } from '../api.ts'
import { ChoisirFichiers, EnregistrerDans } from '../Choisir.tsx'
import { empreinte, envoyer } from '../envoi.ts'
import { lireCsv } from '../Visionneuse.tsx'

const e = (nom: string, genre: Entree['genre'] = 'texte', taille = 10, mtime = 1): Entree => ({ nom, genre, taille, mtime })
let link: FakeLink
let dossiers: Record<string, Liste | string>
let demandes: string[]
const Pleine = bloc.Full!
const ETAT = { racines: [{ id: 'nas', label: 'NAS', total: 100, libre: 40 }], favoris: ['nas/data/PDF'], recents: [], rangement: {}, travaux: [], corbeille: 2 }

beforeEach(() => {
  localStorage.clear()
  link = new FakeLink()
  setLink(link)
  link.emit('fichiers:etat', ETAT)
  demandes = []
  dossiers = {
    nas: { chemin: 'nas', ecriture: false, entrees: [e('data', 'dossier')] },
    'nas/data': { chemin: 'nas/data', ecriture: true, entrees: [e('b.txt'), e('PDF', 'dossier'), e('a10.jpg', 'image'), e('a2.ARW', 'raw')] },
  }
  vi.stubGlobal('fetch', async (u: string) => {
    demandes.push(u)
    const l = dossiers[new URL(u, 'http://x').searchParams.get('chemin') ?? '']
    return typeof l === 'object' ? new Response(JSON.stringify(l)) : new Response(JSON.stringify({ error: l ?? 'Introuvable.' }), { status: 404 })
  })
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.unstubAllGlobals()
})
const noms = () => screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))

describe('naviguer', () => {
  it('dossiers d’abord, nombres dans l’ordre ; un toucher ouvre', async () => {
    render(<Pleine id="nas/data" />)
    await screen.findByRole('option', { name: 'PDF' })
    expect(noms()).toEqual(['PDF', 'a2.ARW', 'a10.jpg', 'b.txt'])
    fireEvent.click(screen.getByRole('option', { name: 'PDF' }))
    expect(location.hash).toBe(versFichier('nas/data/PDF'))
  })
  it('ouvre un fichier sans relire le dossier, et passe au suivant au clavier', async () => {
    const r = render(<Pleine id="nas/data" />)
    await screen.findByRole('option', { name: 'a2.ARW' })
    r.rerender(<Pleine id="nas/data/a2.ARW" />)
    const d = screen.getByRole('dialog', { name: 'a2.ARW' })
    expect(d.textContent).toContain('1 sur 3')
    expect(demandes.filter((u) => u.includes('/liste'))).toHaveLength(1)
    fireEvent.keyDown(d, { key: 'ArrowRight' })
    expect(location.hash).toBe(versFichier('nas/data/a10.jpg'))
    fireEvent.keyDown(d, { key: 'Escape' })
    expect(location.hash).toBe(versFichier('nas/data'))
  })
  it('clavier dans la grille : flèches puis Entrée', async () => {
    render(<Pleine id="nas/data" />)
    await screen.findByRole('option', { name: 'PDF' })
    const l = screen.getByRole('listbox')
    fireEvent.keyDown(l, { key: 'ArrowRight' })
    fireEvent.keyDown(l, { key: 'Enter' })
    expect(location.hash).toBe(versFichier('nas/data/a2.ARW'))
  })
  it('10 000 fichiers : seulement ce qui est à l’écran est dessiné', async () => {
    dossiers['nas/data'] = { chemin: 'nas/data', ecriture: false, entrees: Array.from({ length: 10_000 }, (_, i) => e(`p${i}.jpg`, 'image')) }
    render(<Pleine id="nas/data" />)
    await screen.findByRole('option', { name: 'p0.jpg' })
    expect(screen.getAllByRole('option').length).toBeLessThan(80)
  })
  it('dit l’erreur du serveur ; lecture seule = pas de bouton Envoyer', async () => {
    dossiers['nas/x'] = 'Ce fichier est protégé.'
    const r = render(<Pleine id="nas/x" />)
    expect(await screen.findByText('Ce fichier est protégé.')).toBeTruthy()
    r.unmount()
    render(<Pleine id="nas" />)
    await screen.findByRole('option', { name: 'data' })
    expect(screen.queryByRole('button', { name: 'Envoyer' })).toBeNull()
  })
})

describe('le pont avec Claude', () => {
  it('donne plusieurs fichiers à une conversation : les chemins attendent dans le message, rien ne part', async () => {
    link.emit('claude:sessions', [{ id: 'claude-crm', cwd: '/docker/crm', title: 'CRM', state: { kind: 'idle', since: 0 }, lines: [] }])
    link.respond = (_t, a, d: any) => (a === 'reel' ? d.chemins.map((c: string) => ({ nom: c.split('/').at(-1), path: `/mnt/${c}` })) : null)
    render(<Pleine id="nas/data" />)
    await screen.findByRole('option', { name: 'b.txt' })
    fireEvent.click(screen.getByRole('button', { name: 'Choisir' }))
    fireEvent.click(screen.getByRole('option', { name: 'b.txt' }))
    fireEvent.click(screen.getByRole('option', { name: 'a10.jpg' }))
    fireEvent.click(screen.getByRole('button', { name: 'Donner à Claude' }))
    fireEvent.click(await screen.findByRole('button', { name: /CRM/ }))
    await waitFor(() => expect(location.hash).toBe('#/s/claude/claude-crm'))
    let recu: FichierServeur[] = []
    surDon('claude-crm', (l) => (recu = l))()
    expect(recu.map((x) => x.path)).toEqual(['/mnt/nas/data/b.txt', '/mnt/nas/data/a10.jpg'])
    surDon('claude-crm', () => (recu = []))()
    expect(recu).toHaveLength(2) // pris une seule fois
    expect(link.acts.some((a) => a.action === 'send')).toBe(false)
  })
  it('joindre du NAS : les dossiers s’ouvrent, les fichiers se choisissent', async () => {
    const pris = vi.fn()
    link.respond = (_t, _a, d: any) => d.chemins.map((c: string) => ({ nom: c, path: `/mnt/${c}` }))
    render(<ChoisirFichiers onChoix={pris} onFermer={() => {}} />)
    fireEvent.click(await screen.findByRole('option', { name: 'b.txt' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Joindre' })))
    expect(pris).toHaveBeenCalledWith([{ nom: 'nas/data/b.txt', path: '/mnt/nas/data/b.txt' }])
  })
  it('enregistre un document dans un dossier, retenu pour le projet', async () => {
    const range = vi.fn()
    link.respond = () => ({ chemin: 'nas/data/r.pdf' })
    render(<EnregistrerDans session="s" path="/x/r.pdf" projet="/docker/crm" onFermer={() => {}} onRange={range} />)
    await screen.findByRole('option', { name: 'PDF' })
    expect(screen.queryByRole('option', { name: 'b.txt' })).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer ici' })))
    expect(link.acts.at(-1)).toMatchObject({ action: 'enregistrer', data: { session: 's', path: '/x/r.pdf', dossier: 'nas/data', projet: '/docker/crm' } })
    expect(range).toHaveBeenCalledWith('nas/data/r.pdf')
  })
})

describe('envoyer', () => {
  it('reprend où il était après une coupure', async () => {
    const recus = [0, 3]
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ recu: recus.shift() })))
    const debuts: string[] = []
    vi.stubGlobal('XMLHttpRequest', class {
      upload = {}
      status = 200
      responseText = JSON.stringify({ recu: 6, chemin: 'nas/data/f.bin' })
      onload = () => {}
      onerror = () => {}
      open(_m: string, u: string) {
        debuts.push(new URL(u, 'http://x').searchParams.get('debut')!)
      }
      setRequestHeader() {}
      send() {
        queueMicrotask(() => (debuts.length === 1 ? this.onerror() : this.onload()))
      }
    })
    const etats: Array<[number, boolean]> = []
    expect(await envoyer('nas/data', new File(['abcdef'], 'f.bin'), (p, a) => etats.push([p, a]), async () => {})).toBe('nas/data/f.bin')
    expect(debuts).toEqual(['0', '3'])
    expect(etats).toContainEqual([-1, true])
  })
  it('la même empreinte pour le même fichier, une autre sinon', () => {
    expect(empreinte('a')).toMatch(/^[0-9a-f]{32}$/)
    expect(empreinte('a')).toBe(empreinte('a'))
    expect(empreinte('a')).not.toBe(empreinte('b'))
  })
})

it('petits textes : tailles, tri, CSV', () => {
  expect([poids(0), poids(950), poids(25_300_000), poids(1.49e13)]).toEqual(['0 o', '950 o', '25,3 Mo', '14,9 To'])
  expect(trier([e('a', 'texte', 1, 5), e('b', 'texte', 9, 1)], 'taille').map((x) => x.nom)).toEqual(['b', 'a'])
  expect(lireCsv('a;b\r\n"x;1";"dit ""oui"""\n')).toEqual([['a', 'b'], ['x;1', 'dit "oui"']])
})

describe('ranger', () => {
  const pret = async () => {
    render(<Pleine id="nas/data" />)
    await screen.findByRole('option', { name: 'PDF' })
  }
  it('clic droit choisit ; corbeille puis Annuler', async () => {
    await pret()
    link.respond = (_t, a) => (a === 'jeter' ? { faits: [{ de: 'nas/data/b.txt', vers: '' }], erreurs: [], ids: [{ id: 'x', zone: 'nas/data' }] } : { faits: [], erreurs: [] })
    fireEvent.contextMenu(screen.getByRole('option', { name: 'b.txt' }))
    fireEvent.click(screen.getByRole('button', { name: 'Corbeille' }))
    expect((await screen.findByRole('status')).textContent).toContain('« b.txt » à la corbeille')
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
    await screen.findByText('C’est annulé')
    expect(link.acts.at(-1)).toMatchObject({ action: 'restaurer', data: { ids: [{ id: 'x', zone: 'nas/data' }] } })
  })
  it('renomme une série avec aperçu ; un conflit bloque', async () => {
    await pret()
    link.respond = () => ({ faits: [], erreurs: [] })
    const l = screen.getByRole('listbox')
    fireEvent.contextMenu(screen.getByRole('option', { name: 'a2.ARW' }))
    fireEvent.click(screen.getByRole('option', { name: 'a10.jpg' }))
    fireEvent.keyDown(l, { key: 'F2' })
    const d = screen.getByRole('dialog', { name: 'Renommer 2 éléments' })
    expect(d.textContent).toContain('data 01.ARW')
    fireEvent.click(screen.getByRole('button', { name: 'Remplacer un mot' }))
    fireEvent.change(screen.getByLabelText('Remplacer'), { target: { value: 'a' } })
    fireEvent.change(screen.getByLabelText('Par'), { target: { value: 'pavage ' } })
    expect(d.textContent).toContain('pavage 10.jpg')
    fireEvent.click(screen.getAllByRole('button', { name: 'Renommer' }).at(-1)!)
    await waitFor(() => expect(link.acts.at(-1)).toMatchObject({ action: 'renommer', data: { dossier: 'nas/data', paires: [{ nom: 'a2.ARW', nouveau: 'pavage 2.ARW' }, { nom: 'a10.jpg', nouveau: 'pavage 10.jpg' }] } }))
  })
  it('en lecture seule : copier seulement', async () => {
    render(<Pleine id="nas" />)
    fireEvent.contextMenu(await screen.findByRole('option', { name: 'data' }))
    expect(screen.getByRole('button', { name: 'Copier vers…' })).toBeTruthy()
    for (const n of ['Renommer', 'Corbeille']) expect(screen.queryByRole('button', { name: n })).toBeNull()
  })
  it('cherche partout : noms, texte avec le mot en évidence', async () => {
    const res = { noms: [{ chemin: 'nas/data/PDF/toit.pdf', genre: 'pdf', taille: 10, mtime: 1 }], textes: [{ chemin: 'nas/data/devis.docx', genre: 'bureau', taille: 10, mtime: 1, extrait: 'le \u0001toit\u0002 est' }], index: { fichiers: 1234, textes: 2, at: 1, encours: false } }
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(res)))
    render(<Pleine id="recherche/toit" />)
    expect((await screen.findByRole('link', { name: /toit\.pdf/ })).getAttribute('href')).toBe(versFichier('nas/data/PDF/toit.pdf'))
    expect(document.querySelector('mark')!.textContent).toBe('toit')
  })
})
