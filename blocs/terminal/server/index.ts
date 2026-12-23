/**
 * Bloc Terminal (serveur) : les sessions tmux PARTAGÉES avec celles de l’utilisateur, un pty par client.
 *
 * - sujet 'terminal:sessions' : TermSession[] (instantané + publication quand ça change, sondage toutes les 2 s)
 * - action 'terminal' / 'create' {name, cwd, claude?} → {name, existing?} (claude: true → lance Claude Code dedans ;
 *   sans nom, il vient du dossier : claude-crm, puis claude-crm-2…) ; 'kill' {name} (seulement les sessions ouvertes par Orbite)
 * - WebSocket /b/terminal/term/:name?cols=&rows= : trames binaires = octets du terminal, dans les deux sens ;
 *   trame texte {"type":"resize","cols","rows"} → pty.resize ; {"type":"ping"} → réponse texte {"type":"pong"}
 *   (le client détecte ainsi un socket mort qui se dit encore ouvert). Session inconnue → fermeture 4404.
 *   Fermer la socket tue CE pty seulement : tmux et les autres appareils continuent.
 * - POST /api/b/terminal/upload?session=&name= (corps application/octet-stream) : écrit le fichier dans le dossier
 *   courant du panneau (#{pane_current_path}), nom assaini, sans écraser → {path}. Limite : config envoiMo (100 Mo).
 * - sessions.json (~/.config/orbite) : les sessions ouvertes par Orbite, recréées au démarrage si elles manquent.
 *
 * Réglages (config.blocs.terminal) : intervalle (ms), hide (noms à ne pas montrer dans « En cours »),
 * sessionsFile, tmuxSocket (tests seulement : un serveur tmux à part, jamais celui de l’utilisateur),
 * scope (true par défaut sous Linux) : les sessions sont créées par `systemd-run --user --scope`, pour que le serveur
 * tmux, s'il démarre à ce moment-là, ne vive jamais dans le cgroup d'orbite.service (sinon chaque redémarrage
 * d'Orbite tuerait toutes les sessions de l’utilisateur). Le serveur tmux reçoit l'environnement normal de l’utilisateur (cleanTmuxEnv),
 * pas celui du service (NODE_ENV=production, PATH réduit).
 */
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import type { CloseRequest, OpenRequest } from '../../../server/src/partage/sessions.ts'
import { cleanTmuxEnv, isIdleShell, sanitizeSessionName, SessionStore, Tmux, type TmuxSession } from './tmux.ts'
import { saveUpload } from './upload.ts'

/** Ce que voit l'écran. */
export type TermSession = TmuxSession & {
  /** Le shell attend une commande (rien ne tourne au premier plan). */
  idle: boolean
  /** Les dernières lignes visibles (seulement quand quelqu'un regarde). */
  tail: string[]
  /** Ouverte par Orbite (notée dans sessions.json, recréée au démarrage, peut être fermée d'ici). */
  orbite: boolean
  /** Masquée dans « En cours » (config hide), p. ex. une session que le bloc Claude montre déjà. */
  hidden: boolean
}

/** Le strict nécessaire d'un pty (node-pty). */
export type PtyLike = {
  onData(cb: (d: string) => void): unknown
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): unknown
  write(d: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
}
export type SpawnPty = (
  file: string,
  args: string[],
  opts: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> },
) => PtyLike

export type TerminalDeps = { spawn?: SpawnPty; home?: string }

const CLOSE_GONE = 4404

let ptyModule: Promise<SpawnPty> | null = null
/** node-pty n'est chargé qu'à la première ouverture : le reste du bloc marche même s'il manque (ex. sur le Mac). */
function loadPty(): Promise<SpawnPty> {
  ptyModule ??= import('@homebridge/node-pty-prebuilt-multiarch').then((m: any) => {
    const spawn = (m.spawn ?? m.default?.spawn) as SpawnPty | undefined
    if (typeof spawn !== 'function') throw new Error('node-pty introuvable')
    return spawn
  })
  return ptyModule
}

const clamp = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt
}

/** Un nom tel que tmux le connaît : jamais d'option (-…), ni de séparateur (:), ni de saut de ligne. */
export const validTarget = (name: string) => name.length > 0 && name.length <= 80 && !name.startsWith('-') && !/[:\n\r\t]/.test(name)

function ptyEnv(): Record<string, string> {
  const env = cleanTmuxEnv()
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  return env
}

export function register(ctx: BlocContext) {
  return registerTerminal(ctx)
}

export async function registerTerminal(ctx: BlocContext, deps: TerminalDeps = {}) {
  const cfg = ctx.blocConfig
  const home = deps.home ?? homedir()
  const tmux = new Tmux(ctx.run, typeof cfg.tmuxSocket === 'string' ? cfg.tmuxSocket : undefined, {
    scope: typeof cfg.scope === 'boolean' ? cfg.scope : process.platform === 'linux',
    env: cleanTmuxEnv(),
  })
  const configDir = dirname(process.env.ORBITE_CONFIG ?? join(homedir(), '.config/orbite/config.json'))
  const store = new SessionStore(typeof cfg.sessionsFile === 'string' ? cfg.sessionsFile : join(configDir, 'sessions.json'))
  const hide = new Set(Array.isArray(cfg.hide) ? cfg.hide.map(String) : [])
  const interval = clamp(cfg.intervalle, 200, 60_000, 2000)

  let current: TermSession[] = []
  let seen = new Set<string>()
  let tails = new Map<string, string[]>()
  let failing = false

  const refresh = async (): Promise<TermSession[]> => {
    let list: TmuxSession[]
    try {
      list = await tmux.listSessions()
      if (failing) ctx.log('tmux répond de nouveau')
      failing = false
    } catch (err) {
      if (!failing) ctx.log(`tmux ne répond pas : ${(err as Error).message}`)
      failing = true
      return current
    }
    const names = new Set(list.map((s) => s.name))
    // Une session d'Orbite fermée pendant qu'Orbite tourne (exit, kill) est oubliée : on ne la recréera pas.
    for (const rec of store.list()) if (seen.has(rec.name) && !names.has(rec.name)) store.remove(rec.name)
    seen = names
    if (ctx.hub.watched('terminal:sessions') > 0) {
      const next = new Map<string, string[]>()
      await Promise.all(list.map(async (s) => next.set(s.name, await tmux.capture(s.name, 3).catch(() => []))))
      tails = next
    }
    current = list.map((s) => ({
      ...s,
      idle: isIdleShell(s.command),
      tail: tails.get(s.name) ?? [],
      orbite: store.has(s.name),
      hidden: hide.has(s.name),
    }))
    ctx.hub.publish('terminal:sessions', current)
    return current
  }

  let busy: Promise<TermSession[]> | null = null
  const poll = () => (busy ??= refresh().finally(() => (busy = null)))
  /** Après un changement : attend le sondage en cours, puis en relance un qui voit le changement. */
  const fresh = async () => {
    await busy?.catch(() => {})
    return poll()
  }

  const resolveCwd = (raw: unknown): string => {
    const s = String(raw ?? '').trim()
    if (!s || s === '~') return home
    const p = s.startsWith('~/') ? join(home, s.slice(2)) : s
    if (!isAbsolute(p)) throw new Error(`Donne un chemin complet (ex. /docker/crm ou ~/projets), pas « ${s} ».`)
    const abs = resolve(p)
    if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`Dossier introuvable : ${abs}`)
    return abs
  }

  /** Un nom libre tiré du dossier : claude-crm, claude-crm-2… (« claude » dans le dossier personnel). */
  const claudeName = async (cwd: string): Promise<string> => {
    const base = (cwd !== home && sanitizeSessionName(`claude-${basename(cwd)}`)) || 'claude'
    const taken = new Set((await tmux.listSessions()).map((s) => s.name))
    let name = base
    for (let i = 2; taken.has(name); i++) name = `${base}-${i}`
    return name
  }

  // Démarrage : window-size latest, puis on recrée les sessions d'Orbite qui manquent (après un redémarrage du serveur).
  try {
    await tmux.windowSizeLatest()
    const have = new Set((await tmux.listSessions()).map((s) => s.name))
    let made = 0
    for (const rec of store.list()) {
      if (have.has(rec.name)) continue
      const cwd = existsSync(rec.cwd) ? rec.cwd : home
      try {
        await tmux.createSession(rec.name, cwd)
        if (rec.claude) await tmux.startClaude(rec.name, rec.args)
        made++
      } catch (err) {
        ctx.log(`impossible de recréer ${rec.name} : ${(err as Error).message}`)
      }
    }
    if (made) {
      ctx.log(`${made} session(s) recréée(s)`)
      await tmux.windowSizeLatest()
    }
  } catch (err) {
    ctx.log(`tmux au démarrage : ${(err as Error).message}`)
  }
  await poll()

  ctx.hub.provide('terminal:sessions', async () => (await poll(), current))
  const timer = setInterval(() => void poll(), interval)
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))

  const create = async (data: { name?: unknown; cwd?: unknown; claude?: unknown } | undefined, args: string[] = [], premier?: string) => {
    const claude = data?.claude === true
    const asked = String(data?.name ?? '').trim()
    const given = sanitizeSessionName(asked)
    if (!given && (asked || !claude)) throw new Error('Nom invalide')
    const cwd = resolveCwd(data?.cwd)
    const name = given || (await claudeName(cwd))
    if (await tmux.hasSession(name)) return { name, existing: true }
    await tmux.createSession(name, cwd)
    store.add({ name, cwd, ...(claude && { claude: true as const }), ...(args.length > 0 && { args }) })
    seen.add(name)
    if (claude) await tmux.startClaude(name, premier ? [...args, premier] : args)
    await tmux.windowSizeLatest()
    await fresh()
    return { name }
  }
  const close = async (name: string) => {
    if (await tmux.hasSession(name)) await tmux.killSession(name)
    store.remove(name)
    await fresh()
    return { name }
  }
  // Les options de Claude ne viennent jamais de l'écran : seulement d'un autre bloc du serveur (projets).
  ctx.hub.onAction('terminal', 'create', (data) => create(data))

  ctx.hub.onAction('terminal', 'kill', async (data: { name?: unknown } | undefined) => {
    const name = String(data?.name ?? '')
    if (!store.has(name)) throw new Error(`Orbite ne ferme que les sessions qu'il a ouvertes. Ferme « ${name} » dans son terminal.`)
    return close(name)
  })

  const onOpen = (q: OpenRequest) => void create({ name: q.name, cwd: q.cwd, claude: true }, q.args, q.premier).then(q.done, q.fail)
  const onClose = (q: CloseRequest) => void close(q.name).then(q.done, q.fail)
  ctx.events.on('terminal:ouvrir', onOpen)
  ctx.events.on('terminal:fermer', onClose)
  ctx.app.addHook('onClose', async () => {
    ctx.events.off('terminal:ouvrir', onOpen)
    ctx.events.off('terminal:fermer', onClose)
  })

  // Envoyer un fichier ou une photo (iPhone) dans le dossier courant du terminal. Un contexte Fastify à part :
  // le corps binaire n'est accepté que sur cette route.
  const envoiMax = clamp(cfg.envoiMo, 1, 2048, 100) * 1024 * 1024
  await ctx.app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: envoiMax }, (_req, body, done) => done(null, body))
    scope.post<{ Querystring: { session?: string; name?: string } }>('/api/b/terminal/upload', { bodyLimit: envoiMax }, async (req, reply) => {
      const session = String(req.query.session ?? '')
      if (!validTarget(session) || !(await tmux.hasSession(session))) return reply.code(404).send({ error: 'Session introuvable' })
      if (!Buffer.isBuffer(req.body)) return reply.code(415).send({ error: 'Envoie le fichier en application/octet-stream' })
      const dir = await tmux.currentPath(session)
      if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) return reply.code(409).send({ error: 'Dossier courant introuvable' })
      try {
        const path = await saveUpload(dir, String(req.query.name ?? ''), req.body)
        ctx.log(`fichier reçu dans ${session} : ${path}`)
        return { path }
      } catch (err) {
        return reply.code(500).send({ error: (err as Error).message })
      }
    })
  })

  ctx.app.get<{ Params: { name: string }; Querystring: { cols?: string; rows?: string } }>(
    '/b/terminal/term/:name',
    { websocket: true },
    (socket, req) => {
      const name = String(req.params.name ?? '')
      let cols = clamp(req.query.cols, 2, 500, 80)
      let rows = clamp(req.query.rows, 2, 300, 24)
      let pty: PtyLike | null = null
      let closed = false
      const pending: string[] = []

      const onInput = (data: Buffer, isBinary: boolean) => {
        if (isBinary) {
          const s = data.toString('utf8')
          if (pty) pty.write(s)
          else if (pending.length < 256) pending.push(s)
          return
        }
        try {
          const m = JSON.parse(data.toString('utf8')) as { type?: string; cols?: unknown; rows?: unknown }
          if (m.type === 'ping') {
            if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'pong' }))
          } else if (m.type === 'resize') {
            cols = clamp(m.cols, 2, 500, cols)
            rows = clamp(m.rows, 2, 300, rows)
            pty?.resize(cols, rows)
          }
        } catch {
          /* trame texte illisible : ignorée */
        }
      }
      // Les écouteurs sont posés tout de suite : rien n'est perdu pendant qu'on vérifie la session.
      socket.on('message', onInput)
      const beat = setInterval(() => socket.readyState === 1 && socket.ping(), 25_000)
      beat.unref()
      socket.on('close', () => {
        closed = true
        clearInterval(beat)
        pty?.kill()
        pty = null
      })

      void (async () => {
        if (!validTarget(name) || !(await tmux.hasSession(name))) {
          if (!closed) socket.close(CLOSE_GONE, 'Session introuvable')
          return
        }
        const spawn = deps.spawn ?? (await loadPty())
        if (closed) return
        const p = spawn('tmux', ['-u', ...tmux.args('attach-session', '-t', `=${name}`)], {
          name: 'xterm-256color',
          cols,
          rows,
          cwd: home,
          env: ptyEnv(),
        })
        pty = p
        p.onData((d) => {
          if (socket.readyState === 1) socket.send(Buffer.from(d, 'utf8'))
        })
        p.onExit(async () => {
          if (pty === p) pty = null
          if (closed) return
          // tmux attach s'est terminé : session fermée (4404) ou client détaché (le navigateur se rebranchera).
          const still = await tmux.hasSession(name).catch(() => false)
          if (!closed) socket.close(still ? 1000 : CLOSE_GONE, still ? 'Détaché' : 'Session terminée')
        })
        for (const s of pending.splice(0)) p.write(s)
      })().catch((err) => {
        ctx.log(`terminal ${name} : ${(err as Error).message}`)
        if (!closed) socket.close(1011, 'Terminal indisponible')
      })
    },
  )
}
