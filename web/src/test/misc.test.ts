import { describe, expect, it } from 'vitest'
import { parseRoute, sessionHref } from '../core/route.ts'
import { neverCache, notificationFromPush, targetUrl } from '../swlogic.ts'

describe('routes', () => {
  it.each([
    ['', { view: 'maison' }],
    ['#/', { view: 'maison' }],
    ['#/s/term/crm-dev', { view: 'session', kind: 'term', id: 'crm-dev' }],
    ['#/s/term/mon%20projet', { view: 'session', kind: 'term', id: 'mon projet' }],
    ['#/t/terminal', { view: 'tab', name: 'terminal' }],
    ['#/s/term', { view: 'maison' }],
    ['#/s/term/%E0%A4%A', { view: 'maison' }],
  ])('%s', (hash, route) => expect(parseRoute(hash)).toEqual(route))
  it('sessionHref encode le nom', () => expect(sessionHref('term', 'a b/c')).toBe('#/s/term/a%20b%2Fc'))
})

describe('Service Worker', () => {
  it('ne met jamais en cache /ws, /b/* ni /api/*', () => {
    expect(neverCache('/ws')).toBe(true)
    expect(neverCache('/b/terminal/term/x')).toBe(true)
    expect(neverCache('/api/blocs')).toBe(true)
    expect(neverCache('/')).toBe(false)
    expect(neverCache('/assets/index.js')).toBe(false)
    expect(neverCache('/wsx')).toBe(false)
  })
  it('un push {title, body, href} devient une notification', () => {
    const n = notificationFromPush(JSON.stringify({ title: 'Claude a fini', body: 'claude-crm', href: '#/s/claude/claude-crm', tag: 'c' }))
    expect(n.title).toBe('Claude a fini')
    expect(n.options).toMatchObject({ body: 'claude-crm', tag: 'c', data: { href: '#/s/claude/claude-crm' } })
  })
  it('un push illisible donne quand même une notification', () => {
    expect(notificationFromPush('pas du json').options.body).toBe('pas du json')
    expect(notificationFromPush(null).title).toBe('Orbite')
  })
  it('le toucher ouvre une page d’Orbite, jamais un autre site', () => {
    const o = 'https://orbite.ts.net:4443'
    expect(targetUrl('#/s/term/x', o)).toBe(`${o}/#/s/term/x`)
    expect(targetUrl(`${o}/#/`, o)).toBe(`${o}/#/`)
    expect(targetUrl('https://mechant.example/', o)).toBe(`${o}/`)
    expect(targetUrl(undefined, o)).toBe(`${o}/`)
  })
})
