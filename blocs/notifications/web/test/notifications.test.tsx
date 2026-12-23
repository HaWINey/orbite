import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'

// L'appareil (Service Worker, PushManager, permission) est simulé : jsdom n'en a pas.
const dev = vi.hoisted(() => ({
  etat: { kind: 'inactif' } as any,
  ios: false,
  installee: false,
  activer: vi.fn(),
  desactiver: vi.fn(),
}))
vi.mock('../appareil.ts', () => ({
  etatAppareil: () => Promise.resolve(dev.etat),
  activer: (...a: unknown[]) => dev.activer(...a),
  desactiver: (...a: unknown[]) => dev.desactiver(...a),
  estIOS: () => dev.ios,
  estInstallee: () => dev.installee,
}))

import bloc from '../index.tsx'

const ETAT = {
  appareils: [
    { id: 'aaa111bbb222', label: 'iPhone', since: Date.UTC(2026, 11, 20, 14, 0), lastOk: Date.UTC(2026, 11, 20, 15, 5) },
    { id: 'ccc333ddd444', label: 'Mac', since: Date.UTC(2026, 11, 19, 14, 0) },
  ],
  journal: [
    { title: 'claude-crm attend ta réponse', body: 'Permission : Bash', at: Date.UTC(2026, 11, 20, 15, 5), sent: 2, removed: 0, failed: 0 },
  ],
}

let link: FakeLink
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
  dev.etat = { kind: 'inactif' }
  dev.ios = false
  dev.installee = false
  dev.activer.mockReset()
  dev.desactiver.mockReset()
})
afterEach(() => {
  cleanup()
  setLink(null)
})

const renderCard = async () => {
  const Card = bloc.Card!
  render(<Card />)
  await act(async () => {})
}

describe('bloc notifications (web)', () => {
  it('se déclare dans la colonne de côté, avec une vue pleine page', () => {
    expect(bloc).toMatchObject({ name: 'notifications', place: 'cote', sessionKind: 'notifications', icon: 'bell', maison: false })
    expect(bloc.commands?.map((c) => c.label)).toContain('Notifications : envoyer un test')
  })

  it('appareil pas abonné : explique l’iPhone et propose d’activer', async () => {
    await renderCard()
    expect(link.subscribed.has('notifications:etat')).toBe(true)
    expect(screen.getByText(/iOS 16\.4 ou plus/)).toBeTruthy()
    expect(screen.getByText(/Sur l’écran d’accueil/)).toBeTruthy()
    dev.activer.mockResolvedValue({ kind: 'actif', id: 'aaa111bbb222' })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Activer les notifications sur cet appareil' })))
    expect(dev.activer).toHaveBeenCalled()
    act(() => link.emit('notifications:etat', ETAT))
    expect(screen.getByText('Cet appareil reçoit les notifications')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/activées/)
  })

  it('le bouton d’activation n’est pas corail (rien n’attend l’utilisateur)', async () => {
    await renderCard()
    expect(screen.getByRole('button', { name: 'Activer les notifications sur cet appareil' }).className).not.toMatch(/primary/)
  })

  it('iPhone dans Safari (pas installé) : dit d’installer l’app d’abord', async () => {
    dev.etat = { kind: 'incompatible', ios: true, installee: false }
    await renderCard()
    expect(screen.getByText('Installe d’abord l’app sur l’écran d’accueil')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Activer/ })).toBeNull()
  })

  it('permission refusée : explique où la redonner', async () => {
    dev.etat = { kind: 'refuse' }
    await renderCard()
    expect(screen.getByText('Notifications bloquées pour Orbite')).toBeTruthy()
  })

  it('une erreur d’activation s’affiche telle quelle', async () => {
    dev.activer.mockRejectedValue(new Error('Notifications refusées.'))
    await renderCard()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Activer les notifications sur cet appareil' })))
    expect(screen.getByRole('status').textContent).toBe('Notifications refusées.')
  })

  it('appareil abonné : « Envoyer un test » vise cet appareil', async () => {
    dev.etat = { kind: 'actif', id: 'aaa111bbb222' }
    await renderCard()
    act(() => link.emit('notifications:etat', ETAT))
    expect(screen.getByText('2 appareils')).toBeTruthy()
    link.respond = () => ({ sent: 1, removed: 0, failed: 0 })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Envoyer un test' })))
    expect(link.acts).toEqual([{ topic: 'notifications', action: 'test', data: { id: 'aaa111bbb222' } }])
    expect(screen.getByRole('status').textContent).toMatch(/Test envoyé/)
  })

  it('erreur du serveur au test : affichée', async () => {
    dev.etat = { kind: 'actif', id: 'aaa111bbb222' }
    await renderCard()
    act(() => link.emit('notifications:etat', ETAT))
    link.respond = () => {
      throw new Error("L'envoi a échoué.")
    }
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Envoyer un test' })))
    expect(screen.getByRole('status').textContent).toBe("L'envoi a échoué.")
  })

  it('abonné dans le navigateur mais oublié par le serveur : propose de réactiver', async () => {
    dev.etat = { kind: 'actif', id: 'zzz' }
    await renderCard()
    act(() => link.emit('notifications:etat', ETAT))
    expect(screen.getByText(/n’est plus abonné sur le serveur/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Activer les notifications sur cet appareil' })).toBeTruthy()
  })

  it('désactiver demande une confirmation dans la page', async () => {
    dev.etat = { kind: 'actif', id: 'aaa111bbb222' }
    dev.desactiver.mockResolvedValue({ kind: 'inactif' })
    await renderCard()
    act(() => link.emit('notifications:etat', ETAT))
    fireEvent.click(screen.getByRole('button', { name: 'Désactiver ici' }))
    expect(dev.desactiver).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Désactiver' })))
    expect(dev.desactiver).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Activer les notifications sur cet appareil' })).toBeTruthy()
  })

  it('montre la dernière notification envoyée', async () => {
    await renderCard()
    act(() => link.emit('notifications:etat', ETAT))
    expect(screen.getByText('claude-crm attend ta réponse')).toBeTruthy()
    expect(screen.getByText(/reçue par 2 appareils/)).toBeTruthy()
  })

  it('la vue pleine page liste les appareils et oublie avec confirmation', async () => {
    const Full = bloc.Full!
    render(<Full id="appareils" />)
    await act(async () => {})
    act(() => link.emit('notifications:etat', ETAT))
    expect(screen.getByText('iPhone')).toBeTruthy()
    expect(screen.getByText('Mac')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Oublier' })[1])
    expect(link.acts).toEqual([])
    const groupe = screen.getByRole('group', { name: 'Oublier Mac ?' })
    await act(async () => fireEvent.click(within(groupe).getByRole('button', { name: 'Oublier' })))
    expect(link.acts).toEqual([{ topic: 'notifications', action: 'oublier', data: { id: 'ccc333ddd444' } }])
  })

  it('la vue pleine page sans appareil reste calme', async () => {
    const Full = bloc.Full!
    render(<Full id="appareils" />)
    await act(async () => {})
    act(() => link.emit('notifications:etat', { appareils: [], journal: [] }))
    expect(screen.getByText(/Aucun appareil pour l’instant/)).toBeTruthy()
    expect(screen.getByText(/Rien d’envoyé/)).toBeTruthy()
    // « À toi » → notification, c'est le cœur qui le décide : le bloc n'en promet rien.
    expect(screen.queryByText(/sonne une fois|réglage atoi/)).toBeNull()
  })
})

describe('appareil.ts', () => {
  it('décode une clé VAPID base64url', async () => {
    const real = await vi.importActual<typeof import('../appareil.ts')>('../appareil.ts')
    expect([...real.urlBase64ToUint8Array('AQID_-8')]).toEqual([1, 2, 3, 255, 239])
  })

  it('calcule le même id d’appareil que le serveur', async () => {
    const real = await vi.importActual<typeof import('../appareil.ts')>('../appareil.ts')
    // sha256("https://web.push.apple.com/abc1"), 12 premiers caractères hex (même calcul que server/envoyeur.ts)
    const { createHash } = await import('node:crypto')
    const attendu = createHash('sha256').update('https://web.push.apple.com/abc1').digest('hex').slice(0, 12)
    expect(await real.idAppareil('https://web.push.apple.com/abc1')).toBe(attendu)
  })

  it('sans Service Worker ni PushManager : incompatible', async () => {
    const real = await vi.importActual<typeof import('../appareil.ts')>('../appareil.ts')
    expect(await real.etatAppareil()).toMatchObject({ kind: 'incompatible' })
    await expect(real.activer()).rejects.toThrow(/ne reçoit pas/)
  })
})
