import { describe, expect, it } from 'vitest'
import { bornes, lire } from '../../phrase.ts'
import { fois, instant, mur } from '../../temps.ts'
import type { Evenement } from '../../types.ts'

// Mardi 22 décembre 2026, 10 h au Québec
const N = instant('2026-12-22T10:00')
const l = (s: string) => lire(s, N)

describe('une phrase suffit', () => {
  it.each([
    ['dentiste mardi 14h, rappelle-moi 1h avant', { titre: 'dentiste', jour: '2026-12-29', heure: '14:00', rappels: [60], sorte: 'evenement' }],
    ['souper chez mes parents vendredi 18h30-21h', { titre: 'souper chez mes parents', jour: '2026-12-25', heure: '18:30', duree: 150, sorte: 'evenement' }],
    ['rencontre avec Luc demain de 9h à 11h @ 12 rue des Pins', { titre: 'rencontre avec Luc', jour: '2026-12-23', heure: '09:00', duree: 120, lieu: '12 rue des Pins' }],
    ['appeler le fournisseur 20 min', { titre: 'appeler le fournisseur', duree: 20, sorte: 'tache' }],
    ['payer les taxes avant le 15 janvier', { titre: 'payer les taxes', jour: '2027-01-15', sorte: 'tache' }],
    ['hockey tous les mercredis 20h', { titre: 'hockey', jour: '2026-12-23', heure: '20:00', rec: { freq: 'semaine', jours: [3] } }],
    ['vacances du 4 au 11 janvier', { titre: 'vacances', jour: '2027-01-04', jourFin: '2027-01-11', sorte: 'evenement' }],
    ['cinéma ce soir 7h', { titre: 'cinéma', jour: '2026-12-22', heure: '19:00' }],
    ['gym 6h', { titre: 'gym', jour: '2026-12-23', heure: '06:00' }],
    ['travail : réunion après-demain 8 h 15 pendant 45 min', { titre: 'réunion', genre: 'travail', jour: '2026-12-24', heure: '08:15', duree: 45 }],
    ['fête de maman le 3 mars chaque année', { titre: 'fête de maman', jour: '2027-03-03', rec: { freq: 'annee' }, sorte: 'evenement' }],
    ['acheter du lait', { titre: 'acheter du lait', sorte: 'tache' }],
    ['vétérinaire dans 3 jours à midi', { titre: 'vétérinaire', jour: '2026-12-25', heure: '12:00' }],
  ])('%s', (s, attendu) => expect(l(s)).toMatchObject(attendu))

  it('sans heure : la journée entière ; avec : une heure par défaut', () => {
    expect(bornes(l('vacances du 4 au 11 janvier'), N)).toEqual({ journee: true, debut: '2027-01-04', fin: '2027-01-11' })
    expect(bornes(l('dentiste mardi 23h30'), N)).toEqual({ journee: false, debut: '2026-12-29T23:30', fin: '2026-12-30T00:30' })
  })
})

const ev = (p: Partial<Evenement>): Evenement => ({ id: 'a', titre: 'x', genre: 'perso', journee: false, debut: '2026-12-22T14:00', fin: '2026-12-22T15:00', rappels: [], bloque: true, sauf: [], ...p })

describe('le temps du Québec', () => {
  it('aller-retour, été comme hiver', () => {
    for (const m of ['2026-07-01T14:00', '2026-12-22T14:00', '2027-03-14T03:30', '2026-11-01T00:30']) expect(mur(instant(m))).toBe(m)
    expect(new Date(instant('2026-12-22T14:00')).toISOString()).toBe('2026-12-22T19:00:00.000Z')
  })
  it('une série garde son heure au changement d’heure, sans les jours retirés', () => {
    const s = ev({ debut: '2027-03-12T09:00', fin: '2027-03-12T10:00', rec: { freq: 'jour', fin: '2027-03-15' }, sauf: ['2027-03-13'] })
    const f = fois(s, instant('2027-03-01'), instant('2027-04-01'))
    expect(f.map((x) => mur(x.debut))).toEqual(['2027-03-12T09:00', '2027-03-14T09:00', '2027-03-15T09:00'])
    expect(f.every((x) => x.fin - x.debut === 3_600_000)).toBe(true)
  })
  it('plusieurs jours : visible au milieu', () => {
    const v = ev({ journee: true, debut: '2027-01-04', fin: '2027-01-11' })
    expect(fois(v, instant('2027-01-07'), instant('2027-01-08'))).toHaveLength(1)
    expect(fois(v, instant('2027-01-12'), instant('2027-01-13'))).toHaveLength(0)
  })
})
