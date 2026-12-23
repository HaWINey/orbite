import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { uptime } from 'node:os'
import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import { Atoi } from './atoi.ts'
import { checkOrigin, checkTailscale, REFUS } from './auth.ts'
import { loadBlocs } from './blocs.ts'
import type { OrbiteConfig } from './config.ts'
import { Hub } from './hub.ts'
import { Maison } from './maison.ts'
import { makeRun } from './run.ts'
import { VeilleAtoi } from './veille.ts'
import type { BlocStatus, Notice, Run } from './types.ts'

export type Orbite = {
  hub: Hub
  atoi: Atoi
  events: EventEmitter
  blocs: BlocStatus[]
  notify(n: Notice): void
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Le compte Tailscale de la requête (ou « dev »). */
    orbiteUser: string
  }
  interface FastifyInstance {
    orbite: Orbite
  }
}

export type BuildOptions = { run?: Run; log?: (bloc: string, msg: string) => void }

/** Les chemins qui ne sont jamais l'interface (et jamais mis en cache par le Service Worker). */
export const API_PREFIXES = ['/api/', '/ws', '/b/']

export async function buildApp(cfg: OrbiteConfig, opts: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, trustProxy: false })
  const log = opts.log ?? ((bloc: string, msg: string) => console.log(`[${bloc}] ${msg}`))
  app.decorateRequest('orbiteUser', '')

  // Ruling 1 : WebSocket et contrôle d'accès AVANT toute route, y compris celles des blocs.
  await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } })
  app.addHook('onRequest', async (req, reply) => {
    const who = checkTailscale(req.headers, cfg)
    if (!who.ok || !checkOrigin(req.headers, cfg)) {
      return reply.code(403).type('text/plain; charset=utf-8').send(REFUS)
    }
    req.orbiteUser = who.user
  })

  const hub = new Hub((err, where) => log('cœur', `hub (${where}) : ${err instanceof Error ? err.message : String(err)}`))
  const events = new EventEmitter()
  events.setMaxListeners(100)
  const notify = (n: Notice) => void events.emit('notify', n)
  // Chaque NOUVEL élément ask ou fault sonne une fois (le bloc notifications l'envoie en Web Push).
  const veille = new VeilleAtoi(join(cfg.dataDir, 'core', 'atoi-vus.json'), notify)
  const atoi = new Atoi((list) => {
    hub.publish('core:atoi', list)
    try {
      veille.update(list)
    } catch (err) {
      log('cœur', `veille « À toi » : ${err instanceof Error ? err.message : String(err)}`)
    }
  }, Date.now, join(cfg.dataDir, 'core', 'atoi-caches.json'))
  const orbite: Orbite = { hub, atoi, events, blocs: [], notify }
  app.decorate('orbite', orbite)

  // Le hub : un WebSocket par appareil. Un ping toutes les 25 s garde le lien ouvert à travers tailscale serve.
  app.get('/ws', { websocket: true }, (socket, req) => {
    hub.attach(socket, req.orbiteUser)
    const beat = setInterval(() => socket.readyState === 1 && socket.ping(), 25_000)
    socket.on('close', () => clearInterval(beat))
  })
  hub.provide('core:blocs', () => orbite.blocs)
  hub.provide('core:atoi', () => atoi.list())
  hub.onAction('core', 'cacher', (data) => atoi.cacher(data?.id))
  hub.provide('core:host', () => ({
    name: cfg.serverName,
    user: cfg.userName ?? '',
    bootAt: Math.round((Date.now() - uptime() * 1000) / 60_000) * 60_000,
    dev: cfg.dev,
  }))
  const maison = new Maison(join(cfg.dataDir, 'core', 'maison.json'), (e) => hub.publish('core:maison', e))
  hub.provide('core:maison', () => maison.lire())
  hub.onAction('core', 'maison', (data) => maison.regler(data))
  app.get('/api/blocs', async () => orbite.blocs)

  // Les blocs, après l'accès et le WebSocket (Ruling 1).
  orbite.blocs = await loadBlocs(cfg.blocsDir, { hub, app, config: cfg, atoi, events, run: opts.run ?? makeRun(), log })
  hub.publish('core:blocs', orbite.blocs)

  await serveWeb(app, cfg)
  return app
}

async function serveWeb(app: FastifyInstance, cfg: OrbiteConfig) {
  const hasWeb = existsSync(join(cfg.webDir, 'index.html'))
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: cfg.webDir,
      // wildcard : le dossier est relu à chaque requête, donc un `npm run build` sans redémarrer sert les nouveaux fichiers.
      wildcard: true,
      index: false,
      cacheControl: false, // nos en-têtes à nous (setHeaders), pas ceux de send
      setHeaders(res, path) {
        // index.html et le Service Worker se revalident toujours ; les fichiers hachés sont immuables.
        if (/\/assets\//.test(path)) res.setHeader('cache-control', 'public, max-age=31536000, immutable')
        else res.setHeader('cache-control', 'no-cache')
      },
    })
  }
  if (hasWeb) {
    app.get('/', (_req, reply) => reply.header('cache-control', 'no-cache').sendFile('index.html'))
  }
  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0]
    // Un fichier (nom avec extension) absent reste un 404 : jamais index.html à la place d'un script (page blanche).
    const isFile = /\.[a-z0-9]+$/i.test(path.split('/').pop() ?? '')
    if (req.method !== 'GET' || API_PREFIXES.some((p) => path.startsWith(p)) || !hasWeb || isFile) {
      return reply.code(404).type('text/plain; charset=utf-8').send(hasWeb ? 'Introuvable.' : 'Interface non construite (npm run build).')
    }
    reply.header('cache-control', 'no-cache')
    return reply.sendFile('index.html')
  })
}
