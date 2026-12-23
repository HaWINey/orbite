/** De vrais écrans de Claude Code 2.1.354 (fixtures/ecrans). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mentioned } from '../docs.ts'
import { parseMenu } from '../menu.ts'
import { keysFor, parseScreen } from '../screen.ts'

const fx = (n: string) => readFileSync(join(import.meta.dirname, 'fixtures/ecrans', `${n}.txt`), 'utf8')
const labels = (n: string) => parseMenu(fx(n))!.options.map((o) => o.label)

describe('menus', () => {
  it('question à choix simple', () => {
    const s = parseScreen(fx('question'))
    expect(s.kind).toBe('menu')
    expect(s.menu).toMatchObject({ body: ['Quelle couleur préfères-tu ?'], cursor: 0 })
    expect(s.menu!.options).toEqual([
      { label: 'Rouge', desc: 'Choisir la couleur rouge' },
      { label: 'Bleu', desc: 'Choisir la couleur bleue' },
      { label: 'Type something else', free: true },
    ])
  })
  it('choix multiples : cases, réponse libre, Next', () => {
    expect(parseMenu(fx('multi'))!.options.map((o) => o.checked)).toEqual([false, false, false, false, undefined])
    expect(labels('multi').at(-1)).toBe('Next')
    expect(parseMenu(fx('libre2'))).toMatchObject({ cursor: 4 })
    expect(labels('envoi')).toEqual(['Submit answers', 'Cancel'])
  })
  it('dossier de confiance (sans numéros)', () => {
    expect(labels('confiance')).toEqual(['No, exit', 'Yes, I trust this folder'])
    expect(parseMenu(fx('confiance'))!.cursor).toBe(0)
  })
  it('/model : tous les modèles, et « cette session seulement »', () => {
    const m = parseMenu(fx('modele'))!
    expect(m.options.map((o) => o.label)).toEqual(['Default (recommended)', 'Opus 5.6', 'Fable 5.2', 'Sonnet 5.6', 'Haiku 5.5 ✔', 'More models'])
    expect(m.cursor).toBe(4)
    expect(m.hints.map((h) => h.key)).toEqual(['Up', 'Down', 's', 'Enter', 'Escape'])
  })
  it('/effort : pas d’options, des touches', () => {
    const m = parseMenu(fx('effort'))!
    expect(m.options).toEqual([])
    expect(m.hints.map((h) => h.key)).toEqual(['Left', 'Right', 's', 'Enter', 'Escape'])
  })
  it('question seule, avec un trait à gauche', () => {
    const r = '─'.repeat(40)
    const m = parseMenu(`${r}\n  Ask · Résultat\n\n  │ Est-ce bien le\n  │ résultat ?\n\n  ❯ 1. Oui\n    2. Non\n\n  enter to select · esc to cancel`)!
    expect(m.body).toEqual(['Est-ce bien le', 'résultat ?'])
  })
  it('au repos : pas de menu', () => expect(parseScreen(fx('apres')).kind).toBe('idle'))
})

it('permission dont une option passe sur deux lignes', () => {
  const s = parseScreen(fx('permission'))
  expect(s.kind).toBe('permission')
  expect(s.prompt!.options).toHaveLength(4)
  expect(s.prompt!.question).toBe('Do you want to proceed?')
  expect(keysFor(s.prompt!, 'yes')).toEqual(['Enter'])
  expect(keysFor(s.prompt!, 'always')).toEqual(['Down', 'Enter'])
  expect(s.menu!.options).toHaveLength(4)
})

it('documents nommés dans la conversation', () => {
  const items: any[] = [
    { id: '1', kind: 'text', ts: 1, text: 'Voici `rapport final.pdf` et /srv/x/devis.docx. Vois https://a.ca/b.pdf' },
    { id: '2', kind: 'user', ts: 1, text: '/etc/secret.txt' },
  ]
  expect(mentioned(items, '/srv/p')).toEqual(expect.arrayContaining(['/srv/p/rapport final.pdf', '/srv/x/devis.docx']))
  expect(mentioned(items, '/srv/p').join()).not.toMatch(/secret|a\.ca/)
})
