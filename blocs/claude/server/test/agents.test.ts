import { appendFileSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Agents, type Fin } from '../agents.ts'
import { Conversation } from '../journal.ts'

const line = (o: object) => JSON.stringify({ isSidechain: true, timestamp: new Date().toISOString(), ...o }) + '\n'
const bash = (id: string, command: string) => line({ type: 'assistant', uuid: `u-${id}`, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })

let dir: string
let journal: string
const jsonl = (id: string) => join(dir, `agent-${id}.jsonl`)
function agent(id: string, meta: object = {}) {
  writeFileSync(join(dir, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'general-purpose', description: `Lot ${id}`, toolUseId: `toolu_${id}`, ...meta }))
  writeFileSync(jsonl(id), line({ type: 'user', uuid: 'p', message: { content: 'Fais le lot.' } }) + bash('b1', 'npm test'))
}
const vue = (o: { since?: number; ends?: Map<string, Fin>; ouverts?: string[] } = {}) => ({ since: o.since ?? 0, ends: o.ends ?? new Map(), ouverts: new Set(o.ouverts ?? []) })

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'orbite-test-agents-'))
  journal = join(root, 's1.jsonl')
  dir = join(root, 's1', 'subagents')
  mkdirSync(dir, { recursive: true })
})

describe('sous-agents', () => {
  it('au travail : son nom, l’outil qui l’a lancé, ce qu’il fait', async () => {
    agent('a1')
    const a = new Agents(journal, { history: 1e6, maxItems: 400 })
    await a.refresh(vue())
    expect(a.list()).toMatchObject([{ id: 'a1', tool: 'toolu_a1', desc: 'Lot a1', state: 'working', doing: '→ npm test' }])
    expect(a.working()).toBe(1)
  })

  it('fini par sa fiche, par l’avis de fin, arrêté si tué ou si Claude a redémarré', async () => {
    agent('fiche', { finished: true })
    agent('avis')
    agent('tue')
    agent('vieux')
    const avant = (Date.now() - 60_000) / 1000
    utimesSync(jsonl('vieux'), avant, avant)
    const a = new Agents(journal, { history: 1e6, maxItems: 400 })
    const ends = new Map([['toolu_avis', { ts: Date.now(), ok: true }], ['toolu_tue', { ts: Date.now(), ok: false }]])
    await a.refresh(vue({ ends, since: Date.now() - 30_000 }))
    expect(Object.fromEntries(a.list().map((x) => [x.id, x.state]))).toEqual({ fiche: 'done', avis: 'done', tue: 'stopped', vieux: 'stopped' })
    expect(a.working()).toBe(0)
  })

  it('relancé après sa fin : il travaille de nouveau', async () => {
    agent('a1')
    const a = new Agents(journal, { history: 1e6, maxItems: 400 })
    await a.refresh(vue({ ends: new Map([['toolu_a1', { ts: Date.now() - 60_000, ok: true }]]) }))
    expect(a.working()).toBe(1)
  })

  it('un agent regardé : sa conversation, puis seulement les ajouts ; un inconnu ne donne rien', async () => {
    agent('a1')
    const a = new Agents(journal, { history: 1e6, maxItems: 400 })
    await a.refresh(vue())
    expect((await a.items('a1'))!.map((i) => i.kind)).toEqual(['user', 'tool'])
    expect(await a.items('../s1')).toBeNull()
    appendFileSync(jsonl('a1'), bash('b2', 'npm run build'))
    expect((await a.refresh(vue({ ouverts: ['a1'] }))).get('a1')!.map((i) => i.id)).toEqual(['b2'])
    expect((await a.refresh(vue({ ouverts: ['a1'] }))).size).toBe(0)
  })
})

describe('avis de fin dans la conversation', () => {
  const notice = (s: string) => `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_a1</tool-use-id>\n<status>${s}</status>\n</task-notification>`
  it('lu dans un message ou dans la file, sans s’afficher', () => {
    const c = new Conversation()
    c.add({ type: 'user', uuid: 'n', timestamp: '2026-12-21T23:00:00Z', message: { content: notice('completed') } })
    expect(c.agentEnds.get('toolu_a1')).toEqual({ ts: Date.parse('2026-12-21T23:00:00Z'), ok: true })
    c.add({ type: 'queue-operation', timestamp: '2026-12-21T23:01:00Z', content: notice('killed') })
    expect(c.agentEnds.get('toolu_a1')).toMatchObject({ ok: false })
    expect(c.items).toEqual([])
  })
  it('le résumé d’une conversation compactée ne s’affiche pas comme un message', () => {
    const c = new Conversation({ agent: true })
    c.add({ type: 'system', subtype: 'compact_boundary', uuid: 'c' })
    c.add({ type: 'user', uuid: 'r', isSidechain: true, isCompactSummary: true, message: { content: 'This session is being continued…' } })
    expect(c.items.map((i) => i.kind)).toEqual(['event'])
  })
  it('un agent lancé en arrière-plan n’est pas fini quand l’outil répond', () => {
    const c = new Conversation()
    const go = (id: string, r: object) => {
      c.add({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Agent', input: { description: 'Lot' } }] } })
      c.add({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: r })
    }
    go('fond', { isAsync: true, status: 'async_launched' })
    go('avant', { status: 'completed' })
    expect([...c.agentEnds.keys()]).toEqual(['avant'])
  })
})
