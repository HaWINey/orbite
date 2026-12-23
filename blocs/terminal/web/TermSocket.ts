/**
 * Le WebSocket binaire d'un terminal, qui se rebranche tout seul.
 *
 * Règle d'or (Review Focus 1) : une frappe tapée pendant une coupure est JETÉE, jamais mise en file.
 * Rejouer des touches tapées dans le vide (ex. « rm », Entrée) sur un écran qu'on ne voit plus serait dangereux.
 * Au retour, tmux redessine l'écran tout seul, et on renvoie la dernière taille connue.
 *
 * Socket mort qui se dit encore OPEN (iPhone qui dort, réseau qui change) : comme le hub (Link.probe), on envoie
 * une trame texte {"type":"ping"} toutes les 20 s (réponse attendue en 10 s) et tout de suite au réveil
 * (réponse attendue en 4 s). Le serveur répond {"type":"pong"} ; tout octet reçu compte aussi comme une réponse.
 * Sans réponse, le socket est fermé et oublié : les frappes suivantes sont jetées et on se rebranche.
 */
export type TermStatus = 'online' | 'reconnecting' | 'gone'

export const CLOSE_GONE = 4404
const DELAYS = [250, 500, 1000, 2000, 4000]
const PING_MS = 20_000
const PONG_MS = 10_000
const WAKE_PONG_MS = 4_000

export function termUrl(name: string, cols: number, rows: number, loc: { protocol: string; host: string } = location): string {
  const proto = loc.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${loc.host}/b/terminal/term/${encodeURIComponent(name)}?cols=${cols}&rows=${rows}`
}

export class TermSocket {
  private ws: WebSocket | null = null
  private dataCbs = new Set<(b: Uint8Array) => void>()
  private statusCbs = new Set<(s: TermStatus) => void>()
  private size: { cols: number; rows: number } | null = null
  private attempt = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private ended = false
  private enc = new TextEncoder()
  private beat: ReturnType<typeof setInterval> | null = null
  private pong: ReturnType<typeof setTimeout> | null = null
  status: TermStatus = 'reconnecting'

  constructor(
    private url: string,
    private WS: typeof WebSocket = WebSocket,
  ) {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.wake)
      document.addEventListener('visibilitychange', this.wake)
    }
    this.connect()
  }

  onData(cb: (b: Uint8Array) => void): () => void {
    this.dataCbs.add(cb)
    return () => void this.dataCbs.delete(cb)
  }

  onStatus(cb: (s: TermStatus) => void): () => void {
    this.statusCbs.add(cb)
    return () => void this.statusCbs.delete(cb)
  }

  /** Envoie des frappes. Hors ligne : jetées (on ne rejoue jamais). Renvoie true si elles sont parties. */
  send(data: string): boolean {
    const ws = this.ws
    if (!ws || ws.readyState !== 1 || !data) return false
    ws.send(this.enc.encode(data))
    return true
  }

  /** Octets bruts (souris à l'ancienne de xterm : un caractère = un octet). Hors ligne : jetés. */
  sendBinary(data: string): boolean {
    const ws = this.ws
    if (!ws || ws.readyState !== 1 || !data) return false
    const b = new Uint8Array(data.length)
    for (let i = 0; i < data.length; i++) b[i] = data.charCodeAt(i) & 255
    ws.send(b)
    return true
  }

  resize(cols: number, rows: number): void {
    this.size = { cols, rows }
    this.sendSize()
  }

  close(): void {
    this.ended = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.stopBeat()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.wake)
      document.removeEventListener('visibilitychange', this.wake)
    }
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onclose = null
      ws.onmessage = null
      try {
        ws.close()
      } catch {
        /* déjà fermé */
      }
    }
  }

  private sendSize() {
    const ws = this.ws
    if (this.size && ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'resize', ...this.size }))
  }

  private currentUrl(): string {
    if (!this.size) return this.url
    try {
      const u = new URL(this.url)
      u.searchParams.set('cols', String(this.size.cols))
      u.searchParams.set('rows', String(this.size.rows))
      return u.toString()
    } catch {
      return this.url
    }
  }

  private setStatus(s: TermStatus) {
    if (this.status === s) return
    this.status = s
    this.statusCbs.forEach((cb) => cb(s))
  }

  private connect() {
    if (this.ended) return
    this.timer = null
    let ws: WebSocket
    try {
      ws = new this.WS(this.currentUrl())
    } catch {
      this.schedule()
      return
    }
    this.ws = ws
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.attempt = 0
      this.setStatus('online')
      this.sendSize()
      this.startBeat(ws)
    }
    ws.onmessage = (e: MessageEvent | { data: unknown }) => {
      if (this.ws !== ws) return
      // Toute trame (octets ou pong) prouve que le lien vit.
      if (this.pong) clearTimeout(this.pong)
      this.pong = null
      const d = e.data
      // Le serveur n'envoie que du binaire ; une trame texte n'est pas une sortie de terminal.
      if (d instanceof ArrayBuffer || Object.prototype.toString.call(d) === '[object ArrayBuffer]') {
        const b = new Uint8Array(d as ArrayBuffer)
        this.dataCbs.forEach((cb) => cb(b))
      }
    }
    ws.onerror = () => {}
    ws.onclose = (e: CloseEvent | { code: number }) => {
      if (this.ws !== ws) return
      this.ws = null
      this.stopBeat()
      if (this.ended) return
      if (e.code === CLOSE_GONE) {
        this.ended = true
        this.setStatus('gone')
        return
      }
      this.setStatus('reconnecting')
      this.schedule()
    }
  }

  private schedule() {
    if (this.ended || this.timer) return
    const delay = DELAYS[Math.min(this.attempt, DELAYS.length - 1)]
    this.attempt++
    this.timer = setTimeout(() => this.connect(), delay)
  }

  private ping(ws: WebSocket, wait: number) {
    if (this.ws !== ws || ws.readyState !== 1) return
    try {
      ws.send(JSON.stringify({ type: 'ping' }))
    } catch {
      return this.dead(ws)
    }
    if (!this.pong) this.pong = setTimeout(() => this.dead(ws), wait)
  }

  private startBeat(ws: WebSocket) {
    this.stopBeat()
    this.beat = setInterval(() => this.ping(ws, PONG_MS), PING_MS)
  }

  private stopBeat() {
    if (this.beat) clearInterval(this.beat)
    if (this.pong) clearTimeout(this.pong)
    this.beat = null
    this.pong = null
  }

  /** Un socket mort peut mettre des minutes à signaler sa fermeture : on l'oublie tout de suite et on se rebranche. */
  private dead(ws: WebSocket) {
    if (this.ws !== ws) return
    this.ws = null
    this.stopBeat()
    ws.onclose = null
    ws.onmessage = null
    try {
      ws.close()
    } catch {
      /* déjà fermé */
    }
    if (this.ended) return
    this.setStatus('reconnecting')
    this.schedule()
  }

  /** Retour du réseau ou de la page : on n'attend pas la prochaine tentative ; un socket « ouvert » est vérifié. */
  private wake = () => {
    if (this.ended || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
    const ws = this.ws
    if (ws) {
      if (ws.readyState === 1) {
        // Au réveil, le délai repart à 4 s, même si un ping était déjà en vol.
        if (this.pong) clearTimeout(this.pong)
        this.pong = null
        this.ping(ws, WAKE_PONG_MS)
      }
      return
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.attempt = 0
    this.connect()
  }
}
