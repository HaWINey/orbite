import { describe, expect, it } from 'vitest'
import { ajouter, journalDe, lireCrontab, modifier, nomDe, supprimer, valideCommande, version } from '../crontab.ts'

const TEXTE = `# Crontab de l’utilisateur

# Au démarrage
@reboot /usr/bin/tmux new-session -d -s orbite-test-x -c /tmp 'echo'

# CRM
*/2 * * * * /docker/crm/scripts/appel-worker.sh jobs >> /home/alex/crm-worker.log 2>&1
# @nom Synchro pubs
15 */3 * * * /docker/crm/scripts/appel-worker.sh ads-sync >> /home/alex/crm-ads-sync.log 2>&1
30 7 * * * /docker/crm/scripts/sauvegarde-db.sh >> /home/alex/crm-backup.log 2>&1
MAILTO=""
30 3 2-9 * *  cd /docker/crm && scripts/crm-script.sh app/scripts/import.ts --cache=/cache >> /home/alex/crm-import.log 2>&1
23 5 * * * find /home/alex/mon-site/data/tmp-chunks -name '*.part' -mtime +2 -delete 2>/dev/null
*/2 * * * * bash /docker/robot-musique/watchdog.sh
7,22 * * * * /docker/robot-musique/rebuild_playlists.py > ~/rebuild.log 2>&1
`

describe('lecture de la crontab', () => {
  const c = lireCrontab(TEXTE)

  it('trouve les tâches, leur groupe et les variables', () => {
    expect(c.taches.map((t) => t.horaire)).toEqual(['@reboot', '*/2 * * * *', '15 */3 * * *', '30 7 * * *', '30 3 2-9 * *', '23 5 * * *', '*/2 * * * *', '7,22 * * * *'])
    expect(c.taches[1]).toMatchObject({ groupe: 'CRM', commande: '/docker/crm/scripts/appel-worker.sh jobs >> /home/alex/crm-worker.log 2>&1', ligne: 6 })
    expect(c.taches[0].groupe).toBe('Au démarrage')
    expect(c.env).toEqual({ MAILTO: '' })
  })

  it('garde la commande telle quelle (espaces compris)', () => {
    expect(c.taches[4].commande).toBe('cd /docker/crm && scripts/crm-script.sh app/scripts/import.ts --cache=/cache >> /home/alex/crm-import.log 2>&1')
  })

  it('nomme les tâches : le commentaire « @nom », sinon le script', () => {
    expect(c.taches.map((t) => t.nom)).toEqual([
      'tmux orbite-test-x',
      'appel-worker jobs',
      'Synchro pubs',
      'sauvegarde-db',
      'import',
      'find tmp-chunks',
      'watchdog',
      'rebuild_playlists',
    ])
  })

  it('des identifiants stables et uniques, même pour deux lignes identiques', () => {
    const ids = c.taches.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(lireCrontab(TEXTE + '\n').taches.map((t) => t.id)).toEqual(ids)
    const deux = lireCrontab('* * * * * a\n* * * * * a\n').taches
    expect(deux[0].id).not.toBe(deux[1].id)
  })

  it('une crontab vide', () => {
    expect(lireCrontab('').taches).toEqual([])
  })
})

describe('journal redirigé', () => {
  it.each([
    ['x.sh >> /home/alex/crm-worker.log 2>&1', '/home/alex/crm-worker.log'],
    ['x.sh > ~/rebuild.log 2>&1', '/home/alex/rebuild.log'],
    ['x.sh >>$HOME/a.log', '/home/alex/a.log'],
    ['x.sh 1>> "/var/log/b c.log"', '/var/log/b c.log'],
    ['x.sh &>> /tmp/t.log', '/tmp/t.log'],
    ['x.sh 2>/dev/null', null],
    ['x.sh > /dev/null 2>&1', null],
    ['x.sh 2>> /tmp/err.log', null],
    ['x.sh', null],
  ])('%s → %s', (cmd, chemin) => {
    expect(journalDe(cmd, '/home/alex')).toBe(chemin)
  })
})

describe('écriture', () => {
  it('version change avec le texte', () => {
    expect(version('a')).not.toBe(version('b'))
    expect(version('a')).toBe(version('a'))
  })

  it('ajoute une tâche nommée à la fin, avec un saut de ligne final', () => {
    const t = ajouter('# rien\n', { horaire: '0 3 * * *', commande: '/home/alex/x.sh', nom: 'Ma tâche' })
    expect(t).toBe('# rien\n\n# @nom Ma tâche\n0 3 * * * /home/alex/x.sh\n')
    expect(ajouter('', { horaire: '@daily', commande: 'y' })).toBe('@daily y\n')
  })

  it('modifie la ligne, son nom, et ne touche à rien d’autre', () => {
    const c = lireCrontab(TEXTE)
    const sauvegarde = c.taches[3]
    const t = modifier(TEXTE, sauvegarde.id, { horaire: '45 7 * * *', commande: '/docker/crm/scripts/sauvegarde-db.sh', nom: 'Sauvegarde CRM' })
    const avant = TEXTE.split('\n')
    const apres = t.split('\n')
    expect(apres.length).toBe(avant.length + 1)
    expect(apres[9]).toBe("# @nom Sauvegarde CRM")
    expect(apres[10]).toBe('45 7 * * * /docker/crm/scripts/sauvegarde-db.sh')
    expect([...apres.slice(0, 9), ...apres.slice(11)]).toEqual([...avant.slice(0, 9), ...avant.slice(10)])
  })

  it('modifier change ou retire le « @nom » existant', () => {
    const c = lireCrontab(TEXTE)
    const pubs = c.taches[2]
    expect(modifier(TEXTE, pubs.id, { horaire: '15 */3 * * *', commande: 'z', nom: 'Pubs' })).toContain('# @nom Pubs\n15 */3 * * * z\n')
    const sans = modifier(TEXTE, pubs.id, { horaire: '15 */3 * * *', commande: 'z', nom: '' })
    expect(sans).not.toContain('@nom')
    expect(sans).toContain('*/2 * * * * /docker/crm/scripts/appel-worker.sh jobs >> /home/alex/crm-worker.log 2>&1\n15 */3 * * * z\n')
  })

  it('supprime la ligne et son « @nom »', () => {
    const c = lireCrontab(TEXTE)
    const t = supprimer(TEXTE, c.taches[2].id)
    expect(t).not.toContain('ads-sync')
    expect(t).not.toContain('@nom Synchro pubs')
    expect(t.split('\n').length).toBe(TEXTE.split('\n').length - 2)
  })

  it('refuse une tâche inconnue', () => {
    expect(() => supprimer(TEXTE, 'nope')).toThrow('Cette tâche n’existe plus dans la crontab.')
  })

  it('valide la commande', () => {
    expect(valideCommande('')).toBe('Écris une commande.')
    expect(valideCommande('a\nb')).toBe('Une commande tient sur une seule ligne.')
    expect(valideCommande('date +%Y')).toBe('Dans cron, « % » veut dire « nouvelle ligne » : écris \\% pour un vrai %.')
    expect(valideCommande('date +\\%Y')).toBeNull()
    expect(valideCommande('/home/alex/x.sh >> /home/alex/x.log 2>&1')).toBeNull()
  })
})
