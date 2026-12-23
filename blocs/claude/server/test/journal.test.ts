import { appendFileSync, mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Conversation, JsonlTail, projectDir, summarize } from '../journal.ts'

const fx = (n: string) => readFileSync(join(import.meta.dirname, 'fixtures', n), 'utf8')
const lines = (s: string) => s.split('\n').filter(Boolean).map((l) => JSON.parse(l))

describe('projectDir', () => {
  it('remplace chaque caractère hors [A-Za-z0-9-] par -', () => {
    expect(projectDir('/docker/crm')).toBe('-docker-crm')
    expect(projectDir('/home/alex/mon projet.v2')).toBe('-home-alex-mon-projet-v2')
  })
})

describe('Conversation', () => {
  it('met en forme messages, texte, outils, diffs et métadonnées', () => {
    const c = new Conversation()
    for (const e of lines(fx('conversation.jsonl'))) c.add(e)
    const kinds = c.items.map((i) => i.kind + (i.kind === 'tool' ? ':' + i.name : ''))
    expect(kinds).toEqual(['user', 'text', 'tool:Read', 'tool:Edit', 'tool:Write', 'tool:Bash'])
    const [user, text, read, edit, write, bash] = c.items as any[]
    expect(user).toMatchObject({ text: 'Ajoute le champ téléphone au formulaire de lead, avec la validation.', ts: Date.parse('2026-12-20T23:56:00.000Z') })
    expect(text.text).toContain('| 418 | Québec |')
    expect(read).toMatchObject({ status: 'ok', input: { file_path: '/docker/crm/src/leads/LeadForm.tsx' } })
    expect(edit).toMatchObject({ status: 'ok', file: '/docker/crm/src/leads/LeadForm.tsx', added: 2, removed: 1, created: false })
    expect(edit.patch[0].lines).toHaveLength(4)
    expect(write).toMatchObject({ status: 'ok', file: '/docker/crm/rapport.html', created: true, added: 2, removed: 0 })
    expect(write.patch[0].lines).toEqual(['+<h1>Rapport</h1>', '+<p>ok</p>'])
    expect(bash).toMatchObject({ status: 'pending', input: { command: 'npm test', description: 'Lance la suite de tests' } })
    expect(c.meta).toMatchObject({ title: 'Champ téléphone du formulaire de lead', model: 'claude-opus-5-5', branch: 'main', cwd: '/docker/crm', mode: 'auto' })
    expect(c.pendingTool()).toEqual({ id: 'toolu_bash', name: 'Bash', summary: 'npm test' })
    expect(c.files()).toEqual([
      { path: '/docker/crm/rapport.html', added: 2, removed: 0, created: true, ts: Date.parse('2026-12-20T23:56:09.300Z') },
      { path: '/docker/crm/src/leads/LeadForm.tsx', added: 2, removed: 1, created: false, ts: Date.parse('2026-12-20T23:56:08.400Z') },
    ])
  })

  it('met à jour l’outil quand son résultat arrive, et signale ce qui a changé', () => {
    const c = new Conversation()
    for (const e of lines(fx('conversation.jsonl'))) c.add(e)
    c.drain()
    for (const e of lines(fx('suite.jsonl'))) c.add(e)
    const changed = c.drain()
    const bash = changed.find((i) => i.id === 'toolu_bash') as any
    expect(bash).toMatchObject({ status: 'ok', byUser: true })
    expect(bash.output).toContain('41 passed')
    expect(c.pendingTool()).toBeNull()
    const tail = c.items.slice(6).map((i: any) => [i.kind, i.text ?? i.ms ?? i.status])
    expect(tail).toEqual([
      ['text', 'Les 41 tests passent.\n\n```ts\nconst tel = /^(418|581|367)\\d{7}$/\n```'],
      ['end', 85000],
      ['event', 'Commande /clear'],
      ['event', 'Interrompu par toi'],
      ['event', 'Erreur de l’API : overloaded'],
      ['user', 'Et le README aussi\n[image]'],
      ['tool', 'denied'],
    ])
    expect(c.drain()).toEqual([])
  })

  it('garde au plus `max` éléments (les plus récents)', () => {
    const c = new Conversation({ max: 3 })
    for (const e of lines(fx('conversation.jsonl'))) c.add(e)
    expect(c.items.map((i) => i.id)).toEqual(['toolu_edit', 'toolu_write', 'toolu_bash'])
  })

  it('ignore les lignes inconnues ou abîmées', () => {
    const c = new Conversation()
    c.add({ type: 'mystère' })
    c.add(null)
    c.add({ type: 'assistant', message: { content: 'pas un tableau' } })
    expect(c.items).toEqual([])
  })
})

describe('summarize', () => {
  it('résume un élément en une ligne pour la carte', () => {
    const c = new Conversation()
    for (const e of lines(fx('conversation.jsonl'))) c.add(e)
    expect(c.items.map(summarize)).toEqual([
      '› Ajoute le champ téléphone au formulaire de lead, avec la validation.',
      "J'ajoute un champ telephone au formulaire.",
      '✓ Lu LeadForm.tsx',
      '✓ Modifié LeadForm.tsx · +2 −1',
      '✓ Créé rapport.html · +2',
      '→ npm test',
    ])
  })
})

describe('JsonlTail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbite-test-claude-tail-'))

  it('lit la fin du fichier, puis seulement les ajouts, ligne entière par ligne entière', async () => {
    const f = join(dir, 'a.jsonl')
    writeFileSync(f, fx('conversation.jsonl'))
    const t = new JsonlTail(f)
    expect(await t.init(1 << 20)).toHaveLength(13)
    expect(await t.poll()).toEqual([])
    appendFileSync(f, '{"type":"ai-title","aiTitle":"x"}\n{"type":"ai-ti')
    expect(await t.poll()).toEqual([{ type: 'ai-title', aiTitle: 'x' }])
    appendFileSync(f, 'tle","aiTitle":"y"}\n')
    expect(await t.poll()).toEqual([{ type: 'ai-title', aiTitle: 'y' }])
  })

  it('ne relit jamais tout un gros fichier : part des derniers octets et saute la ligne coupée', async () => {
    const f = join(dir, 'b.jsonl')
    writeFileSync(f, Array.from({ length: 2000 }, (_, i) => JSON.stringify({ type: 'x', i })).join('\n') + '\n')
    const t = new JsonlTail(f)
    const got = await t.init(1000)
    expect(got.length).toBeGreaterThan(10)
    expect(got.length).toBeLessThan(100)
    expect(got.at(-1)).toEqual({ type: 'x', i: 1999 })
    expect(got.every((o: any) => o.type === 'x')).toBe(true)
  })

  it('repart de zéro si le fichier rapetisse', async () => {
    const f = join(dir, 'c.jsonl')
    writeFileSync(f, '{"a":1}\n{"a":2}\n')
    const t = new JsonlTail(f)
    await t.init(1 << 20)
    truncateSync(f, 0)
    appendFileSync(f, '{"a":3}\n')
    expect(await t.poll()).toEqual([{ a: 3 }])
  })

  it('un fichier absent ne plante pas', async () => {
    const t = new JsonlTail(join(dir, 'absent.jsonl'))
    expect(await t.init(100)).toEqual([])
    expect(await t.poll()).toEqual([])
  })
})

describe('messages envoyés pendant que Claude travaille', () => {
  const ts = '2026-12-23T00:14:52.621Z'
  const q = (operation: string, content?: string) => ({ type: 'queue-operation', operation, timestamp: ts, ...(content && { content }) })
  const joint = (prompt: string, kind = 'human') => ({ type: 'attachment', uuid: 'a1', timestamp: ts, attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind } } })

  it('en file, puis dans la conversation là où Claude l’a lu', () => {
    const c = new Conversation()
    c.add(q('enqueue', 'aussi swipe rapide'))
    expect(c.enFile()).toMatchObject([{ text: 'aussi swipe rapide', ts: Date.parse(ts) }])
    expect(c.items).toEqual([])
    c.add(q('remove', 'aussi swipe rapide'))
    c.add(joint('aussi swipe rapide'))
    expect(c.enFile()).toEqual([])
    expect(c.items).toEqual([{ id: 'a1', kind: 'user', ts: Date.parse(ts), text: 'aussi swipe rapide' }])
  })

  it('lu au tour suivant (dequeue) ; les avis de sous-agents ne se montrent jamais', () => {
    const c = new Conversation()
    const avis = '<task-notification>\n<status>completed</status>'
    c.add(q('enqueue', avis))
    c.add(q('enqueue', 'la suite'))
    expect(c.enFile().map((f) => f.text)).toEqual(['la suite'])
    c.add(q('dequeue'))
    expect(c.enFile().map((f) => f.text)).toEqual(['la suite'])
    c.add(q('dequeue'))
    expect(c.enFile()).toEqual([])
    c.add(joint(avis, 'task-notification'))
    expect(c.items).toEqual([])
  })
})
