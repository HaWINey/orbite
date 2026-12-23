import { describe, expect, it } from 'vitest'
import { detailDe, jourQuebec, parseJournal, resumer, SOURCES_DEFAUT } from '../journal.ts'

const H = 3_600_000
const JOURNAL = `2026-12-19 07:30:09 UTC [sauvegarde] rétention : supprimé crm-db-20261205-073001.sql.gz
2026-12-19 07:30:09 UTC [sauvegarde] OK crm-db-20261219-073001.sql.gz — 4788954 octets, 216 tables, 14 sauvegardes conservées
2026-12-19 07:30:09 UTC [sauvegarde] NAS OK /mnt/nas/sauvegardes/base/crm-db-20261219-073001.sql.gz (64 copies sur le NAS)
2026-12-19 07:45:03 UTC [fichiers] OK — copiés : 2 ; mis de côté (supprimés/modifiés) : 0 ; purgés (>90 j) : 0 ; NAS : 3183 fichiers, 8.7G
2026-12-19 07:50:05 UTC [git] OK main=29b117d, 150 branches
ligne parasite sans date
2026-12-20 07:30:03 UTC [sauvegarde] OK crm-db-20261220-073001.sql.gz — 4794515 octets, 220 tables, 14 sauvegardes conservées
2026-12-20 07:30:03 UTC [sauvegarde] NAS OK /mnt/nas/sauvegardes/base/crm-db-20261220-073001.sql.gz (65 copies sur le NAS)
2026-12-20 07:45:03 UTC [fichiers] OK — copiés : 0 ; mis de côté (supprimés/modifiés) : 0 ; purgés (>90 j) : 0 ; NAS : 3183 fichiers, 8.7G
2026-12-20 07:50:04 UTC [git] OK main=7913aa7, 150 branches
`
const [BASE, FICHIERS, GIT] = SOURCES_DEFAUT
const NOW = Date.parse('2026-12-20T15:00:00Z') // 10 h, heure du Québec

describe('parseJournal', () => {
  it('lit les lignes datées en UTC et ignore les autres', () => {
    const l = parseJournal(JOURNAL)
    expect(l).toHaveLength(9)
    expect(l[0]).toEqual({ at: Date.parse('2026-12-19T07:30:09Z'), tag: 'sauvegarde', msg: 'rétention : supprimé crm-db-20261205-073001.sql.gz', kind: 'info' })
    expect(l.at(-1)).toMatchObject({ tag: 'git', msg: 'OK main=7913aa7, 150 branches' })
  })

  it('reconnaît les échecs écrits par les scripts', () => {
    const l = parseJournal(
      '2026-12-21 07:30:03 UTC [sauvegarde] ÉCHEC copie NAS : /mnt/nas non monté ou /x absent — la sauvegarde locale est intacte\n' +
        '2026-12-21 07:45:03 UTC [fichiers] ÉCHEC garde-fou : 3 fichiers dans le volume contre 3000 sur le NAS — rien fait\n' +
        '2026-12-21 07:50:03 UTC [git] OK main=1, 2 branches\n',
    )
    expect(l.map((x) => x.kind)).toEqual(['echec', 'echec', 'info'])
  })

  it('accepte les fins de ligne Windows', () => {
    expect(parseJournal('2026-12-20 07:50:04 UTC [git] OK main=7913aa7, 150 branches\r\n')[0].msg).toBe('OK main=7913aa7, 150 branches')
  })
})

describe('detailDe', () => {
  it('résume chaque genre de réussite en clair', () => {
    expect(detailDe('NAS OK /mnt/nas/x.sql.gz (65 copies sur le NAS)')).toBe('65 copies sur le NAS')
    expect(detailDe('OK — copiés : 0 ; NAS : 3183 fichiers, 8.7G')).toBe('3\u00a0183 fichiers · 8,7 Go')
    expect(detailDe('OK main=7913aa7, 150 branches')).toBe('150 branches · main 7913aa7')
    expect(detailDe('OK tout est beau')).toBe('tout est beau')
  })
})

describe('resumer', () => {
  const lignes = parseJournal(JOURNAL)

  it('donne la dernière réussite de chaque source et son détail', () => {
    const b = resumer(BASE, '~/crm-backup.log', lignes, NOW, 26)
    expect(b).toMatchObject({ id: 'crm-base', statut: 'ok', derniereReussite: Date.parse('2026-12-20T07:30:03Z'), detail: '65 copies sur le NAS' })
    expect(b.derniereErreur).toBeUndefined()
    expect(b.lignes.every((x) => x.tag === 'sauvegarde')).toBe(true)
    expect(resumer(FICHIERS, 'j', lignes, NOW, 26).detail).toBe('3\u00a0183 fichiers · 8,7 Go')
    expect(resumer(GIT, 'j', lignes, NOW, 26).detail).toBe('150 branches · main 7913aa7')
  })

  it('la copie locale seule ne compte pas comme une sauvegarde de la base sur le NAS', () => {
    const l = parseJournal('2026-12-20 07:30:03 UTC [sauvegarde] OK crm-db-20261220-073001.sql.gz — 4794515 octets, 220 tables, 14 sauvegardes conservées\n')
    expect(resumer(BASE, 'j', l, NOW, 26).statut).toBe('inconnue')
  })

  it('passe en « vieille » après le seuil', () => {
    expect(resumer(GIT, 'j', lignes, Date.parse('2026-12-21T09:49:00Z'), 26).statut).toBe('ok')
    expect(resumer(GIT, 'j', lignes, Date.parse('2026-12-21T09:51:00Z'), 26).statut).toBe('vieille')
    expect(resumer({ ...GIT, seuilHeures: 48 }, 'j', lignes, Date.parse('2026-12-21T09:51:00Z'), 26).statut).toBe('ok')
  })

  it('passe en « echec » quand un ÉCHEC suit la dernière réussite', () => {
    const l = parseJournal(JOURNAL + '2026-12-21 07:30:03 UTC [sauvegarde] ÉCHEC copie NAS de crm-db-x.sql.gz — la sauvegarde locale est intacte\n')
    const b = resumer(BASE, 'j', l, NOW + 20 * H, 26)
    expect(b.statut).toBe('echec')
    expect(b.derniereErreur).toEqual({ at: Date.parse('2026-12-21T07:30:03Z'), msg: 'ÉCHEC copie NAS de crm-db-x.sql.gz — la sauvegarde locale est intacte' })
    // Une réussite après l'échec remet tout au calme, mais on garde la trace de l'erreur.
    const l2 = parseJournal(JOURNAL + '2026-12-21 07:30:03 UTC [sauvegarde] ÉCHEC copie NAS\n2026-12-21 09:00:00 UTC [sauvegarde] NAS OK /x (66 copies sur le NAS)\n')
    const b2 = resumer(BASE, 'j', l2, NOW + 20 * H, 26)
    expect(b2.statut).toBe('ok')
    expect(b2.derniereErreur?.msg).toBe('ÉCHEC copie NAS')
  })

  it('dit « inconnue » sans aucune ligne de la source', () => {
    expect(resumer({ id: 'x', titre: 'X', etiquette: 'plex' }, 'j', lignes, NOW, 26)).toMatchObject({ statut: 'inconnue', lignes: [] })
  })

  it('dessine les 14 derniers jours à l’heure du Québec', () => {
    const l = parseJournal(JOURNAL + '2026-12-21 07:30:03 UTC [sauvegarde] ÉCHEC copie NAS\n')
    const b = resumer(BASE, 'j', l, Date.parse('2026-12-21T15:00:00Z'), 26)
    expect(b.jours).toHaveLength(14)
    expect(b.jours.slice(-3)).toEqual([
      { jour: '2026-12-19', etat: 'ok' },
      { jour: '2026-12-20', etat: 'ok' },
      { jour: '2026-12-21', etat: 'echec' },
    ])
    expect(b.jours[0]).toEqual({ jour: '2026-12-08', etat: 'rien' })
  })

  it('jourQuebec suit America/Toronto', () => {
    expect(jourQuebec(Date.parse('2026-12-20T03:00:00Z'))).toBe('2026-12-19')
    expect(jourQuebec(Date.parse('2026-12-20T07:30:00Z'))).toBe('2026-12-20')
  })
})
