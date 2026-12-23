/**
 * Bloc « Permanentes » : ce qui doit toujours tourner sur le serveur.
 * - sessions tmux lancées au démarrage (lignes @reboot de la crontab, lecture seule) + celles de la config ;
 * - watchdogs et workers cron (« vu il y a N min » : date du journal de sortie, sinon le journal de cron) ;
 * - conteneurs importants (config `containers`) ; services systemd utilisateur choisis (config `services`).
 *
 * Sujet 'permanentes:etat' → Etat. Actions 'permanentes' : redemarrer {id}, actualiser.
 * Une permanente qui tombe (rouge deux sondes de suite) → notification + élément « À toi » (fault).
 *
 * Config (`blocs.permanentes` dans ~/.config/orbite/config.json), tout est facultatif :
 *   containers: string[]          défaut : aucun, ex. ["plex", "immich_server"]
 *   services: string[]            services systemd --user (défaut : aucun)
 *   tmux: [{ name, cwd?, command? }]   sessions à garder en plus des @reboot
 *   workers: string[]             bouts de commande cron à suivre en plus des watchdog/worker
 *   workerMatch: string           motif d'un worker (défaut 'watchdog|worker')
 *   ignorer: string[]             noms ou ids à cacher
 *   intervalle: number            ms entre deux sondes (défaut 15000)
 *   confirmations: number         sondes rouges de suite avant d'alerter (défaut 2)
 */
import { readFile, writeFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import { FAIRE_REDEMARRER, programme } from '../../../server/src/partage/quoi.ts'
import { parseCrontab, SAFE_NAME, type WorkerSpec } from './cron.ts'
import {
  containerPerms,
  readCronJournal,
  readTmux,
  servicePerms,
  tmuxFromCron,
  tmuxPerms,
  unitName,
  workerPerms,
  type Perm,
  type TmuxWanted,
} from './sondes.ts'

export type { Perm, PermKind, PermState } from './sondes.ts'

export type Etat = {
  at: number
  items: Perm[]
  /** Permanentes qui ne sont pas tombées / total. */
  up: number
  total: number
  /** La crontab n'a pas pu être lue. */
  cronError?: string
}

export const DEFAULT_CONTAINERS = [] as string[]
const TOPIC = 'permanentes:etat'
const CONTAINER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
const UNIT_NAME = /^[A-Za-z0-9][A-Za-z0-9@_.:\\-]{0,127}$/

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [])

/**
 * L'environnement d'une session tmux recréée : celui d'un démarrage normal (cron @reboot, connexion),
 * pas celui d'Orbite (NODE_ENV=production, PATH limité à fnm). Le serveur tmux qui naît le garde comme
 * environnement global, donc tout ce qu'il lance (claude, …) aussi.
 * XDG_RUNTIME_DIR / DBUS_SESSION_BUS_ADDRESS servent seulement à systemd-run pour joindre le gestionnaire --user.
 */
export function sessionEnv(src: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  let user = src.USER || src.LOGNAME || ''
  let uid = -1
  try {
    const u = userInfo()
    user ||= u.username
    uid = u.uid
  } catch {}
  const home = src.HOME || homedir()
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    USER: user,
    LOGNAME: user,
    LANG: src.LANG || 'C.UTF-8',
    SHELL: src.SHELL || '/bin/bash',
    PATH: `${home}/.local/bin:/usr/local/bin:/usr/bin:/bin`,
    XDG_RUNTIME_DIR: src.XDG_RUNTIME_DIR || (uid >= 0 ? `/run/user/${uid}` : ''),
  }
  if (src.DBUS_SESSION_BUS_ADDRESS) env.DBUS_SESSION_BUS_ADDRESS = src.DBUS_SESSION_BUS_ADDRESS
  return env
}

const KIND_WORD = { tmux: 'La session tmux', worker: 'Le worker', container: 'Le conteneur', service: 'Le service' } as const

/** Le problème en mots simples : ce que c'est, puis quoi faire. */
function enClair(p: Perm): { title: string; detail: string; faire: string } {
  const faire = p.restart ? FAIRE_REDEMARRER : `Demande à Claude de regarder « ${p.name} ».`
  if (p.kind === 'worker') return { title: `La tâche « ${p.name} » ne roule plus`, detail: 'Une tâche automatique du serveur qui devrait repasser régulièrement, mais elle ne donne plus signe de vie.', faire }
  if (p.kind === 'tmux') return { title: `La session « ${p.name} » est fermée`, detail: 'Tu as demandé qu’elle reste toujours ouverte sur le serveur.', faire }
  const prog = programme(p.name)
  return { title: `${prog.nom} : en panne`, detail: `${prog.quoi} Il devrait toujours rouler, mais il est arrêté.`, faire }
}

export function register(ctx: BlocContext) {
  const cfg = ctx.blocConfig
  const containers = (Array.isArray(cfg.containers) ? strings(cfg.containers) : DEFAULT_CONTAINERS).filter((n) => CONTAINER_NAME.test(n))
  const services = strings(cfg.services).filter((n) => UNIT_NAME.test(n))
  const extraTmux: TmuxWanted[] = (Array.isArray(cfg.tmux) ? cfg.tmux : [])
    .filter((t: any) => t && typeof t.name === 'string' && SAFE_NAME.test(t.name))
    .map((t: any) => {
      const args = ['new-session', '-d', '-s', t.name]
      if (typeof t.cwd === 'string' && t.cwd.startsWith('/')) args.push('-c', t.cwd)
      if (typeof t.command === 'string' && t.command.trim()) args.push(t.command)
      return { name: t.name, args, source: 'config' }
    })
  const ignore = new Set(strings(cfg.ignorer))
  const interval = Math.max(2000, Number(cfg.intervalle) || 15_000)
  const confirmations = Math.max(1, Math.floor(Number(cfg.confirmations) || 2))
  const workerMatch = typeof cfg.workerMatch === 'string' ? cfg.workerMatch : undefined
  const extraWorkers = strings(cfg.workers)

  let etat: Etat | null = null
  let tmuxWanted: TmuxWanted[] = []
  let inflight: Promise<Etat> | null = null
  /** Sondes rouges de suite, par id. */
  const badRuns = new Map<string, number>()
  /** Les permanentes déjà signalées (gardées sur disque : un redémarrage d'Orbite ne renvoie pas la notification). */
  const alertsFile = join(ctx.dataDir, 'alertes.json')
  let alerted: Set<string> | null = null
  /** Le journal de cron est lu au plus une fois par minute. */
  let journalCache: { at: number; data: Map<string, number> | null } | null = null

  async function loadAlerted(): Promise<Set<string>> {
    if (alerted) return alerted
    try {
      alerted = new Set(strings(JSON.parse(await readFile(alertsFile, 'utf8'))))
    } catch {
      alerted = new Set()
    }
    return alerted
  }
  async function saveAlerted() {
    try {
      await writeFile(alertsFile, JSON.stringify([...(alerted ?? [])]))
    } catch (e) {
      ctx.log(`permanentes : impossible d'écrire ${alertsFile} (${e instanceof Error ? e.message : e})`)
    }
  }

  async function readCron(): Promise<{ workers: WorkerSpec[]; tmux: TmuxWanted[]; error?: string }> {
    try {
      const r = await ctx.run('crontab', ['-l'], { timeout: 5000 })
      if (r.code !== 0) {
        // « no crontab for alex » : pas d'erreur, juste rien à suivre.
        if (/no crontab/i.test(r.stderr)) return { workers: [], tmux: [] }
        return { workers: [], tmux: [], error: r.stderr.trim() || `crontab -l : code ${r.code}` }
      }
      const scan = parseCrontab(r.stdout, { match: workerMatch, extra: extraWorkers })
      return { workers: scan.workers, tmux: scan.tmux.map(tmuxFromCron) }
    } catch (e) {
      return { workers: [], tmux: [], error: e instanceof Error ? e.message : String(e) }
    }
  }

  async function journal(workers: WorkerSpec[], now: number) {
    if (journalCache && now - journalCache.at < 60_000) return journalCache.data
    const minutes = Math.min(24 * 60, Math.max(30, ...workers.map((w) => 6 * w.period + 10)))
    journalCache = { at: now, data: await readCronJournal(ctx.run, minutes) }
    return journalCache.data
  }

  async function probe(): Promise<Etat> {
    const now = Date.now()
    const cron = await readCron()
    const tmux = [...cron.tmux, ...extraTmux.filter((t) => !cron.tmux.some((c) => c.name === t.name))]
    const [live, cont, serv, work] = await Promise.all([
      tmux.length ? readTmux(ctx.run) : Promise.resolve(null),
      containerPerms(ctx.run, containers),
      servicePerms(ctx.run, services),
      workerPerms(cron.workers, now, () => journal(cron.workers, now)),
    ])
    tmuxWanted = tmux
    const items = [...tmuxPerms(tmux, live), ...work, ...cont, ...serv].filter((p) => !ignore.has(p.id) && !ignore.has(p.name))
    const next: Etat = {
      at: now,
      items,
      up: items.filter((p) => p.state !== 'bad').length,
      total: items.length,
      ...(cron.error ? { cronError: cron.error } : {}),
    }
    await raiseAlerts(items)
    etat = next
    ctx.hub.publish(TOPIC, next)
    return next
  }

  /** Une seule sonde à la fois : les demandes pendant une sonde attendent la même réponse. */
  function poll(): Promise<Etat> {
    inflight ??= probe().finally(() => (inflight = null))
    return inflight
  }

  async function raiseAlerts(items: Perm[]) {
    const done = await loadAlerted()
    let changed = false
    const present = new Set(items.map((p) => p.id))
    for (const p of items) {
      if (p.state === 'bad') {
        const n = (badRuns.get(p.id) ?? 0) + 1
        badRuns.set(p.id, n)
        if (n < confirmations) continue
        // Une session ouverte au démarrage du serveur puis fermée : rien n'est brisé, la page Permanentes la montre.
        if (p.kind === 'tmux' && p.source !== 'config') continue
        ctx.atoi.set(p.id, {
          ...enClair(p),
          severity: 'fault',
          notify: false, // notification à nous, plus bas (une seule par chute)
          href: `#/s/permanentes/${encodeURIComponent(p.name)}`,
          actions: p.restart
            ? [{ label: 'Redémarrer', topic: 'permanentes', action: 'redemarrer', data: { id: p.id }, confirm: `Redémarrer ${p.name} ?` }]
            : undefined,
        })
        if (!done.has(p.id)) {
          done.add(p.id)
          changed = true
          ctx.notify({
            title: `${p.name} est tombé${p.kind === 'tmux' ? 'e' : ''}`,
            body: `${KIND_WORD[p.kind]} ${p.name} : ${p.detail}.`,
            href: `#/s/permanentes/${encodeURIComponent(p.name)}`,
            tag: `permanentes:${p.id}`,
          })
        }
      } else {
        badRuns.delete(p.id)
        // « unknown » (on ne sait pas) ne lève ni n'efface une alerte.
        if (p.state === 'unknown') continue
        ctx.atoi.set(p.id, null)
        if (done.delete(p.id)) changed = true
      }
    }
    // Une permanente retirée de la config ou de la crontab : on oublie son alerte.
    for (const id of [...done]) {
      if (!present.has(id)) {
        done.delete(id)
        ctx.atoi.set(id, null)
        changed = true
      }
    }
    for (const id of [...badRuns.keys()]) if (!present.has(id)) badRuns.delete(id)
    if (changed) await saveAlerted()
  }

  async function restart(id: string): Promise<string> {
    const cur = etat ?? (await poll())
    const p = cur.items.find((x) => x.id === id)
    if (!p) throw new Error('Je ne connais pas cette permanente.')
    const fail = (r: { stderr: string; stdout: string; code: number }) =>
      new Error(`Le redémarrage de ${p.name} a échoué : ${(r.stderr || r.stdout).trim() || `code ${r.code}`}`)
    switch (p.kind) {
      case 'container': {
        const r = await ctx.run('docker', ['restart', '--', p.name], { timeout: 120_000 })
        if (r.code !== 0) throw fail(r)
        return `${p.name} redémarré.`
      }
      case 'service': {
        const r = await ctx.run('systemctl', ['--user', 'restart', '--', unitName(p.name)], { timeout: 60_000 })
        if (r.code !== 0) throw fail(r)
        return `${p.name} redémarré.`
      }
      case 'tmux': {
        const w = tmuxWanted.find((t) => t.name === p.name)
        if (!w) throw new Error('Je ne connais pas cette session.')
        // On ne tue jamais une session vivante (elle peut être celle où tu travailles) : on recrée seulement une absente.
        const has = await ctx.run('tmux', ['has-session', '-t', `=${p.name}`], { timeout: 5000 })
        if (has.code === 0) throw new Error(`La session ${p.name} tourne déjà : je n’y touche pas.`)
        // Si aucun serveur tmux ne tourne, tmux new-session en démarre un. Lancé directement, il naîtrait dans le
        // cgroup d'orbite.service (KillMode=control-group) : le prochain « systemctl --user restart orbite » tuerait
        // tout le serveur tmux, donc toutes les sessions de l’utilisateur. systemd-run --scope le place dans son propre scope.
        const env = sessionEnv()
        const r = await ctx.run('systemd-run', ['--user', '--scope', '--quiet', '--collect', '--', 'tmux', ...w.args], {
          timeout: 10_000,
          env,
          cwd: env.HOME,
        })
        if (r.code !== 0) throw fail(r)
        return `Session ${p.name} recréée.`
      }
      case 'worker':
        throw new Error('Un worker cron ne se redémarre pas : cron le relance tout seul.')
    }
  }

  ctx.hub.provide(TOPIC, () => etat ?? poll())
  ctx.hub.onAction('permanentes', 'actualiser', async () => {
    const e = await poll()
    return { up: e.up, total: e.total }
  })
  ctx.hub.onAction('permanentes', 'redemarrer', async (data, _topic, user) => {
    const id = typeof data?.id === 'string' ? data.id : ''
    if (!id) throw new Error('Quelle permanente ? (id manquant)')
    ctx.log(`permanentes : ${user} redémarre ${id}`)
    const message = await restart(id)
    if (inflight) await inflight.catch(() => {})
    const after = await poll()
    return { message, item: after.items.find((x) => x.id === id) ?? null }
  })
  ctx.app.get('/api/b/permanentes/etat', async () => etat ?? (await poll()))

  const tick = () => void poll().catch((e) => ctx.log(`permanentes : sonde ratée (${e instanceof Error ? e.message : e})`))
  const timer = setInterval(tick, interval)
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))
  tick()
}
