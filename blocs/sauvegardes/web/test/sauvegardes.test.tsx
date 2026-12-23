import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'
import { quandCourt } from '../quand.ts'
import type { Etat, SourceEtat } from '../../server/types.ts'

const H = 3_600_000
let link: FakeLink
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
  location.hash = '#/'
})
afterEach(() => {
  cleanup()
  setLink(null)
})

const jours = (etat: 'ok' | 'echec' | 'rien' = 'ok') =>
  Array.from({ length: 14 }, (_, i) => ({ jour: `2026-12-${String(7 + i).padStart(2, '0')}`, etat }))

function source(p: Partial<SourceEtat> & { id: string; titre: string }): SourceEtat {
  return { journal: '~/crm-backup.log', statut: 'ok', seuilHeures: 26, lignes: [], jours: jours(), ...p }
}

function etat(p: Partial<Etat> = {}): Etat {
  const now = Date.now()
  return {
    maj: now,
    planifierHref: '#/t/calendrier',
    sans: ['Plex', 'robot-musique', 'configs Docker'],
    sources: [
      source({ id: 'crm-base', titre: 'CRM · base de données', derniereReussite: now - 3 * H, detail: '65 copies sur le NAS' }),
      source({ id: 'crm-fichiers', titre: 'CRM · fichiers', derniereReussite: now - 3 * H, detail: '3 183 fichiers · 8,7 Go' }),
      source({ id: 'crm-git', titre: 'CRM · git', derniereReussite: now - 3 * H, detail: '150 branches · main 7913aa7' }),
    ],
    ...p,
  }
}

describe('bloc sauvegardes (web)', () => {
  it('se déclare dans la colonne de côté, avec une vue pleine page', () => {
    expect(bloc).toMatchObject({ name: 'sauvegardes', title: 'Sauvegardes', place: 'cote', sessionKind: 'sauvegardes', maison: false })
    expect(bloc.Card).toBeTruthy()
    expect(bloc.Full).toBeTruthy()
  })

  it('la carte attend le serveur, puis montre chaque source avec sa dernière réussite', () => {
    const Card = bloc.Card!
    render(<Card />)
    expect(link.subscribed.has('sauvegardes:etat')).toBe(true)
    expect(screen.getByText(/En attente/)).toBeTruthy()
    act(() => link.emit('sauvegardes:etat', etat()))
    expect(screen.getByText('CRM · base de données')).toBeTruthy()
    expect(screen.getByText('65 copies sur le NAS')).toBeTruthy()
    expect(screen.getByText('150 branches · main 7913aa7')).toBeTruthy()
    expect(screen.getAllByText(quandCourt(Date.now() - 3 * H)).length).toBeGreaterThan(0)
    // Ce qui n'a aucune sauvegarde, avec un lien pour planifier (le calendrier).
    const sans = screen.getByText('Plex, robot-musique, configs Docker').closest('a')!
    expect(sans.getAttribute('href')).toBe('#/t/calendrier')
  })

  it('la carte met une source trop vieille ou en échec en évidence', () => {
    const Card = bloc.Card!
    render(<Card />)
    const now = Date.now()
    act(() =>
      link.emit(
        'sauvegardes:etat',
        etat({
          sources: [
            source({ id: 'a', titre: 'A', statut: 'vieille', derniereReussite: now - 30 * H }),
            source({ id: 'b', titre: 'B', statut: 'echec', derniereReussite: now - 25 * H, derniereErreur: { at: now - H, msg: 'ÉCHEC : /mnt/nas non monté' } }),
          ],
        }),
      ),
    )
    expect(screen.getByText(/il y a 1 j 6 h/)).toBeTruthy()
    expect(screen.getByText('ÉCHEC : /mnt/nas non monté')).toBeTruthy()
    expect(document.querySelector('.dot.warn')).toBeTruthy()
    expect(document.querySelector('.dot.bad')).toBeTruthy()
  })

  it('la carte n’utilise jamais le corail (rien ici ne demande l’utilisateur)', () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() => link.emit('sauvegardes:etat', etat()))
    expect(document.querySelector('.primary, .flag')).toBeNull()
  })

  it('la vue pleine page détaille chaque source : fraîcheur, 14 jours, dernières lignes', () => {
    const Full = bloc.Full!
    render(<Full id="nas" />)
    const now = Date.now()
    act(() =>
      link.emit(
        'sauvegardes:etat',
        etat({
          sources: [
            source({
              id: 'crm-base',
              titre: 'CRM · base de données',
              derniereReussite: now - 3 * H,
              detail: '65 copies sur le NAS',
              lignes: [{ at: now - 3 * H, tag: 'sauvegarde', msg: 'NAS OK /mnt/nas/base/crm-db.sql.gz (65 copies sur le NAS)', kind: 'ok' }],
              jours: [...jours().slice(0, 13), { jour: '2026-12-20', etat: 'echec' }],
            }),
          ],
        }),
      ),
    )
    expect(screen.getByText('Tout est sauvegardé')).toBeTruthy()
    const pane = screen.getByRole('region', { name: 'CRM · base de données' })
    expect(within(pane).getByText(/NAS OK \/mnt\/nas\/base\/crm-db.sql.gz/)).toBeTruthy()
    expect(within(pane).getAllByRole('img', { name: /réussie|échec|rien/ })).toHaveLength(14)
    expect(within(pane).getByRole('img', { name: /20 déc.*échec/ })).toBeTruthy()
    expect(within(pane).getByText('26 h')).toBeTruthy()
  })

  it('la vue pleine page compte ce qui est à surveiller', () => {
    const Full = bloc.Full!
    render(<Full id="nas" />)
    const now = Date.now()
    act(() =>
      link.emit('sauvegardes:etat', etat({ sources: [source({ id: 'a', titre: 'A', statut: 'vieille', derniereReussite: now - 30 * H }), source({ id: 'b', titre: 'B' })] })),
    )
    expect(screen.getByText('1 sauvegarde à surveiller')).toBeTruthy()
  })

  it('« Planifier » ouvre le calendrier, « Plus tard » envoie l’action', async () => {
    const Full = bloc.Full!
    render(<Full id="nas" />)
    act(() => link.emit('sauvegardes:etat', etat()))
    const pane = screen.getByRole('region', { name: 'Sans sauvegarde connue' })
    expect(within(pane).getByText('Plex')).toBeTruthy()
    expect(within(pane).getByText('configs Docker')).toBeTruthy()
    fireEvent.click(within(pane).getByRole('button', { name: 'Planifier' }))
    expect(location.hash).toBe('#/t/calendrier')
    await act(async () => fireEvent.click(within(pane).getByRole('button', { name: 'Plus tard' })))
    expect(link.acts).toEqual([{ topic: 'sauvegardes', action: 'plusTard', data: { jours: 7 } }])
  })

  it('après « Plus tard », propose de rappeler l’alerte', async () => {
    const Full = bloc.Full!
    render(<Full id="nas" />)
    act(() => link.emit('sauvegardes:etat', etat({ plusTardJusqua: Date.now() + 7 * 24 * H })))
    expect(screen.getByText(/Rappel caché jusqu/)).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Rappeler maintenant' })))
    expect(link.acts).toEqual([{ topic: 'sauvegardes', action: 'rappeler', data: undefined }])
  })

  it('un journal illisible est dit clairement', () => {
    const Full = bloc.Full!
    render(<Full id="nas" />)
    act(() =>
      link.emit('sauvegardes:etat', etat({ sources: [source({ id: 'a', titre: 'A', statut: 'illisible', erreurLecture: '~/crm-backup.log introuvable', jours: jours('rien') })] })),
    )
    expect(screen.getAllByText('~/crm-backup.log introuvable').length).toBeGreaterThan(0)
  })

  it('« Relire » relit le journal', async () => {
    const Full = bloc.Full!
    render(<Full id="nas" />)
    act(() => link.emit('sauvegardes:etat', etat()))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Relire' })))
    expect(link.acts).toEqual([{ topic: 'sauvegardes', action: 'relire', data: undefined }])
  })

  it('quandCourt parle en heure du Québec', () => {
    const now = Date.parse('2026-12-20T15:00:00Z')
    expect(quandCourt(Date.parse('2026-12-20T07:30:03Z'), now)).toBe('auj. 02:30')
    expect(quandCourt(Date.parse('2026-12-19T07:30:03Z'), now)).toBe('hier 02:30')
    expect(quandCourt(Date.parse('2026-12-17T07:30:03Z'), now)).toMatch(/^jeu\. 17 déc\. 02:30$/)
  })
})
