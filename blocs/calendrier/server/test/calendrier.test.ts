import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { makeRun } from '../../../../server/src/run.ts'
import type { Run, RunOptions } from '../../../../server/src/types.ts'
import { commandeCron, register, type Etat, type Lancement } from '../index.ts'
import { lireShow, frequenceTimer, lireListe } from '../timers.ts'

/**
 * Un faux système : une crontab en mémoire (jamais la vraie), des timers inventés, un faux /bin/sh.
 * Toute autre commande est refusée.
 */
class FauxSysteme {
  crontab: string | null
  appels: Array<{ cmd: string; args: string[]; opts?: RunOptions }> = []
  refuserEcriture = false
  sh: (args: string[], opts?: RunOptions) => Promise<{ stdout: string; stderr: string; code: number }> = async () => ({ stdout: 'fait\n', stderr: '', code: 0 })
  constructor(crontab: string | null) {
    this.crontab = crontab
  }
  run: Run = async (cmd, args, opts) => {
    this.appels.push({ cmd, args, opts })
    if (cmd === 'crontab' && args.length === 1 && args[0] === '-l') {
      return this.crontab === null ? { stdout: '', stderr: 'no crontab for alex\n', code: 1 } : { stdout: this.crontab, stderr: '', code: 0 }
    }
    if (cmd === 'crontab' && args.length === 1 && args[0] === '-') {
      if (this.refuserEcriture) return { stdout: '', stderr: '"-":3: bad minute\nerrors in crontab file, can\'t install.\n', code: 1 }
      this.crontab = opts?.input ?? ''
      return { stdout: '', stderr: '', code: 0 }
    }
    if (cmd === 'systemctl') {
      const user = args[0] === '--user'
      const a = user ? args.slice(1) : args
      if (a[0] === 'list-timers') {
        return {
          stdout: JSON.stringify(
            user
              ? [{ next: (Date.now() + 3_600_000) * 1000, left: 0, last: null, passed: 0, unit: 'menage-photos.timer', activates: 'menage-photos.service' }]
              : [{ next: (Date.now() + 600_000) * 1000, last: (Date.now() - 60_000) * 1000, unit: 'sysstat-collect.timer', activates: 'sysstat-collect.service' }],
          ),
          stderr: '',
          code: 0,
        }
      }
      if (a[0] === 'show') {
        return {
          stdout: user
            ? 'TimersMonotonic={ OnUnitActiveUSec=1d ; next_elapse=1d }\nId=menage-photos.timer\n\nResult=success\nId=menage-photos.service\n'
            : 'TimersCalendar={ OnCalendar=*-*-* *:00/10:00 ; next_elapse=… }\nResult=success\nId=sysstat-collect.timer\n\nResult=exit-code\nExecMainStatus=2\nId=sysstat-collect.service\n',
          stderr: '',
          code: 0,
        }
      }
      if (user && a[0] === 'start') return { stdout: '', stderr: '', code: 0 }
    }
    if (cmd === '/usr/bin/timeout') {
      // timeout --kill-after=… <durée>s /bin/sh -c <enveloppe> orbite-lancer <fichier> <commande>
      const i = args.indexOf('/bin/sh')
      const [, , , , fichier, commande] = args.slice(i)
      const r = await this.sh(['-c', commande], opts)
      writeFileSync(fichier, r.stdout + r.stderr)
      return { stdout: '', stderr: '', code: r.code }
    }
    throw new Error(`commande non simulée : ${cmd} ${args.join(' ')}`)
  }
  ecritures() {
    return this.appels.filter((a) => a.cmd === 'crontab' && a.args[0] === '-')
  }
}

const dossier = () => mkdtempSync(join(tmpdir(), 'orbite-test-calendrier-'))

function crontabDe(logs: string) {
  return `# Crontab de test

# CRM
*/2 * * * * /docker/crm/scripts/appel-worker.sh jobs >> ${logs}/crm-worker.log 2>&1
# @nom Sauvegarde CRM
30 7 * * * /docker/crm/scripts/sauvegarde-db.sh >> ${logs}/crm-backup.log 2>&1
0 3 * * * /home/alex/scripts/db-backup.sh >> ${logs}/absent.log 2>&1
@reboot bash /docker/robot-musique/watchdog.sh
`
}

describe('bloc calendrier (serveur)', () => {
  let t: TestContext
  afterEach(() => t?.close())

  async function demarrer(sys: FauxSysteme, blocConfig: Record<string, unknown> = {}) {
    t = makeTestContext('calendrier', { run: sys.run, blocConfig: { home: '/home/alex', ...blocConfig } })
    await register(t.ctx)
    const c = t.client()
    c.sub('calendrier:etat')
    c.sub('calendrier:lancements')
    for (let i = 0; i < 100 && !c.value('calendrier:etat'); i++) await tick(5)
    return c
  }

  it('lit la crontab et les timers : fréquence en clair, prochaines, tâches fréquentes', async () => {
    const logs = dossier()
    writeFileSync(join(logs, 'crm-worker.log'), 'ok 1\nok 2\n')
    const sys = new FauxSysteme(crontabDe(logs))
    const c = await demarrer(sys)
    const e = c.value<Etat>('calendrier:etat')!
    expect(e.erreurs).toEqual([])
    expect(e.tz).toBe('UTC')
    const parNom = Object.fromEntries(e.taches.map((x) => [x.nom, x]))
    expect(Object.keys(parNom)).toEqual(['Moteur de Battlefield', 'Sauvegarde CRM', 'db-backup', 'watchdog', 'Mesures du serveur', 'menage-photos'])

    expect(parNom['Moteur de Battlefield']).toMatchObject({ frequence: 'aux 2 min', frequente: true, intervalleMin: 2, groupe: 'CRM', lancable: true })
    expect(parNom['Moteur de Battlefield'].prochaines).toHaveLength(1)

    const s = parNom['Sauvegarde CRM']
    expect(s).toMatchObject({ frequente: false, importante: true, nomDonne: 'Sauvegarde CRM', modifiable: true })
    expect(s.frequence).toMatch(/^chaque jour à 0[23]:30$/)
    expect(s.prochaines.length).toBe(7)
    expect(s.prochaines.every((x) => new Date(x).getUTCHours() === 7 && new Date(x).getUTCMinutes() === 30)).toBe(true)

    expect(parNom['watchdog']).toMatchObject({ frequence: 'au démarrage', prochaine: null, lancable: false })

    expect(parNom['Mesures du serveur']).toMatchObject({ source: 'systeme', frequence: 'aux 10 min', frequente: true, lancable: false, modifiable: false })
    expect(parNom['Mesures du serveur'].derniere).toMatchObject({ etat: 'erreur', extrait: ['code 2'] })
    expect(parNom['menage-photos']).toMatchObject({ source: 'utilisateur', frequence: 'aux 1 j', lancable: true })
    expect(parNom['menage-photos'].derniere.etat).toBe('inconnu')
    // lecture seulement : jamais d'écriture de la crontab
    expect(sys.ecritures()).toEqual([])
  })

  it('dernière exécution et résultat lus dans le journal redirigé', async () => {
    const logs = dossier()
    writeFileSync(join(logs, 'crm-worker.log'), 'début\nok\n')
    writeFileSync(join(logs, 'crm-backup.log'), 'sauvegarde lancée\nERREUR : NAS injoignable\n')
    const sys = new FauxSysteme(crontabDe(logs))
    const c = await demarrer(sys)
    const e = c.value<Etat>('calendrier:etat')!
    const par = Object.fromEntries(e.taches.map((x) => [x.nom, x]))
    expect(par['Moteur de Battlefield'].derniere).toMatchObject({ etat: 'ok', journal: join(logs, 'crm-worker.log'), extrait: ['début', 'ok'] })
    expect(par['Moteur de Battlefield'].derniere.at).toBeGreaterThan(Date.now() - 60_000)
    expect(par['Sauvegarde CRM'].derniere).toMatchObject({ etat: 'erreur' })
    expect(par['db-backup'].derniere).toEqual({ at: null, etat: 'inconnu', journal: join(logs, 'absent.log') })
  })

  it('un journal qui n’a rien reçu depuis le dernier passage prévu : « silence »', async () => {
    const logs = dossier()
    const f = join(logs, 'crm-worker.log')
    writeFileSync(f, 'vieux\n')
    const vieux = (Date.now() - 3 * 3_600_000) / 1000
    utimesSync(f, vieux, vieux)
    const sys = new FauxSysteme(`0 * * * * x.sh >> ${f}\n`)
    const c = await demarrer(sys)
    const tache = c.value<Etat>('calendrier:etat')!.taches[0]
    expect(Date.now() - tache.derniere.at! > 2 * 3_600_000).toBe(true)
    // le passage de l'heure pile a eu lieu il y a plus de 10 min seulement après hh:10
    if (new Date().getUTCMinutes() > 10) expect(tache.derniere.etat).toBe('silence')
  })

  it('sans crontab : aucune tâche cron, pas d’erreur', async () => {
    const sys = new FauxSysteme(null)
    const c = await demarrer(sys)
    const e = c.value<Etat>('calendrier:etat')!
    expect(e.erreurs).toEqual([])
    expect(e.taches.filter((x) => x.source === 'cron')).toEqual([])
  })

  it('aperçu d’un horaire pour le formulaire', async () => {
    const c = await demarrer(new FauxSysteme(''))
    const ok = await c.act('calendrier', 'apercu', { horaire: '*/5 * * * *' })
    expect(ok.frequence).toBe('aux 5 min')
    expect(ok.prochaines).toHaveLength(5)
    expect(await c.act('calendrier', 'apercu', { horaire: '61 * * * *' })).toEqual({ erreur: 'Horaire invalide : minute hors limites (0 à 59).' })
  })

  describe('Lancer maintenant', () => {
    it('exécute la commande de la ligne dans un shell de l’utilisateur, comme cron, et montre la sortie', async () => {
      const logs = dossier()
      const journal = join(logs, 'crm-backup.log')
      writeFileSync(journal, 'avant\n')
      const sys = new FauxSysteme(crontabDe(logs))
      sys.sh = async (args) => {
        appendFileSync(journal, 'sauvegarde terminée\n')
        return { stdout: '', stderr: 'attention : lent\n', code: 0 }
      }
      const c = await demarrer(sys, { delaiLancementMin: 5 })
      const e = c.value<Etat>('calendrier:etat')!
      const s = e.taches.find((x) => x.nom === 'Sauvegarde CRM')!
      const r = await c.act('calendrier', 'lancer', { id: s.id })
      expect(r.lancement).toMatch(/^l1-/)
      for (let i = 0; i < 100 && c.value<Lancement[]>('calendrier:lancements')?.[0]?.enCours !== false; i++) await tick(5)
      const l = c.value<Lancement[]>('calendrier:lancements')![0]
      expect(l).toMatchObject({ tache: s.id, nom: 'Sauvegarde CRM', enCours: false, code: 0 })
      expect(l.sortie).toBe(`attention : lent\n── ajouté à ${journal} ──\nsauvegarde terminée\n`)

      const appel = sys.appels.find((a) => a.cmd === '/usr/bin/timeout')!
      // timeout tue tout le groupe de processus du job (pas seulement sh), et la sortie va dans un fichier, pas dans un tampon
      expect(appel.args.slice(0, 5)).toEqual(['--kill-after=30s', '300s', '/bin/sh', '-c', 'exec >"$1" 2>&1; exec /bin/sh -c "$2"'])
      expect(appel.args[5]).toBe('orbite-lancer')
      expect(appel.args[6]).toMatch(/lancements\/l1-[^/]+\.log$/)
      expect(appel.args[7]).toBe(s.commande)
      expect(appel.opts).toMatchObject({ cwd: '/home/alex' })
      expect(appel.opts!.timeout).toBeGreaterThan(5 * 60_000)
      expect(appel.opts!.maxBuffer).toBeUndefined()
      expect(readdirSync(join(t.ctx.dataDir, 'lancements'))).toEqual([])
      expect(appel.opts!.env).toMatchObject({ HOME: '/home/alex', SHELL: '/bin/sh', PATH: '/usr/bin:/bin' })
      expect(sys.ecritures()).toEqual([])
    })

    it('donne les variables de la crontab et l’entrée « % » comme cron', async () => {
      const sys = new FauxSysteme('MAILTO=""\nPATH=/usr/local/bin:/usr/bin:/bin\n0 1 * * * mail -s test\\%1 alex%Bonjour%à demain\n')
      const c = await demarrer(sys)
      const tache = c.value<Etat>('calendrier:etat')!.taches[0]
      await c.act('calendrier', 'lancer', { id: tache.id })
      for (let i = 0; i < 100 && !sys.appels.some((a) => a.cmd === '/usr/bin/timeout'); i++) await tick(5)
      const appel = sys.appels.find((a) => a.cmd === '/usr/bin/timeout')!
      expect(appel.args.at(-1)).toBe('mail -s test%1 alex')
      expect(appel.opts!.input).toBe('Bonjour\nà demain\n')
      expect(appel.opts!.env).toMatchObject({ PATH: '/usr/local/bin:/usr/bin:/bin', MAILTO: '' })
    })

    it('une commande qui échoue : code et sortie', async () => {
      const sys = new FauxSysteme('0 1 * * * /home/alex/x.sh\n')
      sys.sh = async () => ({ stdout: 'oups\n', stderr: '', code: 3 })
      const c = await demarrer(sys)
      await c.act('calendrier', 'lancer', { id: c.value<Etat>('calendrier:etat')!.taches[0].id })
      for (let i = 0; i < 100 && c.value<Lancement[]>('calendrier:lancements')?.[0]?.enCours !== false; i++) await tick(5)
      expect(c.value<Lancement[]>('calendrier:lancements')![0]).toMatchObject({ code: 3, sortie: 'oups\n' })
    })

    const lancerSeul = async (sys: FauxSysteme, cfg: Record<string, unknown> = {}) => {
      const c = await demarrer(sys, cfg)
      await c.act('calendrier', 'lancer', { id: c.value<Etat>('calendrier:etat')!.taches[0].id })
      for (let i = 0; i < 100 && c.value<Lancement[]>('calendrier:lancements')?.[0]?.enCours !== false; i++) await tick(5)
      return c.value<Lancement[]>('calendrier:lancements')![0]
    }

    it('un délai dépassé (timeout a tué tout le job, code 124) est dit clairement', async () => {
      const sys = new FauxSysteme('0 1 * * * /home/alex/x.sh\n')
      sys.sh = async () => ({ stdout: 'début\n', stderr: '', code: 124 })
      expect(await lancerSeul(sys, { delaiLancementMin: 1 })).toMatchObject({ code: 124, sortie: 'début\nDélai dépassé (1 min) : la commande et ses sous-processus ont été arrêtés.' })
    })

    it('une très grosse sortie ne coupe pas le job : on n’en garde que la fin', async () => {
      const sys = new FauxSysteme('0 1 * * * /home/alex/ssd-backup.sh\n')
      const ligne = 'rsync: fichier copié\n'
      sys.sh = async () => ({ stdout: ligne.repeat(500_000) + 'fin de la sauvegarde\n', stderr: '', code: 0 })
      const l = await lancerSeul(sys)
      expect(l.code).toBe(0)
      expect(l.sortie.startsWith('…\n')).toBe(true)
      expect(l.sortie.endsWith('fin de la sauvegarde\n')).toBe(true)
      expect(l.sortie.length).toBeLessThanOrEqual(16_002)
    })

    it('si run rejette pour maxBuffer, on ne parle pas de délai', async () => {
      const sys = new FauxSysteme('0 1 * * * /home/alex/x.sh\n')
      sys.sh = async () => {
        throw Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' })
      }
      const l = await lancerSeul(sys)
      expect(l.code).toBe(-1)
      expect(l.sortie).not.toMatch(/délai/i)
      expect(l.sortie).toMatch(/sortie trop grosse/i)
      expect(l.sortie).toMatch(/peut encore rouler/)
    })

    it('si Orbite cesse d’attendre (filet de sécurité), il ne prétend pas avoir arrêté la commande', async () => {
      const sys = new FauxSysteme('0 1 * * * /home/alex/x.sh\n')
      sys.sh = async () => {
        throw new Error('/usr/bin/timeout : délai dépassé')
      }
      const l = await lancerSeul(sys, { delaiLancementMin: 1 })
      expect(l.code).toBe(-1)
      expect(l.sortie).not.toMatch(/a été arrêtée/)
      expect(l.sortie).toMatch(/Orbite a cessé d’attendre/)
      expect(l.sortie).toMatch(/peut encore rouler/)
    })

    describe.skipIf(process.platform !== 'linux' || !existsSync('/usr/bin/timeout'))('avec le vrai timeout(1) (Linux)', () => {
      /** Seul timeout(1) passe au vrai exécuteur ; crontab et systemctl restent simulés. */
      const avecVraiTimeout = (sys: FauxSysteme) => {
        const vrai = makeRun()
        const faux = sys.run
        sys.run = (cmd, args, opts) => (cmd === '/usr/bin/timeout' ? vrai(cmd, args, opts) : faux(cmd, args, opts))
        return sys
      }
      const attendreFin = async (c: Awaited<ReturnType<typeof demarrer>>) => {
        for (let i = 0; i < 300 && c.value<Lancement[]>('calendrier:lancements')?.[0]?.enCours !== false; i++) await tick(25)
        return c.value<Lancement[]>('calendrier:lancements')![0]
      }

      it('au délai, tout le job est tué, y compris ses sous-processus', async () => {
        const sys = avecVraiTimeout(new FauxSysteme('0 1 * * * sleep 300 & echo "pid=$!"; wait\n'))
        const c = await demarrer(sys, { home: dossier(), delaiLancementMin: 1 / 60 })
        await c.act('calendrier', 'lancer', { id: c.value<Etat>('calendrier:etat')!.taches[0].id })
        const l = await attendreFin(c)
        expect(l.code).toBe(124)
        expect(l.sortie).toMatch(/Délai dépassé .* ont été arrêtés\.$/)
        const pid = Number(l.sortie.match(/pid=(\d+)/)![1])
        await tick(100)
        expect(() => process.kill(pid, 0)).toThrow()
      }, 10_000)

      it('20 Mo de sortie : le job va au bout, on garde la fin', async () => {
        const sys = avecVraiTimeout(new FauxSysteme('0 1 * * * yes "rsync: fichier copié" | head -c 20000000; echo fin\n'))
        const c = await demarrer(sys, { home: dossier() })
        await c.act('calendrier', 'lancer', { id: c.value<Etat>('calendrier:etat')!.taches[0].id })
        const l = await attendreFin(c)
        expect(l.code).toBe(0)
        expect(l.sortie.startsWith('…\n')).toBe(true)
        expect(l.sortie.endsWith('fin\n')).toBe(true) // head -c coupe en pleine ligne
        expect(l.sortie).toMatch(/rsync: fichier copié\n/)
        expect(readdirSync(join(t.ctx.dataDir, 'lancements'))).toEqual([])
      }, 10_000)
    })

    it('refuse @reboot, les timers du système, une tâche inconnue et un double lancement', async () => {
      const sys = new FauxSysteme(crontabDe(dossier()))
      let fini: () => void = () => {}
      sys.sh = () => new Promise((r) => (fini = () => r({ stdout: '', stderr: '', code: 0 })))
      const c = await demarrer(sys)
      const e = c.value<Etat>('calendrier:etat')!
      const id = (n: string) => e.taches.find((x) => x.nom === n)!.id
      await expect(c.act('calendrier', 'lancer', { id: id('watchdog') })).rejects.toThrow('Une tâche « au démarrage » ne se lance pas d’ici.')
      await expect(c.act('calendrier', 'lancer', { id: id('Mesures du serveur') })).rejects.toThrow('Les timers du système demandent sudo')
      await expect(c.act('calendrier', 'lancer', { id: 'nope' })).rejects.toThrow('Cette tâche n’existe plus.')
      await c.act('calendrier', 'lancer', { id: id('db-backup') })
      await expect(c.act('calendrier', 'lancer', { id: id('db-backup') })).rejects.toThrow('Elle roule déjà.')
      fini()
      expect(sys.appels.filter((a) => a.cmd === '/usr/bin/timeout')).toHaveLength(1)
    })

    it('un timer de l’utilisateur se lance avec systemctl --user start', async () => {
      const sys = new FauxSysteme('')
      const c = await demarrer(sys)
      await c.act('calendrier', 'lancer', { id: 'utilisateur:menage-photos.timer' })
      for (let i = 0; i < 100 && c.value<Lancement[]>('calendrier:lancements')?.[0]?.enCours !== false; i++) await tick(5)
      expect(sys.appels.find((a) => a.args.includes('start'))!.args).toEqual(['--user', 'start', 'menage-photos.service'])
      expect(c.value<Lancement[]>('calendrier:lancements')![0].sortie).toBe('menage-photos.service a roulé.')
    })
  })

  describe('écrire la crontab (binaire simulé)', () => {
    it('ajoute une tâche : sauvegarde l’ancienne, écrit par « crontab - », relit', async () => {
      const logs = dossier()
      const avant = crontabDe(logs)
      const sys = new FauxSysteme(avant)
      const c = await demarrer(sys)
      const v = c.value<Etat>('calendrier:etat')!.version
      const r = await c.act('calendrier', 'ajouter', { horaire: '0 9 * * 1', commande: '/home/alex/scripts/rapport.sh', nom: 'Rapport', version: v })
      expect(sys.crontab).toBe(avant + '\n# @nom Rapport\n0 9 * * 1 /home/alex/scripts/rapport.sh\n')
      expect(sys.ecritures()).toHaveLength(1)
      expect(r.version).not.toBe(v)
      const fichiers = readdirSync(join(t.ctx.dataDir, 'sauvegardes'))
      expect(fichiers).toEqual([r.sauvegarde])
      expect(readFileSync(join(t.ctx.dataDir, 'sauvegardes', r.sauvegarde), 'utf8')).toBe(avant)
      const e = c.value<Etat>('calendrier:etat')!
      expect(e.version).toBe(r.version)
      expect(e.taches.find((x) => x.nom === 'Rapport')!.frequence).toBe('chaque lundi à 04:00')
    })

    it('modifie et supprime une tâche par son id', async () => {
      const sys = new FauxSysteme(crontabDe(dossier()))
      const c = await demarrer(sys)
      let e = c.value<Etat>('calendrier:etat')!
      const s = e.taches.find((x) => x.nom === 'Sauvegarde CRM')!
      await c.act('calendrier', 'modifier', { id: s.id, horaire: '45 7 * * *', commande: '/docker/crm/scripts/sauvegarde-db.sh', nom: 'Sauvegarde CRM', version: e.version })
      expect(sys.crontab).toContain('# @nom Sauvegarde CRM\n45 7 * * * /docker/crm/scripts/sauvegarde-db.sh\n')
      expect(sys.crontab).not.toContain('30 7 * * *')
      e = c.value<Etat>('calendrier:etat')!
      const s2 = e.taches.find((x) => x.nom === 'Sauvegarde CRM')!
      await c.act('calendrier', 'supprimer', { id: s2.id, version: e.version })
      expect(sys.crontab).not.toContain('sauvegarde-db')
      expect(sys.crontab).not.toContain('@nom')
      expect(readdirSync(join(t.ctx.dataDir, 'sauvegardes'))).toHaveLength(2)
    })

    it('refuse d’écrire si la crontab a changé entre-temps', async () => {
      const sys = new FauxSysteme('0 1 * * * a\n')
      const c = await demarrer(sys)
      const e = c.value<Etat>('calendrier:etat')!
      sys.crontab = '0 1 * * * a\n0 2 * * * b\n' // changée par iTerm pendant ce temps
      await expect(c.act('calendrier', 'supprimer', { id: e.taches[0].id, version: e.version })).rejects.toThrow('La crontab a changé depuis que tu l’as ouverte.')
      expect(sys.ecritures()).toEqual([])
      expect(sys.crontab).toBe('0 1 * * * a\n0 2 * * * b\n')
    })

    it('refuse un horaire ou une commande invalides sans rien écrire', async () => {
      const sys = new FauxSysteme('')
      const c = await demarrer(sys)
      const v = c.value<Etat>('calendrier:etat')!.version
      await expect(c.act('calendrier', 'ajouter', { horaire: '* * *', commande: 'x', version: v })).rejects.toThrow('5 champs')
      await expect(c.act('calendrier', 'ajouter', { horaire: '* * * * *', commande: 'date +%F', version: v })).rejects.toThrow('« % »')
      await expect(c.act('calendrier', 'ajouter', { horaire: '* * * * *', commande: 'a\nb', version: v })).rejects.toThrow('une seule ligne')
      expect(sys.ecritures()).toEqual([])
    })

    it('si crontab refuse, le dit et garde l’ancienne', async () => {
      const sys = new FauxSysteme('0 1 * * * a\n')
      sys.refuserEcriture = true
      const c = await demarrer(sys)
      const v = c.value<Etat>('calendrier:etat')!.version
      await expect(c.act('calendrier', 'ajouter', { horaire: '* * * * *', commande: 'b', version: v })).rejects.toThrow('crontab a refusé la nouvelle version')
      expect(sys.crontab).toBe('0 1 * * * a\n')
    })
  })

  it('répond en HTTP sous /api/b/calendrier/etat', async () => {
    await demarrer(new FauxSysteme('*/2 * * * * a\n'))
    const r = await t.app.inject({ url: '/api/b/calendrier/etat' })
    expect(r.statusCode).toBe(200)
    expect(r.json().taches[0].frequence).toBe('aux 2 min')
  })
})

describe('outils', () => {
  it('commandeCron : % et \\%', () => {
    expect(commandeCron('a b')).toEqual({ commande: 'a b' })
    expect(commandeCron('date +\\%F')).toEqual({ commande: 'date +%F' })
    expect(commandeCron('cat%l1%l2')).toEqual({ commande: 'cat', entree: 'l1\nl2\n' })
  })

  it('systemctl show : les clés répétées s’additionnent', () => {
    const m = lireShow('TimersMonotonic={ OnUnitActiveUSec=1d ; x }\nTimersMonotonic={ OnBootUSec=15min ; y }\nId=a.timer\n')
    expect(frequenceTimer('', m.get('a.timer')!.TimersMonotonic)).toBe('aux 1 j · 15 min après le démarrage')
  })

  it('fréquences des timers', () => {
    const o = { tz: 'UTC', now: Date.UTC(2026, 11, 20, 23) }
    expect(frequenceTimer('{ OnCalendar=*-*-* 06,18:00:00 ; n }', '', o)).toBe('chaque jour à 01:00 et 13:00')
    expect(frequenceTimer('{ OnCalendar=*-*-* *:00:00 ; n }', '', o)).toBe('chaque heure à :00')
    expect(frequenceTimer('{ OnCalendar=daily ; n }', '', o)).toBe('chaque jour')
    expect(frequenceTimer('{ OnCalendar=Sun *-*-* 06:00:00 ; n }', '', o)).toBe('chaque dimanche à 01:00')
    expect(frequenceTimer('{ OnCalendar=Mon *-*-* 00:00:00 ; n }', '', o)).toBe('chaque dimanche à 19:00')
    expect(frequenceTimer('{ OnCalendar=Mon..Fri 08:00 ; n }', '', o)).toBe('OnCalendar Mon..Fri 08:00')
    expect(frequenceTimer('', '', o)).toBe('à la demande')
  })

  it('list-timers : microsecondes → millisecondes, null si jamais', () => {
    expect(lireListe('[{"next":1797817800000000,"last":0,"unit":"a.timer","activates":"a.service"}]')).toEqual([
      { unit: 'a.timer', activates: 'a.service', next: 1797817800000, last: null },
    ])
  })
})
