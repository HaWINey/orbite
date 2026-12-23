/**
 * Aides pour tester un bloc serveur sans démarrer Orbite (voir docs/BLOCS.md).
 *
 *   const t = makeTestContext('exemple', { blocConfig: { intervalle: 10 } })   // { websocket: true } : routes WebSocket
 *   await t.ready
 *   await register(t.ctx)
 *   const c = t.client()
 *   c.sub('exemple:compteur')
 *   await c.act('exemple', 'reset')
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import fastifyWebsocket from '@fastify/websocket'
import { Atoi } from './atoi.ts'
import { makeContext } from './blocs.ts'
import type { BlocSettings, OrbiteConfig } from './config.ts'
import { Hub } from './hub.ts'
import type { AToiEntry, BlocContext, Notice, Run } from './types.ts'

/** Un faux WebSocket : on lit ce que le hub envoie, on simule ce que le client envoie. */
export class FakeSocket extends EventEmitter {
  sent: any[] = []
  readyState = 1
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  client(msg: unknown) {
    this.emit('message', Buffer.from(JSON.stringify(msg)))
  }
  close() {
    this.readyState = 3
    this.emit('close')
  }
  msgs(topic?: string) {
    return this.sent.filter((m) => m.t === 'msg' && (topic === undefined || m.topic === topic))
  }
}

export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

export type TestContext = {
  ctx: BlocContext
  hub: Hub
  app: FastifyInstance
  config: OrbiteConfig
  /** Les éléments « À toi » publiés par le bloc. */
  atoi: () => AToiEntry[]
  /** Les notifications émises par le bloc (ctx.notify). */
  notices: Notice[]
  client(user?: string): TestClient
  close(): Promise<void>
  /** À attendre avant register(ctx) quand `websocket: true` (le greffon doit être chargé avant les routes). */
  ready: Promise<void>
}

export type TestClient = {
  socket: FakeSocket
  sub(topic: string): void
  /** La dernière valeur reçue pour ce sujet. */
  value<T = any>(topic: string): T | undefined
  act<T = any>(topic: string, action: string, data?: unknown): Promise<T>
}

const refuseRun: Run = async (cmd) => {
  throw new Error(`run(${cmd}) n'est pas simulé dans ce test : passe { run } à makeTestContext.`)
}

export function makeTestContext(
  name: string,
  opts: {
    blocConfig?: BlocSettings
    run?: Run
    config?: Partial<OrbiteConfig>
    /** Enregistre @fastify/websocket, comme le vrai cœur : `await t.ready` puis `register(t.ctx)`. */
    websocket?: boolean
    fetch?: typeof fetch
    now?: () => number
  } = {},
): TestContext {
  const tmp = mkdtempSync(join(tmpdir(), `orbite-test-${name}-`))
  const config: OrbiteConfig = {
    allowedUsers: ['test'],
    port: 0,
    dev: false,
    blocsDir: join(tmp, 'blocs'),
    webDir: join(tmp, 'web'),
    dataDir: join(tmp, 'data'),
    serverName: 'serveur-test',
    allowedOrigins: [],
    push: { subject: 'https://orbite.invalid' },
    ...opts.config,
    blocs: { ...opts.config?.blocs, [name]: opts.blocConfig ?? {} },
  }
  const hub = new Hub()
  const atoi = new Atoi((l) => hub.publish('core:atoi', l))
  const app = Fastify()
  const events = new EventEmitter()
  const notices: Notice[] = []
  events.on('notify', (n: Notice) => notices.push(n))
  const ready: Promise<void> = opts.websocket ? Promise.resolve(app.register(fastifyWebsocket)).then(() => undefined) : Promise.resolve()
  const ctx = makeContext(name, { hub, app, config, atoi, events, run: opts.run ?? refuseRun, log: () => {}, fetch: opts.fetch, now: opts.now })
  let nextId = 1
  return {
    ctx,
    hub,
    app,
    config,
    atoi: () => atoi.list(),
    notices,
    client(user = 'test') {
      const socket = new FakeSocket()
      hub.attach(socket, user)
      return {
        socket,
        sub: (topic) => socket.client({ t: 'sub', topic }),
        value: (topic) => socket.msgs(topic).at(-1)?.data,
        async act(topic, action, data) {
          const id = nextId++
          socket.client({ t: 'act', id, topic, action, data })
          for (let i = 0; i < 400; i++) {
            const res = socket.sent.find((m) => m.t === 'res' && m.id === id)
            if (res) {
              if (!res.ok) throw new Error(res.error)
              return res.data
            }
            await tick(5)
          }
          throw new Error(`pas de réponse à ${topic}/${action}`)
        },
      }
    },
    close: () => app.close(),
    ready,
  }
}
