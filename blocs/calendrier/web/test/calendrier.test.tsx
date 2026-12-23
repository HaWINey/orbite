import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'
import { disposer } from '../Regle.tsx'
import { debutJour, decalageQuebec, periodes, quand, versCron, SAISIE_VIDE } from '../temps.ts'
import type { Etat, Tache } from '../types.ts'

// Dimanche 20 décembre 2026, 19 h 05 au Québec (00 h 05 UTC le 21).
const NOW = Date.UTC(2026, 11, 21, 0, 5)
const MIN = 60_000
const H = 60 * MIN

function tache(p: Partial<Tache> & { nom: string }): Tache {
  return {
    id: p.nom,
    source: 'cron',
    horaire: '0 3 * * *',
    commande: `/home/alex/${p.nom}.sh`,
    frequence: 'chaque jour à 22:00',
    intervalleMin: 1440,
    frequente: false,
    importante: false,
    prochaine: null,
    prochaines: [],
    derniere: { at: null, etat: 'inconnu' },
    lancable: true,
    modifiable: true,
    ...p,
  }
}

const ETAT: Etat = {
  at: NOW,
  tz: 'UTC',
  version: 'v1',
  erreurs: [],
  taches: [
    tache({ nom: 'crm-worker', frequente: true, intervalleMin: 2, frequence: 'aux 2 min', prochaine: NOW + MIN, prochaines: [NOW + MIN], groupe: 'CRM' }),
    tache({ nom: 'synchro pubs', frequence: 'aux 3 h, à :15', intervalleMin: 180, prochaine: NOW + 10 * MIN, prochaines: [NOW + 10 * MIN, NOW + 190 * MIN], groupe: 'CRM' }),
    tache({
      nom: 'Sauvegarde CRM',
      quoi: 'Copie les clients.',
      importante: true,
      frequence: 'chaque jour à 02:30',
      horaire: '30 7 * * *',
      prochaine: NOW + 445 * MIN,
      prochaines: [NOW + 445 * MIN, NOW + 445 * MIN + 24 * H],
      derniere: { at: NOW - 17 * H, etat: 'erreur', journal: '/home/alex/crm-backup.log', extrait: ['ERREUR : NAS injoignable'] },
      groupe: 'CRM',
    }),
    tache({ nom: 'keepalive', prochaine: NOW + 370 * MIN, prochaines: [NOW + 370 * MIN] }),
    tache({ nom: 'synchro', prochaine: NOW + 370 * MIN, prochaines: [NOW + 370 * MIN] }),
    tache({ nom: 'rapport hebdo', frequence: 'chaque mercredi à 09:00', intervalleMin: 10080, prochaine: Date.UTC(2026, 11, 23, 14), prochaines: [Date.UTC(2026, 11, 23, 14)] }),
    tache({ nom: 'watchdog', horaire: '@reboot', frequence: 'au démarrage', intervalleMin: null, lancable: false }),
    tache({ nom: 'sysstat-collect', source: 'systeme', frequente: true, intervalleMin: null, frequence: 'aux 10 min', lancable: false, modifiable: false, commande: undefined, prochaine: NOW + 5 * MIN, prochaines: [NOW + 5 * MIN], groupe: 'Timers du système' }),
  ],
}

let link: FakeLink
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  link = new FakeLink()
  setLink(link)
})
afterEach(() => {
  cleanup()
  setLink(null)
  vi.useRealTimers()
})

describe('temps (heure du Québec)', () => {
  it('découpe aujourd’hui / cette nuit / cette semaine', () => {
    const j = debutJour(NOW)
    expect(new Date(j).toISOString()).toBe('2026-12-20T05:00:00.000Z')
    expect(periodes(NOW).map((p) => [p.cle, new Date(p.de).toISOString(), new Date(p.a).toISOString()])).toEqual([
      ['jour', '2026-12-21T00:05:00.000Z', '2026-12-21T03:00:00.000Z'],
      ['nuit', '2026-12-21T03:00:00.000Z', '2026-12-21T12:00:00.000Z'],
      ['semaine', '2026-12-21T12:00:00.000Z', '2026-12-28T00:05:00.000Z'],
    ])
    expect(periodes(Date.UTC(2026, 11, 21, 8)).map((p) => p.cle)).toEqual(['nuit', 'jour', 'semaine']) // 3 h du matin
    expect(periodes(Date.UTC(2026, 11, 21, 4)).map((p) => p.cle)).toEqual(['nuit', 'semaine']) // 23 h
  })

  it('dit quand', () => {
    expect(quand(NOW + 10 * MIN, NOW)).toBe('19:15')
    expect(quand(NOW + 445 * MIN, NOW)).toBe('demain 02:30')
    expect(quand(NOW + 3 * 24 * H, NOW)).toBe('mer. 23 · 19:05')
  })

  it('convertit une heure du Québec en horaire cron UTC', () => {
    expect(decalageQuebec(NOW)).toBe(-300)
    expect(versCron({ ...SAISIE_VIDE, mode: 'jour', heure: '02:30' }, NOW)).toEqual({ horaire: '30 7 * * *' })
    expect(versCron({ ...SAISIE_VIDE, mode: 'semaine', jour: 0, heure: '22:00' }, NOW)).toEqual({ horaire: '0 3 * * 1' })
    expect(versCron({ ...SAISIE_VIDE, mode: 'mois', date: 1, heure: '22:30' }, NOW)).toEqual({ horaire: '30 3 2 * *' })
    expect(versCron({ ...SAISIE_VIDE, mode: 'mois', date: 31, heure: '22:30' }, NOW)).toHaveProperty('erreur')
    expect(versCron({ ...SAISIE_VIDE, mode: 'minutes', n: 5 }, NOW)).toEqual({ horaire: '*/5 * * * *' })
    expect(versCron({ ...SAISIE_VIDE, mode: 'heures', n: 3, minute: 15 }, NOW)).toEqual({ horaire: '15 */3 * * *' })
    expect(versCron({ ...SAISIE_VIDE, mode: 'avance', brut: ' 0  1 * * * ' }, NOW)).toEqual({ horaire: '0 1 * * *' })
    expect(versCron({ ...SAISIE_VIDE, mode: 'jour', heure: '25:00' }, NOW)).toHaveProperty('erreur')
    // été : UTC−4
    expect(versCron({ ...SAISIE_VIDE, mode: 'jour', heure: '02:30' }, Date.UTC(2026, 6, 1, 12))).toEqual({ horaire: '30 6 * * *' })
  })
})

describe('règle des 12 heures', () => {
  it('heures du Québec, tâches fréquentes en traits, étiquettes regroupées par minute', () => {
    const d = disposer(ETAT.taches, NOW, 760)
    expect(d.heures.filter((h) => h.texte).map((h) => h.texte)).toEqual(['19h', '22h', '01h', '04h', '07h'])
    expect(d.frequentes).toBe('crm-worker — aux 2 min') // les timers du système restent hors de la règle
    expect(d.traits.length).toBeGreaterThan(300)
    expect(d.etiquettes.map((e) => e.texte)).toEqual(['19:15 synchro pubs', '22:15 synchro pubs', '01:15 keepalive · synchro', '02:30 Sauvegarde CRM'])
    expect(d.etiquettes.find((e) => e.forte)!.texte).toBe('02:30 Sauvegarde CRM')
    // le bateau est à « maintenant » : 5 min après le début de l'heure
    expect(d.bateau).toBeCloseTo(8 + (5 / 720) * 744, 1)
  })

  it('trop de passages : les importantes gardent leur étiquette, les autres deviennent des bornes', () => {
    const ts = Array.from({ length: 12 }, (_, i) => tache({ nom: `tache-${i}`, prochaines: [NOW + (60 + i) * MIN] }))
    ts.push(tache({ nom: 'Sauvegarde', importante: true, prochaines: [NOW + 70 * MIN] }))
    const d = disposer(ts, NOW, 760)
    expect(d.etiquettes.length).toBe(3)
    expect(d.etiquettes.some((e) => e.texte.includes('Sauvegarde') && e.forte)).toBe(true)
    expect(d.bornes.length).toBe(9) // 12 minutes distinctes (tache-10 partage celle de la sauvegarde)
  })

  it('les étiquettes qui se touchent changent de niveau', () => {
    const d = disposer(
      [tache({ nom: 'a', prochaines: [NOW + 20 * MIN] }), tache({ nom: 'b', prochaines: [NOW + 30 * MIN] }), tache({ nom: 'c', prochaines: [NOW + 40 * MIN] })],
      NOW,
      760,
    )
    expect(new Set(d.etiquettes.map((e) => e.y)).size).toBe(3)
  })
})

describe('bloc calendrier (web)', () => {
  it('se déclare en bas de la Maison, avec une vue pleine page et un onglet', () => {
    expect(bloc).toMatchObject({ name: 'calendrier', place: 'bas', sessionKind: 'calendrier' })
    expect(bloc.tab).toBeUndefined() // onglets du téléphone : Maison, Sessions, Docker, Notes, Chercher
  })

  it('la carte montre les 12 prochaines heures et signale une erreur', () => {
    const Card = bloc.Card!
    render(<Card />)
    expect(link.subscribed.has('calendrier:etat')).toBe(true)
    expect(screen.getByText('Lecture des tâches…')).toBeTruthy()
    act(() => link.emit('calendrier:etat', ETAT))
    expect(screen.getByText('02:30 Sauvegarde CRM')).toBeTruthy()
    expect(screen.getByText('01:15 keepalive · synchro')).toBeTruthy()
    const l = screen.getByRole('link', { name: /Copie les clients/ })
    expect(l.textContent).toContain('demain 02:30')
    expect(l.textContent).toContain('Erreur au dernier passage.')
    expect(l.getAttribute('href')).toBe('#/s/calendrier/Sauvegarde%20CRM')
    expect(screen.queryByText('sysstat-collect')).toBeNull()
    expect(screen.getByRole('link', { name: 'tout voir' }).getAttribute('href')).toBe('#/s/calendrier/semaine')
  })

  it('la vue pleine page range les passages : aujourd’hui, cette nuit, cette semaine', () => {
    const Full = bloc.Full!
    render(<Full id="semaine" />)
    act(() => link.emit('calendrier:etat', ETAT))
    const jour = screen.getByRole('region', { name: "Aujourd'hui" })
    expect(within(jour).getByText('19:15')).toBeTruthy()
    const nuit = screen.getByRole('region', { name: 'Cette nuit' })
    expect(within(nuit).getAllByText(/synchro|keepalive|Sauvegarde CRM/).map((x) => x.textContent)).toEqual(['synchro pubs', 'keepalive', 'synchro', 'Sauvegarde CRM'])
    const semaine = screen.getByRole('region', { name: 'Cette semaine' })
    expect(within(semaine).queryByText('mar. 22 · 02:30')).toBeNull() // quotidienne : pas répétée
    expect(within(semaine).getByText('mer. 23 · 09:00')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'En continu' })).getByText('crm-worker')).toBeTruthy()
  })

  it('« Lancer maintenant » demande confirmation dans la page, puis envoie l’action', async () => {
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('calendrier:etat', ETAT))
    fireEvent.click(screen.getByRole('button', { name: /Sauvegarde CRM/ }))
    expect(screen.getByText('ERREUR : NAS injoignable')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Lancer maintenant' }))
    expect(link.acts).toEqual([])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Lancer' })))
    expect(link.acts).toEqual([{ topic: 'calendrier', action: 'lancer', data: { id: 'Sauvegarde CRM' } }])
  })

  it('#/s/calendrier/nouvelle ouvre tout de suite le formulaire de nouvelle tâche (« Planifier » des sauvegardes)', () => {
    const Full = bloc.Full!
    render(<Full id="nouvelle" />)
    act(() => link.emit('calendrier:etat', ETAT))
    expect(screen.getByRole('region', { name: 'Nouvelle tâche' })).toBeTruthy()
    expect(bloc.sessionTitle!('nouvelle')).toBe('Nouvelle tâche')
  })

  it('une tâche @reboot ou un timer du système ne se lance pas', () => {
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('calendrier:etat', ETAT))
    fireEvent.click(screen.getByRole('button', { name: /watchdog/ }))
    expect(screen.queryByRole('button', { name: 'Lancer maintenant' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /sysstat-collect/ }))
    expect(screen.getByText(/lecture seulement/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull()
  })

  it('montre la sortie d’un lancement', () => {
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('calendrier:etat', ETAT))
    act(() => link.emit('calendrier:lancements', [{ id: 'l1', tache: 'x', nom: 'Sauvegarde CRM', debut: NOW - MIN, fin: NOW, code: 0, enCours: false, sortie: 'sauvegarde terminée' }]))
    expect(within(screen.getByRole('region', { name: 'Lancés d’ici' })).getByText('sauvegarde terminée')).toBeTruthy()
  })

  it('ajoute une tâche : aperçu en clair, ligne exacte, confirmation, version', async () => {
    vi.useRealTimers() // l'aperçu attend 250 ms
    link.respond = (_t, action, data: any) =>
      action === 'apercu' ? { frequence: 'chaque lundi à 09:00', prochaines: [NOW + 2 * 24 * H] } : action === 'ajouter' ? { sauvegarde: 'crontab-x.txt', version: 'v2' } : null
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('calendrier:etat', ETAT))
    fireEvent.click(screen.getByRole('button', { name: '+ nouvelle tâche' }))
    const form = screen.getByRole('form', { name: 'Nouvelle tâche' })
    fireEvent.change(within(form).getByPlaceholderText('Sauvegarde CRM'), { target: { value: 'Rapport' } })
    fireEvent.change(within(form).getByDisplayValue('Chaque jour'), { target: { value: 'semaine' } })
    fireEvent.change(within(form).getByLabelText('Heure (Québec)'), { target: { value: '09:00' } })
    fireEvent.change(within(form).getByPlaceholderText(/x\.sh/), { target: { value: '/home/alex/scripts/rapport.sh' } })
    await act(async () => new Promise((r) => setTimeout(r, 320)))
    const apercus = link.acts.filter((a) => a.action === 'apercu')
    expect(apercus.at(-1)!.data).toEqual({ horaire: expect.stringMatching(/^0 1[34] \* \* 1$/) })
    expect(within(form).getByText('Chaque lundi à 09:00')).toBeTruthy()
    expect(within(form).getByText(/^# @nom Rapport 0 1[34] \* \* 1 \/home\/alex\/scripts\/rapport\.sh$/)).toBeTruthy()
    fireEvent.click(within(form).getByRole('button', { name: 'Ajouter' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Écrire' })))
    expect(link.acts.at(-1)).toEqual({
      topic: 'calendrier',
      action: 'ajouter',
      data: { horaire: expect.stringMatching(/^0 1[34] \* \* 1$/), commande: '/home/alex/scripts/rapport.sh', nom: 'Rapport', version: 'v1' },
    })
    expect(screen.getByRole('status').textContent).toContain('crontab-x.txt')
  })

  it('une erreur d’écriture reste affichée sous le bouton', async () => {
    vi.useRealTimers()
    link.respond = (_t, action) => {
      if (action === 'apercu') return { frequence: 'aux 5 min', prochaines: [] }
      throw new Error('La crontab a changé depuis que tu l’as ouverte.')
    }
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('calendrier:etat', ETAT))
    fireEvent.click(screen.getByRole('button', { name: /synchro pubs/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }))
    const form = screen.getByRole('form', { name: 'Modifier synchro pubs' })
    expect((within(form).getByPlaceholderText('30 7 * * *') as HTMLInputElement).value).toBe('0 3 * * *')
    await act(async () => new Promise((r) => setTimeout(r, 320)))
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Écrire' })))
    expect(link.acts.at(-1)).toMatchObject({ action: 'modifier', data: { id: 'synchro pubs', horaire: '0 3 * * *', version: 'v1' } })
    expect(screen.getByRole('alert').textContent).toBe('La crontab a changé depuis que tu l’as ouverte.')
  })
})
