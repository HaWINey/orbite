import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { makeTestContext, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'

let t: TestContext
let home: string
let cwd: string
let panes: string
let asked: any[]
const line = (o: object) => JSON.stringify(o) + '\n'

function conv(id: string, title: string, entrypoint = 'cli') {
  const dir = join(home, 'projects', cwd.replace(/[^A-Za-z0-9-]/g, '-').replace(/^-tmp-/, '-srv-'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}.jsonl`), line({ type: 'user', cwd, entrypoint, message: { content: 'allo' } }) + line({ type: 'ai-title', aiTitle: title }))
  return join(dir, `${id}.jsonl`)
}
beforeEach(async () => {
  const root = mkdtempSync(join(tmpdir(), 'orbite-test-projets-'))
  home = join(root, 'claude')
  cwd = join(root, 'site')
  mkdirSync(cwd)
  mkdirSync(join(home, 'sessions'), { recursive: true })
  panes = ''
  asked = []
  t = makeTestContext('projets', {
    run: async (cmd) => ({ stdout: cmd === 'ps' ? ' 50 1 claude claude\n' : panes, stderr: '', code: 0 }),
    blocConfig: { claudeHome: home, depart: false, pause: 1 },
  })
  await t.ready
  for (const ev of ['terminal:ouvrir', 'terminal:fermer']) {
    t.ctx.events.on(ev, (q: any) => {
      asked.push({ ev, name: q.name, cwd: q.cwd, args: q.args, premier: q.premier })
      if (ev === 'terminal:fermer') panes = ''
      q.done({ name: q.name ?? 'claude' })
    })
  }
  await register(t.ctx)
})
afterEach(() => t.close())
const act = (a: string, d?: unknown) => t.client().act('projets', a, d) as Promise<any>

it('une nouvelle session reçoit la mémoire et la liste des conversations du projet', async () => {
  const f = conv('c1', 'Refonte du menu')
  conv('robot', 'Surveillance', 'sdk-cli')
  const p = await act('creer', { name: 'Site Rosé', cwd })
  expect(p.id).toBe('site-rose')
  expect(await act('ouvrir', { id: p.id })).toEqual({ session: 'claude-site-rose' })
  const dir = join(t.ctx.dataDir, p.id)
  expect(asked[0]).toMatchObject({ cwd, args: ['--append-system-prompt-file', join(dir, 'CONTEXTE.md')] })
  const ctx = readFileSync(join(dir, 'CONTEXTE.md'), 'utf8')
  expect(ctx).toContain(join(dir, 'MEMOIRE.md'))
  expect(ctx).toContain(`Refonte du menu · ${f}`)
  expect(ctx).not.toContain('Surveillance')
})

it('reprendre, supprimer vers la corbeille, puis restaurer', async () => {
  const f = conv('c1', 'Refonte')
  const p = await act('creer', { name: 'Site', cwd })
  await act('reprendre', { conv: 'c1' })
  expect(asked[0].args.slice(-2)).toEqual(['--resume', 'c1'])
  await act('supprimer', { conv: 'c1' })
  expect(existsSync(f)).toBe(false)
  const [j] = await act('corbeille')
  expect(j).toMatchObject({ title: 'Refonte', projet: p.id })
  await act('restaurer', { key: j.key })
  expect(readFileSync(f, 'utf8')).toContain('Refonte')
  expect(await act('corbeille')).toEqual([])
})

it('conversation ouverte : refuse si Claude travaille, sinon ferme la session', async () => {
  const f = conv('c1', 'Refonte')
  panes = ['claude-x', '%1', '50', cwd, 'claude', '', '1'].join('\t') + '\n'
  const info = (status: string) => writeFileSync(join(home, 'sessions', '50.json'), JSON.stringify({ sessionId: 'c1', cwd, status }))
  info('busy')
  await expect(act('supprimer', { conv: 'c1' })).rejects.toThrow(/travaille/)
  expect(existsSync(f)).toBe(true)
  info('idle')
  await act('supprimer', { session: 'claude-x' })
  expect(asked).toEqual([{ ev: 'terminal:fermer', name: 'claude-x', cwd: undefined, args: undefined }])
  expect(existsSync(f)).toBe(false)
})

it('mémoire : n’écrase pas ce que Claude vient d’écrire ; retirer un projet garde les conversations', async () => {
  const f = conv('c1', 'Refonte')
  const p = await act('creer', { name: 'Site', cwd })
  const { text } = await act('memoire', { id: p.id })
  await act('memoire-ecrire', { id: p.id, text: 'neuf', avant: text })
  await expect(act('memoire-ecrire', { id: p.id, text: 'x', avant: text })).rejects.toThrow(/entre-temps/)
  await act('retirer', { id: p.id })
  expect(existsSync(f)).toBe(true)
  expect(readdirSync(join(t.ctx.dataDir, 'corbeille-projets'))).toHaveLength(1)
})

it('ordonner : l’ordre est gardé sur le disque, et un projet oublié reste à la fin', async () => {
  for (const name of ['Un', 'Deux', 'Trois']) await act('creer', { name, cwd })
  await act('ordonner', { ids: ['trois', 'inconnu', 'un'] })
  const ids = () => JSON.parse(readFileSync(join(t.ctx.dataDir, 'projets.json'), 'utf8')).projets.map((p: any) => p.id)
  expect(ids()).toEqual(['trois', 'un', 'deux'])
  await expect(act('ordonner', { ids: 'trois' })).rejects.toThrow(/invalide/)
  expect(ids()).toEqual(['trois', 'un', 'deux'])
})

it('dit à quel projet appartient chaque session ouverte, sauf une conversation sortie du projet', async () => {
  conv('c1', 'Refonte')
  panes = ['claude-x', '%1', '50', cwd, 'claude', '', '1'].join('\t') + '\n'
  writeFileSync(join(home, 'sessions', '50.json'), JSON.stringify({ sessionId: 'c1', cwd, status: 'idle' }))
  const p = await act('creer', { name: 'Site', cwd })
  const vus: any[] = []
  const pub = t.ctx.hub.publish.bind(t.ctx.hub)
  t.ctx.hub.publish = ((s: string, d: any) => (s === 'projets:etat' && vus.push(d), pub(s, d))) as any
  await act('ordonner', { ids: [p.id] })
  expect(vus.at(-1).sessions).toEqual({ 'claude-x': { projet: p.id, conv: 'c1', title: 'Refonte' } })
  await act('ranger', { conv: 'c1', projet: null })
  expect(vus.at(-1).sessions['claude-x'].projet).toBeUndefined()
  expect(vus.at(-1).projets[0].recentes).toEqual([])
})

it('une session qui porte le nom du projet va dans ce projet, même ouverte ailleurs ; l’utilisateur peut l’en sortir', async () => {
  const f = conv('c1', 'Photos')
  const ailleurs = join(cwd, '..')
  panes = ['Orbite', '%1', '50', ailleurs, 'claude', '', '1'].join('\t') + '\n'
  writeFileSync(join(home, 'sessions', '50.json'), JSON.stringify({ sessionId: 'c1', cwd: ailleurs, status: 'idle' }))
  writeFileSync(f, readFileSync(f, 'utf8').replaceAll(JSON.stringify(cwd), JSON.stringify(ailleurs)))
  await act('creer', { name: 'Orbite', cwd })
  await act('ordonner', { ids: [] })
  const range = () => JSON.parse(readFileSync(join(t.ctx.dataDir, 'projets.json'), 'utf8')).conv
  expect(range()).toEqual({ c1: 'orbite' })
  await act('ranger', { conv: 'c1', projet: null })
  expect(range()).toEqual({ c1: 'sans' })
})

it('enlever un onglet de la barre : rien n’est fermé, il revient sur demande ou quand la session change', async () => {
  const f = conv('c1', 'Refonte')
  const info = (sessionId: string) => writeFileSync(join(home, 'sessions', '50.json'), JSON.stringify({ sessionId, cwd, status: 'idle' }))
  panes = ['claude-x', '%1', '50', cwd, 'claude', '', '1'].join('\t') + '\n'
  info('c1')
  const c = t.client()
  c.sub('projets:etat')
  await act('ordonner', { ids: [] })
  const caches = () => c.value('projets:etat').caches
  await act('cacher', { cle: 'claude-x' })
  expect(caches()).toEqual(['claude-x'])
  await act('ordonner', { ids: [] })
  expect(caches()).toEqual(['claude-x'])
  expect(existsSync(f)).toBe(true)
  expect(asked).toEqual([])
  await act('montrer', { cle: 'claude-x' })
  expect(caches()).toEqual([])
  await act('cacher', { cle: 'claude-x' })
  info('c2')
  await act('ordonner', { ids: [] })
  expect(caches()).toEqual([])
})

it('montre le titre revu par le bloc claude', async () => {
  conv('c1', 'Première demande')
  t.ctx.events.on('claude:titres', (q: any) => q.done({ c1: 'Gros travail' }))
  const p = await act('creer', { name: 'Site', cwd })
  const c = t.client()
  c.sub(`projets:liste:${p.id}`)
  await act('ordonner', { ids: [] })
  expect(c.value(`projets:liste:${p.id}`)[0].title).toBe('Gros travail')
})

it('une nouvelle conversation part avec la demande, sur une ligne et jamais comme option', async () => {
  const p = await act('creer', { name: 'Site', cwd })
  await act('ouvrir', { id: p.id, texte: 'Règle ça\r\npour l’accueil' })
  expect(asked[0].premier).toBe('Règle ça pour l’accueil')
  expect(asked[0].args).not.toContain(asked[0].premier)
  await act('ouvrir', { id: p.id, texte: '--dangerously-skip-permissions' })
  expect(asked[1].premier).toBe('Demande : --dangerously-skip-permissions')
  await act('ouvrir', { id: p.id })
  expect(asked[2].premier).toBeUndefined()
  await expect(act('ouvrir', { id: p.id, texte: '  ' })).rejects.toThrow(/vide/)
})
