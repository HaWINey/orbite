import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'
import { versFichier } from '../api.ts'

const Pleine = bloc.Full!
const ED = 'https://orbite.test:4444'
let link: FakeLink
let envoyes: Array<{ m: any; o: string }>
let soumis: HTMLFormElement[]
let listes: number

beforeEach(() => {
  link = new FakeLink()
  setLink(link)
  link.emit('fichiers:etat', { racines: [], favoris: [], recents: [], rangement: {}, travaux: [], corbeille: 0 })
  link.respond = (_t, a) => (a === 'ouvrir' ? { action: `${ED}/browser/x/cool.html?WOPISrc=y`, jeton: 'jeton', exp: 5, ecriture: true } : null)
  envoyes = []
  soumis = []
  listes = 0
  HTMLFormElement.prototype.submit = function () {
    soumis.push(this)
  }
  vi.stubGlobal('fetch', async (u: string) => {
    if (u.includes('/versions')) return new Response(JSON.stringify({ versions: [{ v: '1000', at: 1000, taille: 5 }] }))
    listes++
    return new Response(JSON.stringify({ chemin: 'nas/data', ecriture: true, entrees: ['a.xlsx', 'b.docx'].map((nom) => ({ nom, genre: 'bureau', taille: 10, mtime: 1 })) }))
  })
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.unstubAllGlobals()
})
const cadre = () => document.querySelector('iframe')!
const dit = (MessageId: string, Values: unknown = {}, origin = ED) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ MessageId, Values }), origin, source: cadre().contentWindow })))
async function ouvrir() {
  render(<Pleine id="nas/data/a.xlsx" />)
  await waitFor(() => expect(soumis).toHaveLength(1))
  cadre().contentWindow!.postMessage = ((m: string, o: string) => envoyes.push({ m: JSON.parse(m), o })) as any
  dit('App_LoadingStatus', { Status: 'Frame_Ready' })
  dit('App_LoadingStatus', { Status: 'Document_Loaded' })
}
const fermer = () => fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))

describe('un document dans la visionneuse', () => {
  it('ouvre l’éditeur avec son jeton (jamais dans l’adresse) et dit où on en est', async () => {
    await ouvrir()
    expect(soumis[0].action).toContain(`${ED}/browser/x/cool.html`)
    expect(soumis[0].action).not.toContain('jeton')
    expect((soumis[0].elements.namedItem('access_token') as HTMLInputElement).value).toBe('jeton')
    expect(envoyes[0]).toMatchObject({ m: { MessageId: 'Host_PostmessageReady' }, o: ED })
    dit('Doc_ModifiedStatus', { Modified: true }, 'https://mechant.test')
    expect(screen.queryByText('Pas encore enregistré')).toBeNull()
    dit('Doc_ModifiedStatus', { Modified: true })
    expect(screen.getByText('Pas encore enregistré')).toBeTruthy()
    dit('Doc_LastModifiedTime')
    expect(screen.getByText('Enregistré')).toBeTruthy()
  })
  it('fermer enregistre d’abord, puis relit le dossier', async () => {
    await ouvrir()
    dit('Doc_ModifiedStatus', { Modified: true })
    location.hash = versFichier('nas/data/a.xlsx')
    fermer()
    await waitFor(() => expect(envoyes.at(-1)!.m.MessageId).toBe('Action_Save'))
    expect(location.hash).toBe(versFichier('nas/data/a.xlsx'))
    const n = listes
    dit('Doc_LastModifiedTime')
    await waitFor(() => expect(location.hash).toBe(versFichier('nas/data')))
    expect(listes).toBe(n + 1)
  })
  it('si l’enregistrement échoue, on reste et on choisit', async () => {
    await ouvrir()
    dit('Doc_ModifiedStatus', { Modified: true })
    location.hash = versFichier('nas/data/a.xlsx')
    fermer()
    await waitFor(() => expect(envoyes.at(-1)!.m.MessageId).toBe('Action_Save'))
    dit('Action_Save_Resp', { success: false, result: 'savefailed' })
    expect(await screen.findByText('Tes derniers changements ne sont pas enregistrés.')).toBeTruthy()
    expect(location.hash).toBe(versFichier('nas/data/a.xlsx'))
    fireEvent.click(screen.getByRole('button', { name: 'Quitter quand même' }))
    expect(location.hash).toBe(versFichier('nas/data'))
  })
  it('revient à une ancienne version après l’avoir regardée', async () => {
    await ouvrir()
    fireEvent.click(screen.getByRole('button', { name: 'Versions' }))
    await waitFor(() => expect(envoyes.at(-1)!.m.MessageId).toBe('Action_Save'))
    dit('Action_Save_Resp', { success: false, result: 'unmodified' })
    fireEvent.click(await screen.findByRole('button', { name: /1969/ }))
    await waitFor(() => expect(link.acts.at(-1)).toMatchObject({ action: 'ouvrir', data: { version: '1000' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Revenir à cette version' }))
    await waitFor(() => expect(link.acts.some((a) => a.action === 'revenir' && (a.data as any).version === '1000')).toBe(true))
    await waitFor(() => expect((link.acts.at(-1)!.data as any).version).toBeUndefined())
  })
  it('après une coupure, rouvre seulement un document débranché', async () => {
    let branche = true
    const avant = link.respond
    link.respond = (t, a, d) => (a === 'branche' ? { branche } : avant(t, a, d))
    await ouvrir()
    const coupure = async () => {
      act(() => link.setStatus('reconnecting'))
      act(() => link.setStatus('online'))
      const n = link.acts.filter((a) => a.action === 'branche').length
      await waitFor(() => expect(link.acts.filter((a) => a.action === 'branche')).toHaveLength(n + 1), { timeout: 4000 })
    }
    await coupure()
    expect(link.acts.at(-1)).toMatchObject({ action: 'branche', data: { jeton: 'jeton' } })
    expect(soumis).toHaveLength(1)
    branche = false
    await coupure()
    await waitFor(() => expect(soumis).toHaveLength(2))
  }, 12_000)
  it('dit pourquoi ça ne s’ouvre pas', async () => {
    link.respond = () => {
      throw new Error('Le logiciel ne répond pas.')
    }
    render(<Pleine id="nas/data/a.xlsx" />)
    expect(await screen.findByText('Le logiciel ne répond pas.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
  })
})
