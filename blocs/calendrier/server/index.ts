/**
 * Bloc Calendrier : la crontab de l’utilisateur et les timers systemd, en heure du Québec.
 *
 * Sujets
 *  - 'calendrier:etat'        Etat : toutes les tâches (cron + timers), prochaines exécutions, dernière trace, fréquence en clair
 *  - 'calendrier:lancements'  Lancement[] : les « Lancer maintenant » récents et leur sortie
 * Actions (topic 'calendrier')
 *  - apercu {horaire}                          → {frequence, prochaines} ou {erreur}
 *  - lancer {id}                               → {lancement} (commande de la ligne dans un shell de l’utilisateur, comme cron ;
 *      sous timeout(1), qui tue tout le groupe de processus au délai ; sortie dans dataDir/lancements, on n'en garde que la fin)
 *  - ajouter {horaire, commande, nom?, version}
 *  - modifier {id, horaire, commande, nom?, version}
 *  - supprimer {id, version}
 *    Toute écriture : la crontab relue doit correspondre à `version`, l'ancienne est sauvegardée dans dataDir/sauvegardes,
 *    puis `crontab -` reçoit la nouvelle sur son entrée, et on relit pour vérifier.
 * Réglages (config.blocs.calendrier) : cronTz ('UTC'), importantes (['sauvegarde','backup']),
 *   delaiLancementMin (30), intervalleSec (60).
 */
import { mkdir, open, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import { quoiCron, quoiTimer } from './quoi.ts'
import { ajouter, journalDe, lireCrontab, modifier, supprimer, valideCommande, valideNom, version, type Saisie } from './crontab.ts'
import { expression, frequence, intervalleMin, occurrences, precedente, valideHoraire } from './horaire.ts'
import { lireTimers, type Timer } from './timers.ts'

const SEMAINE = 7 * 86_400_000
const FREQUENTE_MIN = 180

export type Derniere = {
  at: number | null
  etat: 'ok' | 'erreur' | 'silence' | 'inconnu'
  journal?: string
  extrait?: string[]
  /** Nombre de tâches qui écrivent dans le même journal. */
  partage?: number
}

export type Tache = {
  id: string
  source: 'cron' | 'systeme' | 'utilisateur'
  nom: string
  /** Ce que ça fait, en mots simples ; absent si on ne connaît pas ce script. */
  quoi?: string
  groupe?: string
  horaire: string
  commande?: string
  nomDonne?: string
  frequence: string
  intervalleMin: number | null
  frequente: boolean
  importante: boolean
  prochaine: number | null
  /** Exécutions des 7 prochains jours (seulement la prochaine pour une tâche fréquente). */
  prochaines: number[]
  derniere: Derniere
  lancable: boolean
  modifiable: boolean
}

export type Etat = { at: number; tz: string; version: string; taches: Tache[]; erreurs: string[] }

export type Lancement = {
  id: string
  tache: string
  nom: string
  debut: number
  fin?: number
  code?: number
  enCours: boolean
  sortie: string
}

const ERREUR = /\b(erreur|error|échec|echec|failed|failure|fatal|exception|traceback|panic)\b/i
const MAX_SORTIE = 16_000

/** Les dernières lignes d'un fichier (sans tout le lire). */
async function queue(chemin: string, octets = 4096): Promise<{ mtime: number; taille: number; lignes: string[] }> {
  const s = await stat(chemin)
  const f = await open(chemin, 'r')
  try {
    const n = Math.min(octets, s.size)
    const buf = Buffer.alloc(n)
    await f.read(buf, 0, n, s.size - n)
    const lignes = buf.toString('utf8').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim())
    if (s.size > n) lignes.shift() // la première est sans doute coupée
    return { mtime: s.mtimeMs, taille: s.size, lignes: lignes.slice(-6).map((l) => (l.length > 220 ? l.slice(0, 219) + '…' : l)) }
  } finally {
    await f.close()
  }
}

async function lireDepuis(chemin: string, depuis: number): Promise<string> {
  try {
    const s = await stat(chemin)
    if (s.size <= depuis) return ''
    const f = await open(chemin, 'r')
    try {
      const n = Math.min(s.size - depuis, MAX_SORTIE)
      const buf = Buffer.alloc(n)
      await f.read(buf, 0, n, s.size - n)
      return (s.size - depuis > n ? '…\n' : '') + buf.toString('utf8')
    } finally {
      await f.close()
    }
  } catch {
    return ''
  }
}

const taille = async (chemin: string | null) => (chemin ? stat(chemin).then((s) => s.size, () => 0) : 0)
/** Colle des morceaux de sortie, un saut de ligne entre deux. */
const joindre = (...xs: string[]) => xs.filter((x) => x.trim()).reduce((a, x) => (a && !a.endsWith('\n') ? `${a}\n${x}` : a + x), '')
const queueTexte = (s: string) => (s.length > MAX_SORTIE ? '…\n' + s.slice(-MAX_SORTIE) : s)

/** Ce que cron ferait : « \% » devient « % », et ce qui suit le premier « % » nu va sur l'entrée standard. */
export function commandeCron(commande: string): { commande: string; entree?: string } {
  const m = commande.match(/^((?:[^%\\]|\\.)*?)%(.*)$/s)
  const deEchapper = (s: string) => s.replace(/\\%/g, '%')
  if (!m) return { commande: deEchapper(commande) }
  return { commande: deEchapper(m[1]), entree: deEchapper(m[2]).replace(/%/g, '\n') + '\n' }
}

export function register(ctx: BlocContext) {
  const tz = String(ctx.blocConfig.cronTz ?? 'UTC')
  const importantes = (Array.isArray(ctx.blocConfig.importantes) ? ctx.blocConfig.importantes : ['sauvegarde', 'backup']).map(String)
  const delai = Number(ctx.blocConfig.delaiLancementMin ?? 30) * 60_000
  const intervalle = Number(ctx.blocConfig.intervalleSec ?? 60) * 1000
  const home = String(ctx.blocConfig.home ?? homedir())
  const sauvegardes = join(ctx.dataDir, 'sauvegardes')

  let etat: Etat | null = null
  let texte = ''
  let env: Record<string, string> = {}
  let calcule = 0
  let enCalcul: Promise<Etat> | null = null
  const lancements: Lancement[] = []
  let compteur = 0

  async function lireTexte(): Promise<string> {
    const r = await ctx.run('crontab', ['-l'], { timeout: 10_000 })
    if (r.code === 0) return r.stdout
    if (/no crontab/i.test(r.stderr)) return ''
    throw new Error(`crontab -l a échoué : ${r.stderr.trim() || `code ${r.code}`}`)
  }

  async function construire(): Promise<Etat> {
    const now = Date.now()
    const erreurs: string[] = []
    try {
      texte = await lireTexte()
    } catch (e) {
      erreurs.push((e as Error).message)
    }
    const c = lireCrontab(texte)
    env = c.env
    const journaux = c.taches.map((t) => journalDe(t.commande, home))
    const compte = new Map<string, number>()
    for (const j of journaux) if (j) compte.set(j, (compte.get(j) ?? 0) + 1)

    const taches: Tache[] = await Promise.all(
      c.taches.map(async (t, i): Promise<Tache> => {
        const iv = intervalleMin(t.horaire, now, tz)
        const frequente = iv !== null && iv < FREQUENTE_MIN
        const prochaines = occurrences(t.horaire, now, now + SEMAINE, tz, frequente ? 1 : 60)
        const prec = precedente(t.horaire, now, tz)
        const journal = journaux[i]
        let derniere: Derniere = { at: null, etat: 'inconnu' }
        if (journal) {
          derniere = { at: null, etat: 'inconnu', journal, ...(compte.get(journal)! > 1 ? { partage: compte.get(journal) } : {}) }
          try {
            const q = await queue(journal)
            const silence = prec !== null && q.mtime < prec - 60_000 && now - prec > 10 * 60_000
            derniere = {
              ...derniere,
              at: Math.round(q.mtime),
              etat: q.lignes.slice(-3).some((l) => ERREUR.test(l)) ? 'erreur' : silence ? 'silence' : 'ok',
              extrait: q.lignes,
            }
          } catch {
            /* journal absent ou illisible : on le dit sans inventer */
          }
        }
        const reboot = expression(t.horaire) === null
        const connue = quoiCron(t.commande)
        const nom = t.nomDonne ?? connue?.nom ?? t.nom
        return {
          id: t.id,
          source: 'cron',
          nom,
          ...(connue && { quoi: connue.quoi }),
          ...(t.groupe ? { groupe: t.groupe } : {}),
          horaire: t.horaire,
          commande: t.commande,
          ...(t.nomDonne ? { nomDonne: t.nomDonne } : {}),
          frequence: frequence(t.horaire, { tz, now }),
          intervalleMin: iv,
          frequente,
          importante: importantes.some((k) => `${nom} ${t.commande}`.toLowerCase().includes(k.toLowerCase())),
          prochaine: prochaines[0] ?? null,
          prochaines,
          derniere,
          lancable: !reboot,
          modifiable: true,
        }
      }),
    )

    const { timers, erreurs: errT } = await lireTimers(ctx.run, { tz, now })
    erreurs.push(...errT)
    for (const t of timers) taches.push(deTimer(t))

    const e: Etat = { at: now, tz, version: version(texte), taches, erreurs }
    etat = e
    calcule = Date.now()
    return e
  }

  function deTimer(t: Timer): Tache {
    const unite = t.unite.replace(/\.timer$/, '')
    const connue = quoiTimer(unite)
    const prochaine = t.prochaine
    return {
      id: `${t.portee}:${t.unite}`,
      source: t.portee,
      nom: connue?.nom ?? unite,
      ...(connue && { quoi: connue.quoi }),
      groupe: t.portee === 'systeme' ? 'Entretien d’Ubuntu' : 'Autres',
      horaire: t.frequence,
      frequence: t.frequence,
      intervalleMin: null,
      frequente: /^aux \d+ min/.test(t.frequence),
      importante: false,
      prochaine,
      prochaines: prochaine !== null && prochaine < Date.now() + SEMAINE ? [prochaine] : [],
      derniere: { at: t.derniere, etat: t.resultat, ...(t.detail ? { extrait: [t.detail] } : {}) },
      lancable: t.portee === 'utilisateur',
      modifiable: false,
    }
  }

  async function rafraichir(): Promise<Etat> {
    enCalcul ??= construire().finally(() => (enCalcul = null))
    const e = await enCalcul
    ctx.hub.publish('calendrier:etat', e)
    return e
  }

  ctx.hub.provide('calendrier:etat', async () => (etat && Date.now() - calcule < 20_000 ? etat : await (enCalcul ??= construire().finally(() => (enCalcul = null)))))
  ctx.hub.provide('calendrier:lancements', () => lancements)
  const timer = setInterval(() => {
    if (ctx.hub.watched('calendrier') > 0) rafraichir().catch((e) => ctx.log(`calendrier : ${(e as Error).message}`))
  }, intervalle)
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))

  /* ---------- Aperçu d'un horaire (formulaire) ---------- */

  ctx.hub.onAction('calendrier', 'apercu', async (d: { horaire?: string }) => {
    const h = String(d?.horaire ?? '')
    const erreur = valideHoraire(h)
    if (erreur) return { erreur }
    const now = Date.now()
    return { frequence: frequence(h, { tz, now }), prochaines: occurrences(h, now, now + 400 * 86_400_000, tz, 5) }
  })

  /* ---------- Lancer maintenant ---------- */

  const publierLancements = () => ctx.hub.publish('calendrier:lancements', lancements.map((l) => ({ ...l })))

  ctx.hub.onAction('calendrier', 'lancer', async (d: { id?: string }) => {
    const e = etat ?? (await rafraichir())
    const t = e.taches.find((x) => x.id === d?.id)
    if (!t) throw new Error('Cette tâche n’existe plus. Recharge la page.')
    if (!t.lancable) {
      throw new Error(t.source === 'systeme' ? 'Les timers du système demandent sudo : Orbite ne les lance pas.' : 'Une tâche « au démarrage » ne se lance pas d’ici.')
    }
    if (lancements.some((l) => l.enCours && l.tache === t.id)) throw new Error('Elle roule déjà.')
    const l: Lancement = { id: `l${++compteur}-${Date.now().toString(36)}`, tache: t.id, nom: t.nom, debut: Date.now(), enCours: true, sortie: '' }
    lancements.unshift(l)
    lancements.splice(6)
    publierLancements()
    ctx.log(`calendrier : « Lancer maintenant » ${t.nom}`)
    void executer(t, l)
    return { lancement: l.id }
  })

  const minutes = `${delai / 60_000} min`
  /** Filet de sécurité de ctx.run : timeout(1) (délai + 30 s de --kill-after) doit avoir fini bien avant. */
  const FILET = 90_000
  /** $1 = fichier de sortie, $2 = la commande de la ligne (jamais collée dans le script). */
  const ENVELOPPE = 'exec >"$1" 2>&1; exec /bin/sh -c "$2"'

  /** Pourquoi ctx.run a rejeté, en clair, sans prétendre que le job est arrêté quand on n'en sait rien. */
  function raisonRejet(e: unknown, quoi: string): string {
    const err = e as (Error & { code?: unknown }) | undefined
    const m = err?.message ?? String(e)
    if (err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || /maxBuffer/i.test(m)) {
      return `Sortie trop grosse : Orbite a cessé de la lire. ${quoi} peut encore rouler, vérifie avant de relancer.`
    }
    if (/délai dépassé/.test(m)) return `Orbite a cessé d’attendre après ${minutes}. ${quoi} peut encore rouler, vérifie avant de relancer.`
    return m
  }

  async function executer(t: Tache, l: Lancement) {
    let sortie = ''
    let code = -1
    try {
      if (t.source === 'cron') {
        const journal = t.derniere.journal ?? null
        const avant = await taille(journal)
        const { commande, entree } = commandeCron(t.commande!)
        const user = (() => {
          try {
            return userInfo().username
          } catch {
            return 'orbite'
          }
        })()
        // La sortie va dans un fichier, pas dans un tampon qui tuerait le job en débordant.
        // timeout(1) met le job dans son propre groupe de processus et, au délai, le tue au complet.
        const dossierSorties = join(ctx.dataDir, 'lancements')
        await mkdir(dossierSorties, { recursive: true })
        const fichier = join(dossierSorties, `${l.id}.log`)
        try {
          const r = await ctx.run(
            '/usr/bin/timeout',
            ['--kill-after=30s', `${Math.round(delai / 1000)}s`, '/bin/sh', '-c', ENVELOPPE, 'orbite-lancer', fichier, commande],
            {
              cwd: home,
              env: { HOME: home, LOGNAME: user, USER: user, SHELL: '/bin/sh', PATH: '/usr/bin:/bin', LANG: process.env.LANG ?? 'C.UTF-8', ...env },
              timeout: delai + FILET,
              ...(entree !== undefined ? { input: entree } : {}),
            },
          )
          code = r.code
          sortie = joindre(await lireDepuis(fichier, 0), r.stdout, r.stderr)
          if (code === 124 || (code === 137 && Date.now() - l.debut >= delai)) {
            sortie = joindre(sortie, `Délai dépassé (${minutes}) : la commande et ses sous-processus ont été arrêtés.`)
          }
        } catch (e) {
          sortie = joindre(await lireDepuis(fichier, 0), raisonRejet(e, 'La commande'))
        } finally {
          await rm(fichier, { force: true })
        }
        if (journal) {
          const ajout = await lireDepuis(journal, avant)
          if (ajout.trim()) sortie = joindre(sortie, `── ajouté à ${journal} ──\n${ajout}`)
        }
      } else {
        const unite = t.id.slice(t.id.indexOf(':') + 1).replace(/\.timer$/, '.service')
        try {
          const r = await ctx.run('systemctl', ['--user', 'start', unite], { timeout: delai })
          code = r.code
          sortie = joindre(r.stdout, r.stderr) || (r.code === 0 ? `${unite} a roulé.` : '')
        } catch (e) {
          sortie = raisonRejet(e, `Le service ${unite}`)
        }
      }
    } catch (e) {
      sortie = joindre(sortie, (e as Error).message)
    }
    Object.assign(l, { enCours: false, fin: Date.now(), code, sortie: queueTexte(sortie) || '(aucune sortie)' })
    publierLancements()
    rafraichir().catch(() => {})
  }

  /* ---------- Écrire la crontab ---------- */

  let file: Promise<unknown> = Promise.resolve()
  const enFile = <T>(f: () => Promise<T>): Promise<T> => {
    const p = file.then(f, f)
    file = p.catch(() => {})
    return p
  }

  function valider(d: Partial<Saisie>): Saisie {
    const s = { horaire: String(d?.horaire ?? '').trim(), commande: String(d?.commande ?? '').trim(), nom: d?.nom ? String(d.nom).trim() : '' }
    const err = valideHoraire(s.horaire) ?? valideCommande(s.commande) ?? valideNom(s.nom)
    if (err) throw new Error(err)
    return s
  }

  async function sauvegarder(ancien: string): Promise<string> {
    await mkdir(sauvegardes, { recursive: true })
    const nom = `crontab-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`
    await writeFile(join(sauvegardes, nom), ancien, { mode: 0o600 })
    const tous = (await readdir(sauvegardes)).filter((f) => f.startsWith('crontab-')).sort()
    for (const vieux of tous.slice(0, Math.max(0, tous.length - 100))) await rm(join(sauvegardes, vieux), { force: true })
    return nom
  }

  function ecrire(d: { version?: string }, transformer: (t: string) => string) {
    return enFile(async () => {
      const actuel = await lireTexte()
      if (!d?.version || version(actuel) !== d.version) {
        await rafraichir().catch(() => {})
        throw new Error('La crontab a changé depuis que tu l’as ouverte. Regarde la version à jour et recommence.')
      }
      const nouveau = transformer(actuel)
      const sauvegarde = await sauvegarder(actuel)
      const r = await ctx.run('crontab', ['-'], { input: nouveau, timeout: 10_000 })
      if (r.code !== 0) throw new Error(`crontab a refusé la nouvelle version : ${r.stderr.trim() || `code ${r.code}`}. L’ancienne est intacte (${sauvegarde}).`)
      const relu = await lireTexte()
      if (relu !== nouveau) throw new Error(`La crontab relue ne correspond pas à ce qui a été écrit. L’ancienne est dans ${sauvegarde}.`)
      ctx.log(`calendrier : crontab modifiée (ancienne : ${sauvegarde})`)
      const e = await rafraichir()
      return { sauvegarde, version: e.version }
    })
  }

  ctx.hub.onAction('calendrier', 'ajouter', async (d) => {
    const s = valider(d)
    return ecrire(d, (t) => ajouter(t, s))
  })
  ctx.hub.onAction('calendrier', 'modifier', async (d) => {
    const s = valider(d)
    return ecrire(d, (t) => modifier(t, String(d?.id ?? ''), s))
  })
  ctx.hub.onAction('calendrier', 'supprimer', async (d) => ecrire(d, (t) => supprimer(t, String(d?.id ?? ''))))

  ctx.app.get('/api/b/calendrier/etat', async () => etat ?? (await rafraichir()))
}
