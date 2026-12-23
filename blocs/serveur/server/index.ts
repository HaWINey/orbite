import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import {
  Episode,
  charge,
  debutTraine,
  duree,
  heureQuebec,
  lireCoeurs,
  lireDf,
  lireLoadavg,
  lireMeminfo,
  lireNetDev,
  lireSadf,
  lireUptime,
  mediane,
  reechantillonner,
  sysstatFichiers,
  tauxReseau,
  type Histoire,
  type Iface,
  type Partition,
  type Point,
} from './mesures.ts'

/** Ce que la carte reçoit chaque seconde (seulement si ça change) sur 'serveur:etat'. */
export type Etat = {
  coeurs: number
  /** Charge à partir de laquelle on dit « élevée » (jaune). */
  seuil: number
  /** Démarrage du serveur, ms epoch. */
  bootAt: number
  charge: [number, number, number]
  /** Début de l'épisode élevé en cours (ms), ou null. */
  eleveDepuis: number | null
  /** Médiane des 24 dernières heures : « d'habitude autour de ». */
  habituel: number | null
  memoire: { total: number; utilise: number }
  disques: Partition[]
  /** Débit en octets par seconde. */
  reseau: Iface[]
}

const JOUR = 86_400_000
const arrondi = (x: number | null) => (x === null ? null : Math.round(x * 100) / 100)
const PAS = 10 * 60_000
/** Types de systèmes de fichiers qui ne sont pas des disques. */
const PAS_DES_DISQUES = ['tmpfs', 'devtmpfs', 'overlay', 'squashfs', 'efivarfs', 'nsfs', 'proc', 'sysfs', 'cgroup2']

/**
 * Bloc Serveur : en ligne depuis, charge 1/5/15 et sa marée sur 24 h (sysstat), mémoire, disques, réseau.
 * Sujets : 'serveur:etat' (Etat, chaque seconde si ça change) · 'serveur:histoire' (Histoire, charge 24 h en créneaux de 10 min).
 * À toi : 'charge' (caution) quand la charge dépasse le nombre de cœurs depuis plus de 15 min.
 * Réglages (config.blocs.serveur) : procDir, sysstatDir, coeurs, seuil, delaiMinutes, intervalle, intervalleDisque, intervalleHistoire.
 */
export async function register(ctx: BlocContext) {
  const c = ctx.blocConfig
  const procDir = String(c.procDir ?? '/proc')
  const sysstatDir = String(c.sysstatDir ?? '/var/log/sysstat')
  const lire = (f: string) => readFile(join(procDir, f), 'utf8')

  const coeurs = Number(c.coeurs) || lireCoeurs(await lire('cpuinfo').catch(() => '')) || cpus().length || 1
  const seuil = Number(c.seuil) || Math.max(1, Math.round((coeurs * 2) / 3))
  const delai = Number(c.delaiMinutes ?? 15) * 60_000
  const grace = Number(c.grace ?? 120_000)

  const eleve = new Episode(seuil, grace)
  const surcharge = new Episode(coeurs, grace)
  let points: Point[] = []
  let histoire: Histoire = { debut: Date.now() - JOUR, pas: PAS, l: [] }
  let disques: Partition[] = []
  let net: { t: number; ifs: Iface[] } | null = null
  let etat: Etat | null = null
  let atoiTexte = ''
  let erreur = ''

  const signaler = (e: unknown) => {
    const m = e instanceof Error ? e.message : String(e)
    if (m !== erreur) ctx.log(`mesure impossible : ${m}`)
    erreur = m
  }

  async function rafraichirHistoire() {
    const now = Date.now()
    const pts: Point[] = []
    for (const f of sysstatFichiers(sysstatDir, new Date(now))) {
      if (!existsSync(f)) continue
      const r = await ctx.run('sadf', ['-U', '-d', f, '--', '-q'], { env: { ...process.env, LC_ALL: 'C' }, timeout: 15_000 })
      if (r.code === 0) pts.push(...lireSadf(r.stdout))
    }
    points = pts.filter((p) => p.t > now - JOUR && p.t <= now).sort((a, b) => a.t - b.t)
    histoire = reechantillonner(points, now - JOUR, now, PAS)
    ctx.hub.publish('serveur:histoire', histoire)
  }

  async function rafraichirDisques() {
    const args = ['-P', '-B1', ...PAS_DES_DISQUES.flatMap((t) => ['-x', t])]
    // df sort en erreur (code 1) si un montage réseau ne répond pas, mais écrit quand même les autres.
    const r = await ctx.run('df', args, { timeout: 10_000 })
    disques = lireDf(r.stdout)
  }

  async function mesurer(): Promise<Etat> {
    const [loadavg, uptime, meminfo, netdev] = await Promise.all([lire('loadavg'), lire('uptime'), lire('meminfo'), lire('net/dev')])
    const now = Date.now()
    const ch = lireLoadavg(loadavg)
    const ifs = lireNetDev(netdev)
    const reseau = net ? tauxReseau(net.ifs, ifs, now - net.t) : ifs.map((i) => ({ nom: i.nom, rx: 0, tx: 0 }))
    net = { t: now, ifs }
    // Un épisode déjà commencé avant Orbite se lit dans l'historique (si sar a écrit il y a moins de 15 min) ;
    // Episode ne s'en sert qu'à la première mesure.
    const recent = points.length > 0 && now - points[points.length - 1].t < 15 * 60_000
    const eleveDepuis = eleve.update(now, ch[0], recent ? debutTraine(points, seuil) : null)
    surcharge.update(now, ch[0], recent ? debutTraine(points, coeurs) : null)
    return {
      coeurs,
      seuil,
      // arrondi à 10 s : /proc/uptime glisse d'une fraction à chaque lecture
      bootAt: Math.round((now - lireUptime(uptime) * 1000) / 10_000) * 10_000,
      charge: ch,
      eleveDepuis,
      habituel: arrondi(mediane(points.map((p) => p.l))),
      memoire: lireMeminfo(meminfo),
      disques,
      reseau,
    }
  }

  function majAtoi(now: number) {
    const depuis = surcharge.depuis
    if (depuis === null || now - depuis < delai) {
      if (atoiTexte) ctx.atoi.set('charge', null)
      atoiTexte = ''
      return
    }
    const hab = etat?.habituel
    const item = {
      title: `Le serveur est surchargé depuis ${heureQuebec(depuis)}`,
      detail:
        `Il a plus d'ouvrage qu'il peut en faire depuis ${duree(now - depuis)}` +
        (hab != null && etat ? ` : charge ${charge(etat.charge[0])}, d'habitude ${charge(hab).replace(/,00$/, '')}.` : '.') +
        ' Tes programmes et Orbite peuvent être lents.',
      faire: 'Si tu as lancé un gros travail, laisse-le finir. Sinon, demande à Claude ce qui prend toute la place.',
      severity: 'caution' as const,
      href: '#/s/serveur/charge',
    }
    const texte = JSON.stringify(item)
    if (texte !== atoiTexte) ctx.atoi.set('charge', item)
    atoiTexte = texte
  }

  let enCours: Promise<void> | null = null
  function tic(): Promise<void> {
    enCours ??= mesurer()
      .then((e) => {
        etat = e
        erreur = ''
        ctx.hub.publish('serveur:etat', e)
        majAtoi(Date.now())
      })
      .catch(signaler)
      .finally(() => (enCours = null))
    return enCours
  }

  const prudemment = (f: () => Promise<void>) => () => void f().catch(signaler)
  await Promise.all([rafraichirHistoire().catch(signaler), rafraichirDisques().catch(signaler)])
  await tic()

  const timers = [
    setInterval(() => void tic(), Number(c.intervalle ?? 1000)),
    setInterval(prudemment(rafraichirDisques), Number(c.intervalleDisque ?? 30_000)),
    setInterval(prudemment(rafraichirHistoire), Number(c.intervalleHistoire ?? 5 * 60_000)),
  ]
  for (const t of timers) t.unref()
  ctx.app.addHook('onClose', async () => timers.forEach(clearInterval))

  ctx.hub.provide('serveur', async (topic) => {
    if (topic === 'serveur:histoire') return histoire
    if (topic === 'serveur:etat') return etat ?? (await tic(), etat)
    return undefined
  })

  ctx.app.get('/api/b/serveur/etat', async () => ({ etat, histoire }))
}
