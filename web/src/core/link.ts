/**
 * Le client du hub : un seul WebSocket, des sujets multiplexés, reconnexion automatique.
 * Reconnexion : 0,5 s, puis ×2 jusqu'à 5 s ; au retour, il se réabonne à tout. Les `act` en vol sont rejetés
 * (« déconnecté ») : on ne rejoue jamais une action à l'aveugle. Un ping toutes les 20 s détecte un lien mort
 * (iPhone qui dort, réseau qui change) et le rebranche ; au réveil (visibilitychange, online), un ping immédiat
 * avec 4 s pour répondre, au lieu d'attendre le prochain battement.
 */
export type LinkStatus = 'online' | 'reconnecting'

/** Ce que les composants utilisent (le vrai Link ou un FakeLink de test). */
export interface LinkLike {
  subscribe(topic: string, cb: (data: any) => void): () => void
  act<T = any>(topic: string, action: string, data?: unknown): Promise<T>
  onStatus(cb: (s: LinkStatus) => void): () => void
  peek(topic: string): any
  readonly status: LinkStatus
}

const PING_MS = 20_000
const PONG_MS = 10_000
/** Au réveil (iPhone qui sort de veille, réseau revenu) : un socket encore OPEN peut être mort. On le sonde vite. */
const WAKE_PONG_MS = 4_000

export class Link implements LinkLike {
  private ws: WebSocket | null = null
  private subs = new Map<string, Set<(d: any) => void>>()
  private last = new Map<string, any>()
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private statusCbs = new Set<(s: LinkStatus) => void>()
  private nextId = 1
  private delay = 500
  private retry: ReturnType<typeof setTimeout> | null = null
  private ping: ReturnType<typeof setInterval> | null = null
  private pong: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private _status: LinkStatus = 'reconnecting'

  constructor(
    private url: string,
    private WS: typeof WebSocket = WebSocket,
  ) {
    this.connect()
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.wake)
      document.addEventListener('visibilitychange', this.wake)
    }
  }

  get status(): LinkStatus {
    return this._status
  }

  subscribe(topic: string, cb: (data: any) => void): () => void {
    let set = this.subs.get(topic)
    if (!set) {
      set = new Set()
      this.subs.set(topic, set)
      this.send({ t: 'sub', topic })
    }
    set.add(cb)
    if (this.last.has(topic)) cb(this.last.get(topic))
    return () => {
      const s = this.subs.get(topic)
      if (!s) return
      s.delete(cb)
      if (s.size === 0) {
        this.subs.delete(topic)
        this.last.delete(topic)
        this.send({ t: 'unsub', topic })
      }
    }
  }

  peek(topic: string): any {
    return this.last.get(topic)
  }

  act<T = any>(topic: string, action: string, data?: unknown): Promise<T> {
    if (!this.isOpen()) return Promise.reject(new Error('déconnecté'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.send({ t: 'act', id, topic, action, data })
    })
  }

  onStatus(cb: (s: LinkStatus) => void): () => void {
    this.statusCbs.add(cb)
    return () => this.statusCbs.delete(cb)
  }

  /** Rebranche tout de suite (retour au premier plan, réseau revenu). */
  reconnectNow(): void {
    if (this.closed || this.ws) return
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.delay = 500
    this.connect()
  }

  close(): void {
    this.closed = true
    if (this.retry) clearTimeout(this.retry)
    this.stopBeat()
    const ws = this.ws
    this.ws = null
    ws?.close()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.wake)
      document.removeEventListener('visibilitychange', this.wake)
    }
  }

  private wake = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    const ws = this.ws
    if (ws && this.isOpen()) return this.probe(ws)
    this.reconnectNow()
  }

  /** Ping tout de suite ; sans réponse en 4 s, le lien est déclaré mort et rebranché. */
  private probe(ws: WebSocket) {
    this.send({ t: 'ping' })
    if (this.pong) clearTimeout(this.pong)
    this.pong = setTimeout(() => this.dead(ws), WAKE_PONG_MS)
  }

  /** Un socket mort peut mettre longtemps à signaler sa fermeture : on n'attend pas. */
  private dead(ws: WebSocket) {
    try {
      ws.close()
    } catch {
      /* déjà fermé */
    }
    this.lost(ws)
  }

  private isOpen() {
    return this.ws !== null && this.ws.readyState === 1
  }

  private send(msg: unknown) {
    if (this.isOpen()) this.ws!.send(JSON.stringify(msg))
  }

  private setStatus(s: LinkStatus) {
    if (s === this._status) return
    this._status = s
    this.statusCbs.forEach((cb) => cb(s))
  }

  private connect() {
    this.retry = null
    let ws: WebSocket
    try {
      ws = new this.WS(this.url)
    } catch {
      return this.schedule()
    }
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.delay = 500
      this.setStatus('online')
      for (const topic of this.subs.keys()) this.send({ t: 'sub', topic })
      this.startBeat(ws)
    }
    ws.onmessage = (e: MessageEvent) => {
      if (this.ws !== ws) return
      if (this.pong) clearTimeout(this.pong)
      this.pong = null
      let msg: any
      try {
        msg = JSON.parse(String(e.data))
      } catch {
        return
      }
      if (msg.t === 'msg') {
        this.last.set(msg.topic, msg.data)
        this.subs.get(msg.topic)?.forEach((cb) => cb(msg.data))
      } else if (msg.t === 'res') {
        const p = this.pending.get(msg.id)
        if (!p) return
        this.pending.delete(msg.id)
        if (msg.ok) p.resolve(msg.data)
        else p.reject(new Error(msg.error ?? 'erreur'))
      }
    }
    ws.onclose = () => this.lost(ws)
    ws.onerror = () => {}
  }

  /** Le lien est perdu : rejette les actions en vol et planifie le retour. */
  private lost(ws: WebSocket) {
    if (this.ws !== ws) return
    this.ws = null
    this.stopBeat()
    for (const p of this.pending.values()) p.reject(new Error('déconnecté'))
    this.pending.clear()
    this.setStatus('reconnecting')
    this.schedule()
  }

  private schedule() {
    if (this.closed || this.retry) return
    this.retry = setTimeout(() => this.connect(), this.delay)
    this.delay = Math.min(this.delay * 2, 5000)
  }

  private startBeat(ws: WebSocket) {
    this.stopBeat()
    this.ping = setInterval(() => {
      if (this.ws !== ws || !this.isOpen()) return
      this.send({ t: 'ping' })
      if (!this.pong) this.pong = setTimeout(() => this.dead(ws), PONG_MS)
    }, PING_MS)
  }

  private stopBeat() {
    if (this.ping) clearInterval(this.ping)
    if (this.pong) clearTimeout(this.pong)
    this.ping = null
    this.pong = null
  }
}

/** L'adresse du hub à partir de la page (wss sous https). */
export function hubUrl(loc: Location = location): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`
}
