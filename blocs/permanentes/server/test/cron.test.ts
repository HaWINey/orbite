import { describe, expect, it } from 'vitest'
import { parseCrontab, periodMinutes, shellWords } from '../cron.ts'

// Une crontab comme celle du serveur (chemins fictifs, aucun secret).
const CRONTAB = `# Crontab de test
SHELL=/bin/bash

# Au démarrage
@reboot /usr/bin/tmux new-session -d -s claude -c /docker/crm '/home/alex/.local/bin/claude'
@reboot bash /docker/robot-musique/watchdog.sh

*/2 * * * * /docker/crm/scripts/appel-worker.sh jobs >> /home/alex/crm-worker.log 2>&1
15 */3 * * * /docker/crm/scripts/appel-worker.sh ads-sync >> /home/alex/crm-ads-sync.log 2>&1
30 7 * * * /docker/crm/scripts/sauvegarde-db.sh >> /home/alex/crm-backup.log 2>&1
*/2 * * * * bash /docker/robot-musique/watchdog.sh
*/15 * * * * bash /docker/robot-musique/watch_downloads.sh
*/5 * * * * /home/alex/scripts/courriels.sh >> /home/alex/courriels.log 2>&1
0 6 * * * /docker/robot-musique/slskd_watchdog.sh
`

describe('shellWords', () => {
  it('découpe comme un shell : guillemets simples, doubles et échappements', () => {
    expect(shellWords(`tmux new -s "a b" -c '/x y' cmd\\ arg`)).toEqual(['tmux', 'new', '-s', 'a b', '-c', '/x y', 'cmd arg'])
    expect(shellWords(`echo "dit \\"oui\\"" >>/tmp/log 2>&1`)).toEqual(['echo', 'dit "oui"', '>>/tmp/log', '2>&1'])
  })
})

describe('periodMinutes', () => {
  it('estime la période des lignes fréquentes', () => {
    expect(periodMinutes(['*', '*', '*', '*', '*'])).toBe(1)
    expect(periodMinutes(['*/2', '*', '*', '*', '*'])).toBe(2)
    expect(periodMinutes(['7,22,37,52', '*', '*', '*', '*'])).toBe(15)
    expect(periodMinutes(['45', '*', '*', '*', '*'])).toBe(60)
    expect(periodMinutes(['15', '*/3', '*', '*', '*'])).toBe(180)
    expect(periodMinutes(['30', '7', '*', '*', '*'])).toBe(1440)
  })
})

describe('parseCrontab', () => {
  const c = parseCrontab(CRONTAB)

  it('trouve les sessions tmux lancées au démarrage, avec de quoi les recréer', () => {
    expect(c.tmux).toEqual([
      {
        name: 'claude',
        args: ['new-session', '-d', '-s', 'claude', '-c', '/docker/crm', '/home/alex/.local/bin/claude'],
        cwd: '/docker/crm',
        command: '/home/alex/.local/bin/claude',
        line: `@reboot /usr/bin/tmux new-session -d -s claude -c /docker/crm '/home/alex/.local/bin/claude'`,
      },
    ])
  })

  it('garde les watchdogs et workers fréquents, nommés d’après leur journal ou leur dossier', () => {
    expect(c.workers.map((w) => [w.name, w.period, w.log])).toEqual([
      ['crm-worker', 2, '/home/alex/crm-worker.log'],
      ['robot-musique', 2, undefined],
    ])
    expect(c.workers[1].command).toBe('bash /docker/robot-musique/watchdog.sh')
  })

  it('un motif de la config ajoute une ligne qui ne ressemble pas à un worker', () => {
    const d = parseCrontab(CRONTAB, { extra: ['courriels'] })
    expect(d.workers.map((w) => w.name)).toEqual(['crm-worker', 'robot-musique', 'courriels'])
  })

  it('ignore les commentaires, les variables et les lignes illisibles', () => {
    const d = parseCrontab('# rien\nFOO=bar\n  \nn importe quoi\n@reboot\n')
    expect(d).toEqual({ tmux: [], workers: [] })
  })

  it('reconnaît « tmux new » et une session sans commande', () => {
    const d = parseCrontab('@reboot tmux new -d -s veille\n')
    expect(d.tmux[0]).toMatchObject({ name: 'veille', args: ['new-session', '-d', '-s', 'veille'], cwd: undefined, command: undefined })
  })

  it('refuse un nom de session douteux', () => {
    expect(parseCrontab('@reboot tmux new -d -s "a;b" x\n').tmux).toEqual([])
  })
})
