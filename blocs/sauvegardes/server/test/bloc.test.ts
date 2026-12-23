import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'
import type { Etat } from '../types.ts'

const H = 3_600_000
const stamp = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'

/** Un journal comme celui des scripts du CRM, dont la dernière nuit date de `il` ms. */
function journal(il: number, extra = ''): string {
  const t = Date.now() - il
  return (
    `${stamp(t - 24 * H)} [sauvegarde] NAS OK /mnt/nas/base/crm-db-a.sql.gz (64 copies sur le NAS)\n` +
    `${stamp(t)} [sauvegarde] OK crm-db-b.sql.gz — 4794515 octets, 220 tables, 14 sauvegardes conservées\n` +
    `${stamp(t)} [sauvegarde] NAS OK /mnt/nas/base/crm-db-b.sql.gz (65 copies sur le NAS)\n` +
    `${stamp(t + 15 * 60_000)} [fichiers] OK — copiés : 0 ; NAS : 3183 fichiers, 8.7G\n` +
    `${stamp(t + 20 * 60_000)} [git] OK main=7913aa7, 150 branches\n` +
    extra
  )
}

function fichier(contenu: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'orbite-test-sauvegardes-'))
  const p = join(dir, 'crm-backup.log')
  writeFileSync(p, contenu)
  return p
}

describe('bloc sauvegardes (serveur)', () => {
  let t: TestContext
  afterEach(() => t?.close())

  async function demarrer(blocConfig: Record<string, unknown>) {
    t = makeTestContext('sauvegardes', { blocConfig })
    await register(t.ctx)
    const c = t.client()
    c.sub('sauvegardes:etat')
    await tick(20)
    return c
  }

  it('publie la dernière réussite de chaque source et ce qui n’a aucune sauvegarde', async () => {
    const c = await demarrer({ journal: fichier(journal(3 * H)) })
    const e = c.value<Etat>('sauvegardes:etat')!
    expect(e.sources.map((s) => [s.id, s.statut, s.detail])).toEqual([
      ['crm-base', 'ok', '65 copies sur le NAS'],
      ['crm-fichiers', 'ok', '3 183 fichiers · 8,7 Go'],
      ['crm-git', 'ok', '150 branches · main 7913aa7'],
    ])
    expect(e.sans).toEqual(['Plex', 'configs Docker'])
    expect(e.planifierHref).toBe('#/s/calendrier/nouvelle')
  })

  it('met « Plex et configs Docker sans sauvegarde » dans À toi, à surveiller : « Planifier » (ouvre une nouvelle tâche) et « Plus tard » discret', async () => {
    await demarrer({ journal: fichier(journal(3 * H)) })
    const items = t.atoi()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: 'sauvegardes:sans',
      bloc: 'sauvegardes',
      severity: 'caution',
      title: 'Plex et configs Docker sans sauvegarde',
      detail: 'Si le disque brise, leurs réglages sont perdus : il n’y en a pas de copie.',
    })
    expect(items[0].href).toBeUndefined()
    expect(items[0].actions).toEqual([
      { label: 'Planifier', href: '#/s/calendrier/nouvelle' },
      { label: 'Plus tard', topic: 'sauvegardes', action: 'plusTard', data: { jours: 7 }, ghost: true },
    ])
    // À surveiller, pas une demande : aucun bouton corail.
    expect(items[0].actions?.some((a) => a.primary)).toBe(false)
    expect(t.notices).toEqual([])
  })

  it('suit la liste configurée des éléments sans sauvegarde (vide : rien dans À toi)', async () => {
    await demarrer({ journal: fichier(journal(3 * H)), sansSauvegarde: [] })
    expect(t.atoi()).toEqual([])
    await t.close()
    await demarrer({ journal: fichier(journal(3 * H)), sansSauvegarde: ['Jellyfin'] })
    expect(t.atoi()[0]).toMatchObject({ title: 'Jellyfin sans sauvegarde', detail: 'Si le disque brise, ses réglages sont perdus : il n’y en a pas de copie.' })
  })

  it('« Plus tard » cache l’alerte pour 7 jours et s’en souvient', async () => {
    const c = await demarrer({ journal: fichier(journal(3 * H)) })
    await c.act('sauvegardes', 'plusTard', { jours: 7 })
    expect(t.atoi()).toEqual([])
    const e = c.value<Etat>('sauvegardes:etat')!
    expect(e.plusTardJusqua).toBeGreaterThan(Date.now() + 6.9 * 24 * H)
    expect(JSON.parse(readFileSync(join(t.ctx.dataDir, 'etat.json'), 'utf8')).plusTardJusqua).toBe(e.plusTardJusqua)
    // Au redémarrage d'Orbite, l'alerte reste cachée.
    const dataDir = t.ctx.dataDir
    await t.close()
    t = makeTestContext('sauvegardes', { blocConfig: { journal: fichier(journal(3 * H)) } })
    Object.assign(t.ctx, { dataDir })
    await register(t.ctx)
    expect(t.atoi()).toEqual([])
    // « Rappeler maintenant » la remet.
    await t.client().act('sauvegardes', 'rappeler')
    expect(t.atoi().map((i) => i.id)).toEqual(['sauvegardes:sans'])
  })

  it('alerte (À toi, à surveiller) quand la dernière réussite a plus de 26 h, et notifie une seule fois', async () => {
    const c = await demarrer({ journal: fichier(journal(30 * H)), sansSauvegarde: [] })
    expect(t.atoi().map((i) => [i.id, i.severity])).toEqual([
      ['sauvegardes:source:crm-base', 'caution'],
      ['sauvegardes:source:crm-fichiers', 'caution'],
      ['sauvegardes:source:crm-git', 'caution'],
    ])
    expect(t.atoi()[0]).toMatchObject({ title: 'CRM · base de données : aucune sauvegarde depuis 30 h', href: '#/s/sauvegardes/nas' })
    expect(t.notices).toHaveLength(3)
    expect(t.notices[0]).toMatchObject({ title: 'Sauvegardes', href: '#/s/sauvegardes/nas', tag: 'sauvegardes:crm-base' })
    await c.act('sauvegardes', 'relire')
    expect(t.notices).toHaveLength(3)
    expect(c.value<Etat>('sauvegardes:etat')!.sources.every((s) => s.statut === 'vieille')).toBe(true)
  })

  it('une sauvegarde en ÉCHEC est « planté » (rouge), avec le message du script', async () => {
    const p = fichier(journal(3 * H, `${stamp(Date.now() - H)} [git] ÉCHEC : /mnt/nas non monté\n`))
    await demarrer({ journal: p, sansSauvegarde: [] })
    expect(t.atoi()).toMatchObject([
      { id: 'sauvegardes:source:crm-git', severity: 'fault', title: 'CRM · git : la sauvegarde a échoué', detail: expect.stringContaining('ÉCHEC : /mnt/nas non monté') },
    ])
    expect(t.notices.map((n) => n.tag)).toEqual(['sauvegardes:crm-git'])
  })

  it('revient au calme quand le journal montre une nouvelle réussite', async () => {
    const p = fichier(journal(30 * H))
    const c = await demarrer({ journal: p, sansSauvegarde: [] })
    expect(t.atoi()).toHaveLength(3)
    writeFileSync(p, journal(H))
    await c.act('sauvegardes', 'relire')
    expect(t.atoi()).toEqual([])
    expect(c.value<Etat>('sauvegardes:etat')!.sources.every((s) => s.statut === 'ok')).toBe(true)
  })

  it('un journal absent est signalé sans planter le bloc', async () => {
    const c = await demarrer({ journal: '/nulle/part/crm-backup.log', sansSauvegarde: [] })
    const e = c.value<Etat>('sauvegardes:etat')!
    expect(e.sources.every((s) => s.statut === 'illisible')).toBe(true)
    expect(e.sources[0].erreurLecture).toMatch(/introuvable/)
    expect(t.atoi()).toMatchObject([{ id: 'sauvegardes:journal', severity: 'caution', title: 'Impossible de vérifier les sauvegardes' }])
  })

  it('accepte des sources configurées (journal, étiquette, seuil)', async () => {
    const p = fichier(`${stamp(Date.now() - 40 * H)} [plex] OK copie de la config\n`)
    const c = await demarrer({
      journal: fichier(journal(3 * H)),
      sansSauvegarde: [],
      sources: [{ id: 'plex', titre: 'Plex · config', journal: p, etiquette: 'plex', seuilHeures: 48 }],
    })
    const e = c.value<Etat>('sauvegardes:etat')!
    expect(e.sources).toMatchObject([{ id: 'plex', titre: 'Plex · config', statut: 'ok', seuilHeures: 48, detail: 'copie de la config' }])
  })

  it('ignore une source mal configurée au lieu de planter', async () => {
    const c = await demarrer({ journal: fichier(journal(3 * H)), sources: [{ id: 'x' }, 'nimporte', { id: 'b', titre: 'B', etiquette: 'b' }, { id: 'c', titre: 'C', etiquette: 'c', ok: '(' }] })
    expect(c.value<Etat>('sauvegardes:etat')!.sources.map((s) => s.id)).toEqual(['b'])
  })

  it('répond en HTTP sous /api/b/sauvegardes/etat', async () => {
    await demarrer({ journal: fichier(journal(3 * H)) })
    const r = await t.app.inject({ url: '/api/b/sauvegardes/etat' })
    expect(r.statusCode).toBe(200)
    expect(r.json().sources).toHaveLength(3)
  })
})
