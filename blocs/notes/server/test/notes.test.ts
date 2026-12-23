import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeRun } from '../../../../server/src/run.ts'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import type { Run } from '../../../../server/src/types.ts'
import { register } from '../index.ts'

/** Le vrai git, mais seulement dans le dossier temporaire du test (makeTestContext → dataDir jetable). */
const realRun = makeRun()
const gitOnly: Run = async (cmd, args, opts) => {
  if (cmd !== 'git') throw new Error(`commande inattendue : ${cmd}`)
  return realRun(cmd, args, opts)
}

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
function commits(dir: string): string[] {
  try {
    return git(dir, 'log', '--format=%s').trim().split('\n').filter(Boolean)
  } catch {
    return [] // pas encore de commit
  }
}

async function waitFor(f: () => boolean, ms = 3000) {
  for (let i = 0; i < ms / 10; i++) {
    if (f()) return
    await tick(10)
  }
  throw new Error('délai dépassé')
}

describe('bloc notes (serveur)', () => {
  let t: TestContext
  afterEach(() => t?.close())

  async function start(blocConfig: Record<string, unknown> = {}) {
    t = makeTestContext('notes', { run: gitOnly, blocConfig: { delaiCommit: 0, ...blocConfig } })
    await register(t.ctx)
    return t.client()
  }

  it('range les notes dans son dossier de données, qui devient un dépôt git', async () => {
    await start()
    expect(existsSync(join(t.ctx.dataDir, '.git'))).toBe(true)
    expect(t.ctx.dataDir).toContain('notes')
  })

  it('crée une note, la publie dans la liste et la commite', async () => {
    const c = await start()
    c.sub('notes:liste')
    await tick(5)
    expect(c.value('notes:liste')).toEqual([])
    const { id } = await c.act('notes', 'creer', { texte: '# Serveur à faire\nSauvegarder Plex.' })
    expect(id).toMatch(/^\d{4}-\d{2}-\d{2}-\d{2}h\d{2}$/)
    expect(readFileSync(join(t.ctx.dataDir, `${id}.md`), 'utf8')).toBe('# Serveur à faire\nSauvegarder Plex.')
    await tick(5)
    expect(c.value('notes:liste')).toMatchObject([{ id, titre: 'Serveur à faire', extrait: 'Sauvegarder Plex.', epingle: false }])
    await waitFor(() => commits(t.ctx.dataDir).length === 1)
    expect(commits(t.ctx.dataDir)).toEqual(['Nouvelle note : Serveur à faire'])
  })

  it('deux notes créées la même minute ont chacune leur fichier', async () => {
    const c = await start()
    const a = await c.act('notes', 'creer', {})
    const b = await c.act('notes', 'creer', {})
    expect(a.id).not.toBe(b.id)
    expect(readdirSync(t.ctx.dataDir).filter((f) => f.endsWith('.md')).length).toBe(2)
  })

  it('enregistre le texte, publie la note et refuse une version périmée (autre appareil)', async () => {
    const c = await start()
    const { id } = await c.act('notes', 'creer', { texte: 'Brouillon' })
    await waitFor(() => commits(t.ctx.dataDir).length === 1) // git peut être lent (Mac) : un commit à la fois
    c.sub(`notes:note:${id}`)
    await tick(5)
    const n0 = c.value(`notes:note:${id}`)
    expect(n0).toMatchObject({ id, texte: 'Brouillon', titre: 'Brouillon', epingle: false })
    const r = await c.act('notes', 'enregistrer', { id, texte: '# Idées Orbite\nBouton plex', version: n0.version })
    expect(r.version).not.toBe(n0.version)
    await tick(5)
    expect(c.value(`notes:note:${id}`)).toMatchObject({ texte: '# Idées Orbite\nBouton plex', titre: 'Idées Orbite', version: r.version })
    await expect(c.act('notes', 'enregistrer', { id, texte: 'écrasé', version: n0.version })).rejects.toThrow(/changé ailleurs/)
    expect(c.value(`notes:note:${id}`).texte).toBe('# Idées Orbite\nBouton plex')
    await waitFor(() => commits(t.ctx.dataDir).length === 2)
    expect(commits(t.ctx.dataDir)[0]).toBe('Modifie : Idées Orbite')
  })

  it('un texte identique ne fait ni écriture ni commit', async () => {
    const c = await start()
    const { id } = await c.act('notes', 'creer', { texte: 'Pareil' })
    await waitFor(() => commits(t.ctx.dataDir).length === 1)
    await c.act('notes', 'enregistrer', { id, texte: 'Pareil' })
    await tick(50)
    expect(commits(t.ctx.dataDir).length).toBe(1)
  })

  it('regroupe les enregistrements rapprochés en un seul commit', async () => {
    const c = await start({ delaiCommit: 600 })
    const { id } = await c.act('notes', 'creer', { texte: 'A' })
    await waitFor(() => commits(t.ctx.dataDir).length === 1)
    await c.act('notes', 'enregistrer', { id, texte: 'AB' })
    await c.act('notes', 'enregistrer', { id, texte: 'ABC' })
    await c.act('notes', 'enregistrer', { id, texte: 'ABCD' })
    await tick(20)
    expect(commits(t.ctx.dataDir).length).toBe(1)
    await waitFor(() => commits(t.ctx.dataDir).length === 2)
    await tick(150)
    expect(commits(t.ctx.dataDir)).toEqual(['Modifie : ABCD', 'Nouvelle note : A'])
  })

  it('épingle : écrit le front-matter, met la note en tête de liste', async () => {
    const c = await start()
    const a = await c.act('notes', 'creer', { texte: 'Vieille' })
    await waitFor(() => commits(t.ctx.dataDir).length === 1) // git peut être lent (Mac) : un commit à la fois
    const b = await c.act('notes', 'creer', { texte: 'Récente' })
    await waitFor(() => commits(t.ctx.dataDir).length === 2)
    c.sub('notes:liste')
    await tick(5)
    await c.act('notes', 'epingler', { id: a.id, epingle: true })
    await tick(5)
    expect(c.value('notes:liste').map((n: any) => [n.id, n.epingle])).toEqual([
      [a.id, true],
      [b.id, false],
    ])
    expect(readFileSync(join(t.ctx.dataDir, `${a.id}.md`), 'utf8')).toBe('---\nepingle: true\n---\nVieille')
    await waitFor(() => commits(t.ctx.dataDir)[0] === 'Épingle : Vieille')
  })

  it('lie une note à une session et à un conteneur, et refuse un nom bizarre', async () => {
    const c = await start()
    const { id } = await c.act('notes', 'creer', { texte: 'Plex', session: 'claude-crm' })
    expect(readFileSync(join(t.ctx.dataDir, `${id}.md`), 'utf8')).toBe('---\nsession: claude-crm\n---\nPlex')
    await c.act('notes', 'lier', { id, conteneur: 'plex', session: null })
    expect(readFileSync(join(t.ctx.dataDir, `${id}.md`), 'utf8')).toBe('---\nconteneur: plex\n---\nPlex')
    c.sub(`notes:note:${id}`)
    await tick(5)
    expect(c.value(`notes:note:${id}`)).toMatchObject({ conteneur: 'plex' })
    expect(c.value(`notes:note:${id}`).session).toBeUndefined()
    await expect(c.act('notes', 'lier', { id, session: 'a\nepingle: true' })).rejects.toThrow(/Nom de session/)
    await expect(c.act('notes', 'lier', { id, conteneur: '../../x' })).rejects.toThrow(/Nom de conteneur/)
  })

  it('supprime une note : fichier retiré, sujet vidé, commit', async () => {
    const c = await start()
    const { id } = await c.act('notes', 'creer', { texte: 'À jeter' })
    await waitFor(() => commits(t.ctx.dataDir).length === 1) // git peut être lent (Mac) : un commit à la fois
    c.sub(`notes:note:${id}`)
    c.sub('notes:liste')
    await tick(5)
    await c.act('notes', 'supprimer', { id })
    await tick(5)
    expect(existsSync(join(t.ctx.dataDir, `${id}.md`))).toBe(false)
    expect(c.value(`notes:note:${id}`)).toBeNull()
    expect(c.value('notes:liste')).toEqual([])
    await waitFor(() => commits(t.ctx.dataDir)[0] === 'Supprime : À jeter')
    // L'historique garde le texte : on peut toujours la retrouver avec git.
    expect(git(t.ctx.dataDir, 'show', `HEAD~1:${id}.md`)).toBe('À jeter')
  })

  it('refuse les identifiants qui sortiraient du dossier', async () => {
    const c = await start()
    for (const id of ['../x', 'a/b', '.git', 'A', '', 'x.md']) {
      await expect(c.act('notes', 'enregistrer', { id, texte: 'x' })).rejects.toThrow(/introuvable/)
      await expect(c.act('notes', 'supprimer', { id })).rejects.toThrow(/introuvable/)
    }
    c.sub('notes:note:../../etc/passwd')
    await tick(5)
    expect(c.value('notes:note:../../etc/passwd')).toBeNull()
  })

  it('refuse un texte trop long ou qui n’est pas du texte', async () => {
    const c = await start()
    await expect(c.act('notes', 'creer', { texte: 'x'.repeat(300_000) })).rejects.toThrow(/trop longue/)
    await expect(c.act('notes', 'creer', { texte: 42 })).rejects.toThrow(/texte/)
  })

  it('cherche en plein texte (accents et majuscules ignorés)', async () => {
    const c = await start()
    await c.act('notes', 'creer', { texte: '# Serveur à faire\nSauvegarder Plex et robot-musique.' })
    await c.act('notes', 'creer', { texte: '# Idées\nBouton « redémarrer plex ».' })
    await c.act('notes', 'creer', { texte: '# Épicerie\nlait' })
    const r = await c.act('notes', 'chercher', { q: 'REDEMARRER' })
    expect(r).toMatchObject([{ titre: 'Idées' }])
    expect((await c.act('notes', 'chercher', { q: 'plex' })).length).toBe(2)
    expect(await c.act('notes', 'chercher', { q: '' })).toEqual([])
  })

  it('relit les notes existantes au démarrage, et voit un fichier ajouté à la main', async () => {
    t = makeTestContext('notes', { run: gitOnly, blocConfig: { delaiCommit: 0 } })
    writeFileSync(join(t.ctx.dataDir, 'deja-la.md'), '---\nepingle: true\n---\n# Déjà là\ncorps')
    writeFileSync(join(t.ctx.dataDir, 'pas une note.txt'), 'ignoré')
    await register(t.ctx)
    const c = t.client()
    c.sub('notes:liste')
    await tick(5)
    expect(c.value('notes:liste')).toMatchObject([{ id: 'deja-la', titre: 'Déjà là', epingle: true }])
    writeFileSync(join(t.ctx.dataDir, 'a-la-main.md'), '# Écrite au terminal')
    await waitFor(() => (c.value('notes:liste') ?? []).length === 2)
    expect(c.value('notes:liste').map((n: any) => n.id)).toContain('a-la-main')
  })

  it('n’appelle que git, toujours avec un tableau d’arguments dans son dossier', async () => {
    const calls: Array<[string, string[]]> = []
    t = makeTestContext('notes', {
      blocConfig: { delaiCommit: 0 },
      run: async (cmd, args, opts) => {
        calls.push([cmd, args])
        return gitOnly(cmd, args, opts)
      },
    })
    await register(t.ctx)
    const c = t.client()
    await c.act('notes', 'creer', { texte: '"; rm -rf ~ #' })
    await waitFor(() => commits(t.ctx.dataDir).length === 1)
    expect(calls.every(([cmd, args]) => cmd === 'git' && Array.isArray(args) && args[0] === '-C' && args[1] === t.ctx.dataDir)).toBe(true)
  })

  it('reste utilisable sans git (les notes sont quand même écrites)', async () => {
    t = makeTestContext('notes', {
      blocConfig: { delaiCommit: 0 },
      run: async () => {
        throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
      },
    })
    await register(t.ctx)
    const c = t.client()
    const { id } = await c.act('notes', 'creer', { texte: 'Sans git' })
    expect(readFileSync(join(t.ctx.dataDir, `${id}.md`), 'utf8')).toBe('Sans git')
  })

  it('à la fermeture, commite ce qui attendait encore', async () => {
    const c = await start({ delaiCommit: 60_000 })
    const { id } = await c.act('notes', 'creer', { texte: 'Nouvelle' })
    await waitFor(() => commits(t.ctx.dataDir).length === 1)
    await c.act('notes', 'enregistrer', { id, texte: 'Avant de fermer' })
    await tick(20)
    expect(commits(t.ctx.dataDir).length).toBe(1)
    const dir = t.ctx.dataDir
    await t.close()
    expect(commits(dir)).toEqual(['Modifie : Avant de fermer', 'Nouvelle note : Nouvelle'])
  })

  it('une note se range dans un projet (écrit dans le fichier), se sort, et donne son chemin', async () => {
    const c = await start()
    const { id } = await c.act('notes', 'creer', { texte: 'Idées', projet: 'orbite' })
    const f = join(t.ctx.dataDir, `${id}.md`)
    expect(readFileSync(f, 'utf8')).toBe('---\nprojet: orbite\n---\nIdées')
    expect(await c.act('notes', 'chemin', { id })).toBe(f)
    await c.act('notes', 'lier', { id, projet: null })
    expect(readFileSync(f, 'utf8')).toBe('Idées')
    await expect(c.act('notes', 'lier', { id, projet: '../x' })).rejects.toThrow(/Projet invalide/)
    await expect(c.act('notes', 'chemin', { id: '../../etc/passwd' })).rejects.toThrow(/introuvable/)
  })
})
