import { describe, expect, it } from 'vitest'
import { frequence, intervalleMin, occurrences, precedente, valideHoraire } from '../horaire.ts'

// 20 décembre 2026, 23 h 00 UTC = 18 h 00 au Québec (heure normale, UTC−5).
const now = Date.UTC(2026, 11, 20, 23, 0)
const o = { tz: 'UTC', now }

describe('fréquence en clair (cron en UTC, affichée à l’heure du Québec)', () => {
  it.each([
    ['* * * * *', 'chaque minute'],
    ['*/2 * * * *', 'aux 2 min'],
    ['*/15 * * * *', 'aux 15 min'],
    ['45 * * * *', 'chaque heure à :45'],
    ['7,22,37,52 * * * *', 'chaque heure à :07, :22, :37 et :52'],
    ['15 */3 * * *', 'aux 3 h, à :15'],
    ['30 7 * * *', 'chaque jour à 02:30'],
    ['17 6,18 * * *', 'chaque jour à 01:17 et 13:17'],
    ['0 10 * * 0', 'chaque dimanche à 05:00'],
    ['0 5 * * 0', 'chaque dimanche à 00:00'],
    ['0 3 * * 1', 'chaque dimanche à 22:00'],
    ['0 14 * * 1-5', 'du lundi au vendredi à 09:00'],
    ['30 3 2-9 * *', 'du 1er au 8 de chaque mois à 22:30'],
    ['0 12 1 * *', 'le 1er de chaque mois à 07:00'],
    ['30 4 15 4 *', 'le 15 avril à 00:30'],
    ['@reboot', 'au démarrage'],
    ['@daily', 'chaque jour à 19:00'],
    ['@hourly', 'chaque heure à :00'],
  ])('%s → %s', (expr, attendu) => {
    expect(frequence(expr, o)).toBe(attendu)
  })

  it('les trimestres gardent les mois', () => {
    expect(frequence('30 4 10 1,4,7,10 *', o)).toBe('le 9 de janvier, avril, juillet et octobre à 23:30')
  })

  it('retombe sur l’expression brute quand c’est trop tordu', () => {
    expect(frequence('*/5 2-4 * * 1', o)).toBe('selon « */5 2-4 * * 1 »')
  })
})

describe('occurrences', () => {
  it('donne les prochaines exécutions dans la fenêtre', () => {
    const r = occurrences('30 7 * * *', now, now + 3 * 86_400_000, 'UTC')
    expect(r.map((t) => new Date(t).toISOString())).toEqual([
      '2026-12-21T07:30:00.000Z',
      '2026-12-22T07:30:00.000Z',
      '2026-12-23T07:30:00.000Z',
    ])
  })
  it('borne le nombre', () => {
    expect(occurrences('* * * * *', now, now + 86_400_000, 'UTC', 10)).toHaveLength(10)
  })
  it('@reboot et une expression invalide n’ont pas d’occurrences', () => {
    expect(occurrences('@reboot', now, now + 86_400_000, 'UTC')).toEqual([])
    expect(occurrences('nimporte quoi', now, now + 86_400_000, 'UTC')).toEqual([])
  })
  it('précédente et intervalle', () => {
    expect(new Date(precedente('*/2 * * * *', now + 30_000, 'UTC')!).toISOString()).toBe('2026-12-20T23:00:00.000Z')
    expect(intervalleMin('*/2 * * * *', now, 'UTC')).toBe(2)
    expect(intervalleMin('15 */3 * * *', now, 'UTC')).toBe(180)
    expect(intervalleMin('@reboot', now, 'UTC')).toBeNull()
  })
})

describe('validation d’un horaire écrit par l’utilisateur', () => {
  it.each(['*/2 * * * *', '30 7 * * *', '0 10 * * 0', '0 0 1 jan *', '@daily', '@reboot', '30 4 10 1,4,7,10 *'])('accepte %s', (e) => {
    expect(valideHoraire(e)).toBeNull()
  })
  it.each([
    ['', 'Écris un horaire.'],
    ['* * * *', 'Un horaire cron a 5 champs (minute heure jour mois jour-de-semaine).'],
    ['0 0 * * * *', 'Un horaire cron a 5 champs (minute heure jour mois jour-de-semaine).'],
    ['61 * * * *', 'Horaire invalide : minute hors limites (0 à 59).'],
    ['0 0 L * *', 'Caractère non permis par le cron du serveur : « L ».'],
    ['@bientot', 'Raccourci inconnu : « @bientot ».'],
  ])('refuse « %s »', (e, msg) => {
    expect(valideHoraire(e)).toBe(msg)
  })
})
