import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRun } from '../../../../server/src/run.ts'
import { makeTestContext, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'
import { Recherche } from '../recherche.ts'
import { calculer } from '../serie.ts'
import type { Bilan, Etat, Jete, Resultats } from '../types.ts'

let t: TestContext
let base: string
const p = (...x: string[]) => join(base, 'nas/data', ...x)
const act = <T = Bilan>(a: string, d: unknown) => t.client().act('fichiers', a, d) as Promise<T>
const lu = (...x: string[]) => readFile(p(...x), 'utf8')
const corbeille = async () => ((await t.app.inject('/api/b/fichiers/corbeille')).json() as { jetes: Jete[] }).jetes
const chercher = async (q: string) => (await t.app.inject(`/api/b/fichiers/chercher?q=${encodeURIComponent(q)}`)).json() as Resultats
const etat = () => {
  const c = t.client()
  c.sub('fichiers:etat')
  return vi.waitFor(() => {
    const v = c.value<Etat>('fichiers:etat')
    if (!v) throw new Error('pas encore')
    return v
  })
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'orbite-organiser-'))
  await mkdir(p('A/sous'), { recursive: true })
  await mkdir(p('B'))
  await mkdir(p('backups'))
  await mkdir(join(base, 'nas/libre'))
  await mkdir(join(base, 'dehors'))
  await writeFile(join(base, 'dehors/x.txt'), 'dehors')
  await writeFile(p('A/un.txt'), 'un')
  await writeFile(p('A/deux.txt'), 'deux')
  await writeFile(p('A/sous/.env'), 'CLE=1')
  await writeFile(p('A/sous/trois.txt'), 'trois')
  await writeFile(p('B/un.txt'), 'autre')
  await writeFile(join(base, 'nas/libre/lecture.txt'), 'lecture')
  await symlink(p('B/un.txt'), p('A/lien.txt'))
  t = makeTestContext('fichiers', { run: makeRun(), blocConfig: { indexHeures: 0, racines: [{ id: 'nas', label: 'NAS', path: join(base, 'nas'), ecriture: ['data'] }, { id: 'code', label: 'Code', path: join(base, 'dehors'), ecriture: [] }] } })
  await register(t.ctx)
})
afterEach(async () => {
  await t.close()
  await rm(base, { recursive: true, force: true })
})

describe('déplacer', () => {
  it('ne prend jamais la place d’un autre, et s’annule', async () => {
    const b = await act('deplacer', { chemins: ['nas/data/A/un.txt', 'nas/data/A/sous'], dossier: 'nas/data/B' })
    expect(b).toEqual({ faits: [{ de: 'nas/data/A/un.txt', vers: 'nas/data/B/un-2.txt' }, { de: 'nas/data/A/sous', vers: 'nas/data/B/sous' }], erreurs: [] })
    expect(await lu('B/un.txt')).toBe('autre')
    expect(await lu('B/un-2.txt')).toBe('un')
    expect((await act('remettre', { faits: b.faits })).erreurs).toEqual([])
    expect(await lu('A/un.txt')).toBe('un')
    expect(await lu('A/sous/trois.txt')).toBe('trois')
    expect((await readdir(p('B'))).sort()).toEqual(['un.txt'])
  })
  it('un lien se déplace lui-même, jamais sa cible', async () => {
    await act('deplacer', { chemins: ['nas/data/A/lien.txt'], dossier: 'nas/data/A/sous' })
    expect(await lu('B/un.txt')).toBe('autre')
    expect(existsSync(p('A/sous/lien.txt'))).toBe(true)
  })
  it('refuse : dans lui-même, zones et sauvegardes, lecture seule, fichiers cachés, sortie', async () => {
    const non = async (chemin: string, dossier = 'nas/data/B') => expect((await act('deplacer', { chemins: [chemin], dossier })).erreurs, chemin).toHaveLength(1)
    await non('nas/data/A', 'nas/data/A/sous')
    await non('nas/data/A', 'nas/data/A')
    for (const c of ['nas/data', 'nas', 'nas/data/backups', 'nas/libre/lecture.txt', 'nas/data/A/sous/.env', 'nas/data/../../dehors/x.txt']) await non(c)
    for (const d of ['nas/libre', 'nas/data/backups', 'nas']) await expect(act('deplacer', { chemins: ['nas/data/A/un.txt'], dossier: d })).rejects.toThrow(/lecture seule/)
    expect(await lu('A/un.txt')).toBe('un')
  })
  it('les favoris suivent', async () => {
    await act('favori', { chemin: 'nas/data/A/sous', on: true })
    await act('deplacer', { chemins: ['nas/data/A'], dossier: 'nas/data/B' })
    expect((await etat()).favoris).toEqual(['nas/data/B/A/sous'])
  })
})

describe('renommer', () => {
  it('échange deux noms sans rien perdre, et s’annule', async () => {
    const paires = [{ nom: 'un.txt', nouveau: 'deux.txt' }, { nom: 'deux.txt', nouveau: 'un.txt' }]
    const b = await act('renommer', { dossier: 'nas/data/A', paires })
    expect([await lu('A/un.txt'), await lu('A/deux.txt')]).toEqual(['deux', 'un'])
    await act('remettre', { faits: b.faits })
    expect([await lu('A/un.txt'), await lu('A/deux.txt')]).toEqual(['un', 'deux'])
    expect((await readdir(p('A'))).sort()).toEqual(['deux.txt', 'lien.txt', 'sous', 'un.txt'])
  })
  it('une série invalide : rien ne change', async () => {
    for (const nouveau of ['deux.txt', '.env', '../x.txt', 'a/b', 'cle.pem', '']) {
      await expect(act('renommer', { dossier: 'nas/data/A', paires: [{ nom: 'sous', nouveau: 'ok' }, { nom: 'un.txt', nouveau }] }), nouveau).rejects.toThrow()
    }
    expect((await readdir(p('A'))).sort()).toEqual(['deux.txt', 'lien.txt', 'sous', 'un.txt'])
  })
  it('calcule une série : numéros, compagnons, conflits', () => {
    expect(calculer(['D1.ARW', 'D1.xmp', 'D2.ARW'], { mode: 'numeroter', base: 'Pavage', debut: 1 }).map((x) => x.nouveau)).toEqual(['Pavage 01.ARW', 'Pavage 01.xmp', 'Pavage 02.ARW'])
    expect(calculer(['a b.txt'], { mode: 'remplacer', cherche: ' ', par: '_' })[0].nouveau).toBe('a_b.txt')
    expect(calculer(['a.txt'], { mode: 'remplacer', cherche: 'a', par: 'b' }, ['b.txt'])[0].erreur).toBeTruthy()
    expect(calculer(['a1.txt', 'a2.txt'], { mode: 'remplacer', cherche: '1', par: '2' }).every((x) => x.erreur)).toBe(true)
  })
})

describe('corbeille', () => {
  it('jette, montre, restaure même si le dossier a disparu', async () => {
    const r = await act<Bilan & { ids: unknown[] }>('jeter', { chemins: ['nas/data/A/sous/trois.txt'] })
    expect(r.erreurs).toEqual([])
    await act('jeter', { chemins: ['nas/data/A'] })
    expect(existsSync(p('A'))).toBe(false)
    expect((await corbeille()).map((x) => [x.nom, x.de]).sort()).toEqual([['A', 'nas/data/A'], ['trois.txt', 'nas/data/A/sous/trois.txt']])
    expect((await etat()).corbeille).toBe(2)
    expect((await act('restaurer', { ids: r.ids })).faits[0].vers).toBe('nas/data/A/sous/trois.txt')
    expect(await lu('A/sous/trois.txt')).toBe('trois')
    // Le nom est repris : l'ancien dossier revient à côté.
    const a = await act('restaurer', { ids: await corbeille() })
    expect(a.faits[0].vers).toBe('nas/data/A-2')
    expect(await lu('A-2/un.txt')).toBe('un')
    expect(await corbeille()).toEqual([])
    expect(await readdir(p('.orbite-corbeille'))).toEqual([])
  })
  it('n’est jamais visible autrement, et ne jette pas les sauvegardes', async () => {
    await act('jeter', { chemins: ['nas/data/A/un.txt'] })
    const l = (await t.app.inject('/api/b/fichiers/liste?chemin=nas%2Fdata')).body
    expect(l).not.toContain('corbeille')
    expect((await t.app.inject('/api/b/fichiers/liste?chemin=nas%2Fdata%2F.orbite-corbeille')).statusCode).toBe(403)
    expect((await act('jeter', { chemins: ['nas/data/backups', 'nas/data', 'nas/libre/lecture.txt'] })).erreurs).toHaveLength(3)
  })
  it('efface pour de bon seulement ce qui est dans la corbeille', async () => {
    const r = await act<Bilan & { ids: Array<{ id: string; zone: string }> }>('jeter', { chemins: ['nas/data/A/un.txt', 'nas/data/A/deux.txt'] })
    for (const v of [{ id: '../../B', zone: 'nas/data' }, { id: '..', zone: 'nas/data' }, { id: r.ids[0].id, zone: 'nas/libre' }]) await expect(act('effacer', { ids: [v] })).rejects.toThrow()
    await act('effacer', { ids: [r.ids[0]] })
    expect((await corbeille()).map((x) => x.nom)).toEqual(['deux.txt'])
    await act('effacer', { tout: true })
    expect(await corbeille()).toEqual([])
    expect(await lu('B/un.txt')).toBe('autre')
  })
})

describe('copier', () => {
  it('copie un dossier sans ses secrets, garde les dates, ne laisse rien derrière', async () => {
    await utimes(p('A/un.txt'), 1000, 1000)
    await act('copier', { chemins: ['nas/data/A', 'nas/libre/lecture.txt'], dossier: 'nas/data/B' })
    await vi.waitFor(async () => expect((await etat()).travaux.map((x) => x.fini)).toEqual([true, true]))
    expect((await etat()).travaux[0].sautes).toBe(2)
    expect((await readdir(p('B'))).sort()).toEqual(['A', 'lecture.txt', 'un.txt'])
    expect(await readdir(p('B/A/sous'))).toEqual(['trois.txt'])
    expect((await stat(p('B/A/un.txt'))).mtimeMs).toBe(1_000_000)
    expect(await lu('A/un.txt')).toBe('un')
    await expect(act('copier', { chemins: ['nas/data/A'], dossier: 'nas/data/A/sous' })).rejects.toThrow(/lui-même/)
  })
})

describe('chercher', () => {
  it('trouve par nom, par dossier et par texte ; suit les changements ; ne montre aucun secret', async () => {
    await writeFile(p('B/Été à Québec.md'), 'La toiture du garage est à refaire.')
    await writeFile(p('B/mots-de-passe-secrets.txt'), 'toiture')
    execFileSync('python3', ['-c', `import zipfile;z=zipfile.ZipFile(${JSON.stringify(p('B/devis.docx'))},'w');z.writestr('word/document.xml','<w:p><w:t>Remplacer la clô</w:t><w:t>ture &amp; le patio</w:t></w:p>')`])
    await writeFile(p('B/plan.pdf'), PDF)
    await mkdir(join(base, 'dehors/copie'))
    await mkdir(join(base, 'dehors/metadata'))
    for (const f of ['copie/.git', 'copie/pochette.txt', 'metadata/pochette.txt', 'pochette.txt']) await writeFile(join(base, 'dehors', f), '')
    await act('indexer', {})
    await vi.waitFor(async () => expect((await chercher('zz')).index.textes).toBe(7), 15_000)
    expect((await chercher('ete quebec')).noms.map((x) => x.chemin)).toEqual(['nas/data/B/Été à Québec.md'])
    expect((await chercher('TOITURE')).textes).toMatchObject([{ chemin: 'nas/data/B/Été à Québec.md', extrait: expect.stringContaining('\u0001toiture\u0002') }])
    expect((await chercher('cloture')).textes[0].chemin).toBe('nas/data/B/devis.docx')
    expect((await chercher('excavation')).textes[0].chemin).toBe('nas/data/B/plan.pdf')
    expect((await chercher('env')).noms).toEqual([])
    expect((await chercher('pochette')).noms.map((x) => x.chemin)).toEqual(['code/pochette.txt'])
    expect((await chercher('"*( OR')).noms).toEqual([])
    await act('renommer', { dossier: 'nas/data', paires: [{ nom: 'A', nouveau: 'Chantiers' }] })
    await vi.waitFor(async () => expect((await chercher('trois')).noms.map((x) => x.chemin)).toEqual(['nas/data/Chantiers/sous/trois.txt']))
    await act('jeter', { chemins: ['nas/data/B/devis.docx'] })
    await vi.waitFor(async () => expect((await chercher('cloture')).textes).toEqual([]))
    expect((await stat(join(t.ctx.dataDir, 'index.db'))).mode & 0o77).toBe(0)
  }, 30_000)
})

describe('lecture des documents', () => {
  it('reprend après un redémarrage, sans retenir le document coupé comme illisible', async () => {
    let coupe = true
    const vrai = makeRun()
    const lus: string[] = []
    const ctx = { ...t.ctx, run: (async (c: string, a: string[], o: any) => {
      lus.push(a.at(-1)!)
      return coupe ? { code: 143, stdout: '', stderr: '' } : vrai(c, a, o)
    }) as typeof vrai }
    const racines = [{ id: 'nas', label: 'NAS', path: join(base, 'nas'), ecriture: ['data'] }]
    const db = join(base, 'x.db')
    const un = new Recherche(ctx, db, racines)
    void un.actualiser()
    await vi.waitFor(() => expect(lus).toHaveLength(1))
    await un.fermer()
    coupe = false
    const deux = new Recherche(ctx, db, racines)
    await deux.actualiser(false)
    expect((await deux.chercher('trois')).textes.map((x) => x.chemin)).toEqual(['nas/data/A/sous/trois.txt'])
    expect((await deux.chercher('trois')).index.textes).toBe(4)
    await deux.fermer()
  })
})

const flux = 'BT /F1 24 Tf 72 700 Td (Plan excavation 2026) Tj ET'
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${flux.length}>>stream
${flux}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`
