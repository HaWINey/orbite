import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { instant } from '../../temps.ts'
import type { Etat } from '../../types.ts'
import { register } from '../index.ts'
import { conflits, placer } from '../plan.ts'

const N = instant('2026-12-22T10:00')
let t: TestContext
afterEach(() => t?.close())

/** Un faux Battlefield : il garde les événements créés et sait tomber en panne. */
function fauxCrm() {
  const f = {
    panne: false,
    perdre: false,
    refuser: '' as string,
    evs: new Map<string, any>(),
    rdv: [] as any[],
    trajets: [] as any[],
    appels: [] as Array<{ nom: string; args: any }>,
    n: 0,
    fetch: (async (url: string, init: any) => {
      if (f.panne) throw new Error('fetch failed')
      const rep = (resultat: unknown, status = 200, extra = {}) => new Response(JSON.stringify({ ok: status < 300, enAttente: false, resultat, ...extra }), { status })
      expect(init.headers.Authorization).toBe('Bearer bm_test')
      const outil = String(url).split('/').at(-1)!
      const b = JSON.parse(init.body)
      const nom = outil === 'executer_action_crm' ? b.action : outil
      const a = outil === 'executer_action_crm' ? b.arguments : b
      f.appels.push({ nom, args: a })
      if (nom === 'agenda_a_venir') {
        const de = Date.parse(a.du), fin = de + a.jours * 86_400_000
        const touche = (d: string, e: string) => Date.parse(e) > de && Date.parse(d) < fin
        return rep({
          evenements: f.rdv.filter((x) => touche(x.debut, x.fin)),
          agendaEquipe: [...f.evs].map(([id, e]) => ({ type: 'agendaEvent', id: `${id}|${e.debut}`, titre: e.titre, typeEvenement: 'x', debut: e.debut, fin: e.fin, journeeEntiere: e.journee, notes: e.notes, personnes: ['l’utilisateur'], modifiable: true })).filter((x) => touche(x.debut, x.fin)),
          chantiers: [],
        })
      }
      if (nom === 'agenda.creerEvenement' || nom === 'agenda.modifierEvenement') {
        if (f.refuser) return rep({ ok: false, error: f.refuser }, 400)
        const id = a.id ?? `crm${++f.n}`
        f.evs.set(id, { titre: a.titre, debut: new Date(instant(a.debut)).toISOString(), fin: new Date(instant(a.fin)).toISOString(), journee: a.journeeEntiere, notes: a.notes, brut: a })
        if (f.perdre) throw new Error('fetch failed') // créé, mais la réponse se perd
        return rep({ ok: true, id })
      }
      if (nom === 'agenda.supprimerEvenement') {
        if (a.portee === 'serie') f.evs.delete(a.id)
        return rep({ ok: true })
      }
      if (nom === 'taches.lister') return rep([{ id: 't1', titre: 'Appeler', echeance: null, priorite: 'HAUTE', statut: 'A_FAIRE' }])
      if (nom === 'agenda.trajets') return rep({ trajets: f.trajets })
      return rep({ ok: true })
    }) as unknown as typeof fetch,
  }
  return f
}

async function monter(o: { crm?: ReturnType<typeof fauxCrm>; now?: () => number } = {}) {
  t = makeTestContext('agenda', { blocConfig: o.crm ? { crm: 'http://crm', cle: 'bm_test', moi: 'u1', nom: 'l’utilisateur' } : {}, fetch: o.crm?.fetch, now: o.now ?? (() => N) })
  await register(t.ctx)
  const c = t.client()
  c.sub('agenda:etat')
  await tick(40)
  return { c, etat: () => c.value<Etat>('agenda:etat')! }
}
const dentiste = { titre: 'Dentiste', debut: '2026-12-23T14:00', fin: '2026-12-23T15:00', rappels: [60] }

describe('l’agenda seul', () => {
  it('crée, change une seule fois d’une série, efface et remet', async () => {
    const { c, etat } = await monter()
    const { id } = await c.act('agenda', 'enregistrer', { evenement: { titre: 'Hockey', debut: '2026-12-23T20:00', fin: '2026-12-23T21:00', rec: { freq: 'semaine', jours: [3] } } })
    await c.act('agenda', 'enregistrer', { evenement: { ...etat().evenements[0], debut: '2026-12-31T20:00', fin: '2026-12-31T21:00' }, jour: '2026-12-30' })
    expect(etat().evenements.map((e) => [e.titre, !!e.rec, e.sauf])).toEqual([['Hockey', true, ['2026-12-30']], ['Hockey', false, []]])
    const { evenement } = await c.act('agenda', 'supprimer', { id })
    expect(etat().evenements).toHaveLength(1)
    await c.act('agenda', 'restaurer', { evenement })
    expect(etat().evenements.find((e) => e.id === id)?.sauf).toEqual(['2026-12-30'])
  })
  it('refuse ce qui n’a pas de sens', async () => {
    const { c } = await monter()
    await expect(c.act('agenda', 'enregistrer', { evenement: { ...dentiste, fin: dentiste.debut } })).rejects.toThrow('La fin doit venir après le début')
    await expect(c.act('agenda', 'enregistrer', { evenement: { ...dentiste, debut: '2026-02-31T10:00' } })).rejects.toThrow('pas valide')
    await expect(c.act('agenda', 'enregistrer', { evenement: { ...dentiste, titre: ' ' } })).rejects.toThrow('titre')
  })
  it('rappelle une seule fois, à la bonne heure, et garde tout sur le disque', async () => {
    let now = instant('2026-12-23T13:00')
    const { c } = await monter({ now: () => now })
    await c.act('agenda', 'enregistrer', { evenement: dentiste })
    await t.close()
    const dossier = t.ctx.dataDir
    const t2 = makeTestContext('agenda', { now: () => now })
    ;(t2.ctx as any).dataDir = dossier
    await register(t2.ctx)
    expect(t2.notices.map((n) => [n.title, n.body])).toEqual([['Dentiste', '14 h']])
    await t2.close()
  })
})

describe('avec Battlefield', () => {
  it('rend un événement perso en privé, sans le montrer deux fois', async () => {
    const f = fauxCrm()
    const { c, etat } = await monter({ crm: f })
    await c.act('agenda', 'enregistrer', { evenement: dentiste })
    await c.act('agenda', 'rafraichir')
    expect([...f.evs.values()].map((e) => e.brut)).toMatchObject([{ type: 'PERSONNEL', visibilite: 'PRIVE', bloqueDispos: true, participantIds: ['u1'], debut: '2026-12-23T14:00' }])
    expect(etat().travail).toEqual([])
    expect(etat().synchro).toMatchObject({ active: true, erreur: null, attente: 0 })
  })
  it('en panne : garde tout et rattrape au retour', async () => {
    const f = fauxCrm()
    f.panne = true
    const { c, etat } = await monter({ crm: f })
    await c.act('agenda', 'enregistrer', { evenement: dentiste })
    await tick(20)
    expect(etat().synchro).toMatchObject({ attente: 1, erreur: expect.stringContaining('ne répond pas') })
    f.panne = false
    await c.act('agenda', 'rafraichir')
    expect(f.evs.size).toBe(1)
    expect(etat().synchro).toMatchObject({ attente: 0, erreur: null })
  })
  it('réponse perdue : pas de double', async () => {
    const f = fauxCrm()
    const { c } = await monter({ crm: f })
    f.perdre = true
    await c.act('agenda', 'enregistrer', { evenement: dentiste })
    await tick(30)
    f.perdre = false
    await c.act('agenda', 'rafraichir')
    expect(f.evs.size).toBe(1)
  })
  it('déplacé ou effacé dans Battlefield : ça revient ici', async () => {
    const f = fauxCrm()
    const { c, etat } = await monter({ crm: f })
    await c.act('agenda', 'enregistrer', { evenement: dentiste })
    await c.act('agenda', 'rafraichir')
    const e = f.evs.get('crm1')
    e.debut = new Date(instant('2026-12-24T09:00')).toISOString()
    e.fin = new Date(instant('2026-12-24T10:30')).toISOString()
    await c.act('agenda', 'rafraichir')
    expect(etat().evenements[0]).toMatchObject({ debut: '2026-12-24T09:00', fin: '2026-12-24T10:30', rappels: [60] })
    expect(f.appels.filter((a) => a.nom === 'agenda.modifierEvenement')).toEqual([])
    f.evs.clear()
    await c.act('agenda', 'rafraichir')
    expect(etat().evenements).toHaveLength(1)
    await c.act('agenda', 'rafraichir')
    expect(etat().evenements).toHaveLength(0)
  })
  it('effacé ici : effacé là-bas ; une fois d’une série aussi', async () => {
    const f = fauxCrm()
    const { c } = await monter({ crm: f })
    const { id } = await c.act('agenda', 'enregistrer', { evenement: { ...dentiste, rec: { freq: 'jour' } } })
    await c.act('agenda', 'supprimer', { id, jour: '2026-12-25' })
    await c.act('agenda', 'rafraichir')
    expect(f.appels.filter((a) => a.nom === 'agenda.supprimerEvenement').map((a) => a.args)).toEqual([{ id: 'crm1|2026-12-25T19:00:00.000Z', portee: 'occurrence' }])
    await c.act('agenda', 'supprimer', { id })
    await c.act('agenda', 'rafraichir')
    expect(f.evs.size).toBe(0)
  })
  it('un refus se voit et n’est pas répété', async () => {
    const f = fauxCrm()
    const { c, etat } = await monter({ crm: f })
    f.refuser = 'Plage horaire invalide.'
    await c.act('agenda', 'enregistrer', { evenement: dentiste })
    await c.act('agenda', 'rafraichir')
    await c.act('agenda', 'rafraichir')
    expect(etat().synchro.erreur).toContain('Plage horaire invalide')
    expect(f.appels.filter((a) => a.nom === 'agenda.creerEvenement')).toHaveLength(1)
  })
  it('conflit dans « À toi », départ avancé par la neige', async () => {
    const f = fauxCrm()
    const iso = (m: string) => new Date(instant(m)).toISOString()
    f.rdv = [{ type: 'leadRdv', id: 'L', libelle: 'Client', typeRdv: 'Visite', enPersonne: true, adresse: 'Québec', debut: iso('2026-12-22T14:30'), fin: iso('2026-12-22T15:30'), personne: 'l’utilisateur', fiche: '/leads/L' }]
    f.trajets = [{ minutes: 28, retourAuBureau: false, depuis: 'bureau', versRdv: { type: 'leadRdv', id: 'L' } }]
    const { c, etat } = await monter({ crm: f })
    await c.act('agenda', 'enregistrer', { evenement: { titre: 'Dentiste', debut: '2026-12-22T14:00', fin: '2026-12-22T15:00' } })
    await c.act('agenda', 'rafraichir')
    expect(t.atoi().map((x) => x.title)).toEqual(['Dentiste et Client en même temps'])
    expect(etat().departs[0]).toMatchObject({ partir: instant('2026-12-22T14:02'), marge: 0 })
    t.ctx.events.emit('meteo', { episodes: [{ type: 'neige', de: instant('2026-12-22T12:00'), a: instant('2026-12-22T18:00'), prob: 80 }] })
    expect(etat().departs[0]).toMatchObject({ partir: instant('2026-12-22T13:52'), marge: 10, raison: 'neige' })
    await c.act('agenda', 'ignorer', { cle: etat().conflits[0].cle })
    expect(t.atoi()).toEqual([])
  })
})

describe('les trous', () => {
  const tache = (id: string, duree: number, p = {}) => ({ id, titre: id, duree, cree: 0, ...p })
  it('l’échéance d’abord, jamais par-dessus autre chose, demain si la journée est pleine', () => {
    const p = placer([tache('a', 30), tache('b', 60, { echeance: '2026-12-22' }), tache('c', 600)], [{ debut: instant('2026-12-22T10:30'), fin: instant('2026-12-22T12:00') }], N)
    expect(p.b.debut).toBe(instant('2026-12-22T12:15'))
    expect(p.a.debut).toBe(instant('2026-12-22T13:30'))
    expect(p.c.debut).toBe(instant('2026-12-23T08:00'))
  })
  it('deux rendez-vous de travail ne sont pas mon affaire', () => {
    const o = (cle: string, perso: boolean) => ({ cle, titre: cle, debut: N + 1000, fin: N + 9000, perso })
    expect(conflits([o('a', false), o('b', false)], N)).toEqual([])
    expect(conflits([o('a', false), o('b', true)], N)).toHaveLength(1)
  })
})
