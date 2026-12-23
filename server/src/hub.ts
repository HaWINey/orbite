import type { ActionFn, Snapshot } from './types.ts'

/** Ce dont le hub a besoin d'un WebSocket (celui de `ws`, ou un faux dans les tests). */
export interface HubSocket {
  send(data: string): void
  on(event: 'message', fn: (raw: unknown) => void): unknown
  on(event: 'close', fn: () => void): unknown
  readyState?: number
  ping?(): void
}

type Client = { user: string; topics: Set<string> }
type ClientMsg =
  | { t: 'sub'; topic: string }
  | { t: 'unsub'; topic: string }
  | { t: 'act'; id: number; topic: string; action: string; data?: unknown }
  | { t: 'ping' }

const OPEN = 1
/** Un préfixe couvre un sujet seulement à la limite du « : » : 'ex' couvre 'ex' et 'ex:…', jamais 'exemple:…'. */
export const covers = (prefix: string, topic: string): boolean =>
  topic === prefix || topic.startsWith(prefix.endsWith(':') ? prefix : prefix + ':')
const longest = <T extends { prefix: string }>(list: T[], topic: string, extra: (x: T) => boolean = () => true) =>
  list.filter((x) => covers(x.prefix, topic) && extra(x)).sort((a, b) => b.prefix.length - a.prefix.length)[0]

/**
 * Le hub en direct : un seul WebSocket par appareil, des sujets multiplexés.
 * client → {t:'sub',topic} · {t:'unsub',topic} · {t:'act',id,topic,action,data} · {t:'ping'}
 * serveur → {t:'msg',topic,data} (le premier après sub est l'instantané) · {t:'res',id,ok,data|error} · {t:'pong'}
 */
export class Hub {
  private last = new Map<string, string>()
  private providers: Array<{ prefix: string; fn: Snapshot }> = []
  private actions: Array<{ prefix: string; action: string; fn: ActionFn }> = []
  private clients = new Map<HubSocket, Client>()

  constructor(private onError: (err: unknown, where: string) => void = () => {}) {}

  /** N'envoie qu'aux abonnés du sujet exact, et seulement si la donnée a changé. */
  publish(topic: string, data: unknown): void {
    this.publishJson(topic, JSON.stringify(data ?? null))
  }

  private publishJson(topic: string, json: string): void {
    if (this.last.get(topic) === json) return
    this.last.set(topic, json)
    const frame = `{"t":"msg","topic":${JSON.stringify(topic)},"data":${json}}`
    for (const [socket, c] of this.clients) if (c.topics.has(topic)) this.send(socket, frame)
  }

  provide(prefix: string, snapshot: Snapshot): void {
    this.providers.push({ prefix, fn: snapshot })
  }

  onAction(prefix: string, action: string, fn: ActionFn): void {
    this.actions.push({ prefix, action, fn })
  }

  /** Retire les fournisseurs, actions et valeurs d'un préfixe (bloc en erreur). */
  drop(prefix: string): void {
    const mine = (p: string) => p === prefix || p.startsWith(prefix + ':')
    this.providers = this.providers.filter((p) => !mine(p.prefix))
    this.actions = this.actions.filter((a) => !mine(a.prefix))
    for (const t of [...this.last.keys()]) if (mine(t)) this.last.delete(t)
  }

  watched(prefix: string): number {
    let n = 0
    for (const c of this.clients.values()) for (const t of c.topics) if (covers(prefix, t)) n++
    return n
  }

  get size(): number {
    return this.clients.size
  }

  attach(socket: HubSocket, user: string): void {
    const client: Client = { user, topics: new Set() }
    this.clients.set(socket, client)
    socket.on('message', (raw) => {
      let msg: ClientMsg
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      void this.handle(socket, client, msg)
    })
    socket.on('close', () => this.clients.delete(socket))
  }

  private async handle(socket: HubSocket, client: Client, msg: ClientMsg) {
    if (!msg || typeof msg !== 'object') return
    if (msg.t === 'ping') return this.send(socket, '{"t":"pong"}')
    if (msg.t === 'unsub' && typeof msg.topic === 'string') return void client.topics.delete(msg.topic)
    if (msg.t === 'sub' && typeof msg.topic === 'string') {
      client.topics.add(msg.topic)
      const json = await this.snapshot(msg.topic)
      if (json === undefined) return
      // Valeur fraîche différente de la dernière publiée : tous les abonnés la reçoivent (le nouveau compris),
      // sinon un abonné déjà branché resterait sur l'ancienne valeur pour toujours.
      if (json !== this.last.get(msg.topic)) return this.publishJson(msg.topic, json)
      if (client.topics.has(msg.topic) && this.clients.has(socket)) {
        this.send(socket, `{"t":"msg","topic":${JSON.stringify(msg.topic)},"data":${json}}`)
      }
      return
    }
    if (msg.t === 'act' && typeof msg.topic === 'string' && typeof msg.action === 'string') {
      const h = longest(this.actions, msg.topic, (a) => a.action === msg.action)
      if (!h) return this.reply(socket, { t: 'res', id: msg.id, ok: false, error: 'action inconnue' })
      try {
        const data = await h.fn(msg.data, msg.topic, client.user)
        this.reply(socket, { t: 'res', id: msg.id, ok: true, data: data ?? null })
      } catch (err) {
        this.reply(socket, { t: 'res', id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  /** Le JSON du fournisseur (sans toucher à `last`), sinon la dernière valeur publiée. */
  private async snapshot(topic: string): Promise<string | undefined> {
    const p = longest(this.providers, topic)
    if (p) {
      try {
        const data = await p.fn(topic)
        if (data !== undefined) return JSON.stringify(data)
      } catch (err) {
        this.onError(err, `instantané ${topic}`)
      }
    }
    return this.last.get(topic)
  }

  private reply(socket: HubSocket, msg: unknown) {
    this.send(socket, JSON.stringify(msg))
  }

  private send(socket: HubSocket, frame: string) {
    if (socket.readyState !== undefined && socket.readyState !== OPEN) return
    try {
      socket.send(frame)
    } catch (err) {
      this.onError(err, 'envoi')
    }
  }
}
