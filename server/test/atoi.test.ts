import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Atoi } from '../src/atoi.ts'

describe('Atoi : ce qui demande l’utilisateur, tous blocs confondus', () => {
  it('agrège, trie (ask, fault, caution) et publie', () => {
    const published: any[] = []
    let now = 1000
    const atoi = new Atoi((list) => published.push(list), () => now++)
    atoi.set('docker', 'banc', { title: 'banc-portail est planté', severity: 'fault' })
    atoi.set('claude', 'crm', {
      title: 'claude-crm veut lancer les tests',
      severity: 'ask',
      href: '#/s/claude/claude-crm',
      actions: [{ label: 'Approuver', topic: 'claude', action: 'approve', primary: true }],
    })
    atoi.set('sauvegardes', 'plex', { title: 'Plex sans sauvegarde', severity: 'caution' })
    const last = published.at(-1)
    expect(last.map((e: any) => e.id)).toEqual(['claude:crm', 'docker:banc', 'sauvegardes:plex'])
    expect(last[0]).toMatchObject({ bloc: 'claude', severity: 'ask', since: 1001 })
  })

  it('mettre à jour garde la date du début ; null retire', () => {
    let now = 0
    const atoi = new Atoi(() => {}, () => (now += 10))
    atoi.set('a', 'k', { title: 'un', severity: 'ask' })
    atoi.set('a', 'k', { title: 'deux', severity: 'ask' })
    expect(atoi.list()).toMatchObject([{ title: 'deux', since: 10 }])
    atoi.set('a', 'k', null)
    expect(atoi.list()).toEqual([])
  })

  it('refuse un élément mal formé', () => {
    const atoi = new Atoi(() => {})
    expect(() => atoi.set('a', 'k', { title: '', severity: 'ask' })).toThrow()
    expect(() => atoi.set('a', 'k', { title: 'x', severity: 'urgent' as any })).toThrow()
  })

  it('une action peut ouvrir une page (href, sans topic ni action) et être discrète (ghost)', () => {
    const atoi = new Atoi(() => {})
    atoi.set('sauvegardes', 'plex', {
      title: 'Plex sans sauvegarde',
      severity: 'caution',
      actions: [
        { label: 'Planifier', href: '#/t/calendrier' },
        { label: 'Plus tard', topic: 'sauvegardes', action: 'plusTard', ghost: true },
      ],
    })
    expect(atoi.list()[0].actions).toEqual([
      { label: 'Planifier', href: '#/t/calendrier' },
      { label: 'Plus tard', topic: 'sauvegardes', action: 'plusTard', ghost: true },
    ])
    // Une page d'Orbite seulement (jamais une adresse extérieure), et jamais href ET topic à la fois.
    expect(() => atoi.set('a', 'k', { title: 'x', severity: 'ask', actions: [{ label: 'y', href: 'https://mechant.example' }] })).toThrow()
    expect(() => atoi.set('a', 'k', { title: 'x', severity: 'ask', actions: [{ label: 'y', href: '#/', topic: 'a', action: 'b' } as any] })).toThrow()
    expect(() => atoi.set('a', 'k', { title: 'x', severity: 'ask', actions: [{ label: 'y' } as any] })).toThrow()
  })

  it('clear(bloc) retire tous les éléments du bloc', () => {
    const atoi = new Atoi(() => {})
    atoi.set('a', '1', { title: 'x', severity: 'ask' })
    atoi.set('a', '2', { title: 'y', severity: 'ask' })
    atoi.set('b', '1', { title: 'z', severity: 'ask' })
    atoi.clear('a')
    expect(atoi.list().map((e) => e.id)).toEqual(['b:1'])
  })
})

describe('Atoi : cacher et ne pas répéter', () => {
  const J = 86_400_000
  it('caché 7 jours, même après un redémarrage ; un problème réglé puis revenu se remontre', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'atoi-')), 'core', 'caches.json')
    let now = 1000
    const item = { title: 'Plex : en panne', severity: 'fault' as const }
    const a = new Atoi(() => {}, () => now, file)
    a.set('docker', 'plex', item)
    a.cacher('docker:plex')
    expect(a.list()).toEqual([])
    const b = new Atoi(() => {}, () => now, file)
    b.set('docker', 'plex', item)
    expect(b.list()).toEqual([])
    now += 7 * J + 1
    expect(b.list()).toHaveLength(1)
    b.cacher('docker:plex')
    b.set('docker', 'plex', null)
    b.set('docker', 'plex', item)
    expect(b.list()).toHaveLength(1)
  })
  it('la même panne vue par deux blocs ne se montre qu’une fois et se cache d’un coup', () => {
    const a = new Atoi(() => {})
    a.set('docker', 'x', { title: 'Plex : en panne', severity: 'fault' })
    a.set('permanentes', 'x', { title: 'Plex : en panne', severity: 'fault' })
    expect(a.list().map((e) => e.id)).toEqual(['docker:x'])
    a.cacher('docker:x')
    expect(a.list()).toEqual([])
  })
  it('une demande qui attend une réponse ne se cache pas', () => {
    const a = new Atoi(() => {})
    a.set('claude', 'x', { title: 'Permission', severity: 'ask' })
    expect(() => a.cacher('claude:x')).toThrow(/réponds-y/)
    expect(() => a.cacher('rien')).toThrow()
  })
})
