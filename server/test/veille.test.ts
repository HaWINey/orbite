import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AToiEntry, Notice } from '../src/types.ts'
import { VeilleAtoi } from '../src/veille.ts'

const dir = () => mkdtempSync(join(tmpdir(), 'orbite-veille-'))
const entry = (id: string, severity: AToiEntry['severity'], extra: Partial<AToiEntry> = {}): AToiEntry => ({
  id,
  bloc: id.split(':')[0],
  since: 1,
  title: `t-${id}`,
  severity,
  ...extra,
})

describe('VeilleAtoi : un NOUVEL élément « À toi » ask ou fault → une notification', () => {
  it('notifie une fois chaque nouvel élément ask ou fault, jamais un caution', () => {
    const out: Notice[] = []
    const v = new VeilleAtoi(join(dir(), 'vus.json'), (n) => out.push(n), { now: () => 0 })
    v.update([entry('claude:crm', 'ask', { detail: 'Il attend ta réponse.', href: '#/s/claude/crm' }), entry('docker:x', 'caution')])
    v.update([entry('claude:crm', 'ask', { detail: 'Il attend ta réponse.', href: '#/s/claude/crm' }), entry('docker:x', 'caution')])
    expect(out).toEqual([{ title: 't-claude:crm', body: 'Il attend ta réponse.', href: '#/s/claude/crm', tag: 'atoi:claude:crm' }])
    v.update([entry('docker:x', 'fault')])
    expect(out[1]).toEqual({ title: 't-docker:x', body: 'Quelque chose est planté.', href: '#/', tag: 'atoi:docker:x' })
    v.update([entry('a:b', 'ask')])
    expect(out[2].body).toBe('Ça t’attend dans Orbite.')
    expect(out).toHaveLength(3)
  })

  it('ne renotifie pas un élément qui revient vite (redémarrage, bloc qui republie), mais oui après 15 min', () => {
    let now = 0
    const out: Notice[] = []
    const file = join(dir(), 'vus.json')
    const v = new VeilleAtoi(file, (n) => out.push(n), { now: () => now })
    v.update([entry('a:1', 'ask')])
    v.update([])
    now += 10 * 60_000
    // Nouveau processus (Orbite redémarré) : la mémoire vient du disque.
    const v2 = new VeilleAtoi(file, (n) => out.push(n), { now: () => now })
    v2.update([entry('a:1', 'ask')])
    expect(out).toHaveLength(1)
    v2.update([])
    now += 16 * 60_000
    v2.update([])
    v2.update([entry('a:1', 'ask')])
    expect(out).toHaveLength(2)
    expect(existsSync(file)).toBe(true)
  })

  it('notify: false : le bloc envoie déjà sa propre notification, le cœur se tait', () => {
    const out: Notice[] = []
    const v = new VeilleAtoi(join(dir(), 'vus.json'), (n) => out.push(n))
    v.update([entry('docker:plante', 'fault', { notify: false })])
    expect(out).toEqual([])
  })

  it('un fichier de mémoire illisible ne bloque rien', () => {
    const out: Notice[] = []
    const v = new VeilleAtoi(join(dir(), 'absent', 'x', 'vus.json'), (n) => out.push(n))
    v.update([entry('a:1', 'fault')])
    expect(out).toHaveLength(1)
  })
})
