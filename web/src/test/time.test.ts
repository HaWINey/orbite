import { describe, expect, it } from 'vitest'
import { greeting, phaseOf, PHASES, quebecNow } from '../core/time.ts'

describe('phaseOf (heure du Québec)', () => {
  it.each([
    [0, 'nuit'],
    [4, 'nuit'],
    [5, 'aube'],
    [6, 'aube'],
    [7, 'matin'],
    [10, 'matin'],
    [11, 'midi'],
    [13, 'midi'],
    [14, 'aprem'],
    [16, 'crepuscule'],
    [17, 'crepuscule'],
    [18, 'soir'],
    [21, 'soir'],
    [22, 'nuit'],
    [23, 'nuit'],
  ])('%i h → %s', (h, p) => expect(phaseOf(h)).toBe(p))

  it('connaît les 7 moments dans l’ordre du jour', () => {
    expect(PHASES.map((p) => p.key)).toEqual(['aube', 'matin', 'midi', 'aprem', 'crepuscule', 'soir', 'nuit'])
  })
})

describe('quebecNow', () => {
  it("l'hiver, Québec est à UTC−5", () => {
    expect(quebecNow(new Date('2026-12-21T00:30:00Z')).h).toBe(19)
  })
  it("l'été, Québec est à UTC−4", () => {
    expect(quebecNow(new Date('2026-07-01T16:00:00Z')).h).toBe(12)
  })
  it('donne minutes, secondes, jour et date en français', () => {
    const n = quebecNow(new Date('2026-12-21T00:30:15Z'))
    expect(n).toMatchObject({ h: 19, m: 30, s: 15, weekday: 'dimanche' })
    expect(n.dateLabel).toBe('dimanche 20 décembre')
  })
  it('minuit vaut 0, pas 24', () => {
    expect(quebecNow(new Date('2026-12-21T05:00:00Z')).h).toBe(0)
  })
})

describe('greeting', () => {
  it.each([
    [3, 'Bonsoir'],
    [5, 'Bonjour'],
    [11, 'Bonjour'],
    [12, 'Bon après-midi'],
    [17, 'Bon après-midi'],
    [18, 'Bonsoir'],
  ])('%i h → %s', (h, g) => expect(greeting(h)).toBe(g))
})
