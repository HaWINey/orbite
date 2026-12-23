/**
 * La vue en direct d'une session : WebSocket /b/claude/live/:session, reconnexion automatique (0,5 s → 5 s),
 * relance immédiate au réveil (iPhone qui sort de veille, réseau revenu).
 *
 * Un socket à moitié ouvert (iPhone qui dort, réseau qui change) peut se dire OPEN sans plus rien recevoir :
 * on envoie {t:'ping'} toutes les 20 s (réponse attendue en 10 s) et tout de suite au réveil (4 s). Le serveur
 * répond {t:'pong'} ; tout message reçu compte. Sans réponse, le socket est fermé et la vue se rebranche.
 */
import { useEffect, useReducer, useRef } from 'react'
import type { AgentInfo, EnAttente, FileChange, Item, LiveMsg, LiveState, SessionMeta } from '../server/types.ts'

export type LiveView = {
  status: 'connecting' | 'online' | 'absent' | 'reconnecting'
  meta?: SessionMeta
  items: Item[]
  state?: LiveState
  files: FileChange[]
  agents: AgentInfo[]
  /** Messages que Claude n'a pas encore lus. */
  attente: EnAttente[]
  /** L'agent regardé et sa conversation. */
  agent?: { id: string; items: Item[] }
  screen?: string
}

type SocketLike = {
  readyState: number
  send(data: string): void
  close(): void
  onopen: ((ev: any) => void) | null
  onmessage: ((ev: { data: any }) => void) | null
  onclose: ((ev: any) => void) | null
}
type SocketCtor = new (url: string) => SocketLike

let Socket: SocketCtor | null = null
/** Tests : remplace le WebSocket du navigateur. */
export function setLiveSocket(ctor: SocketCtor | null) {
  Socket = ctor
}

export function liveUrl(session: string, loc: Location = location): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/b/claude/live/${encodeURIComponent(session)}`
}

const PING_MS = 20_000
const PONG_MS = 10_000
const WAKE_PONG_MS = 4_000

export const EMPTY: LiveView = { status: 'connecting', items: [], files: [], agents: [], attente: [] }

type Action = LiveMsg | { t: 'open' } | { t: 'lost' } | { t: 'restart' }

function merge(old: Item[], news: Item[]): Item[] {
  const items = old.slice()
  const at = new Map(items.map((it, i) => [it.id, i]))
  for (const it of news) {
    const i = at.get(it.id)
    if (i === undefined) {
      at.set(it.id, items.length)
      items.push(it)
    } else items[i] = it
  }
  return items
}

export function reduce(v: LiveView, m: Action): LiveView {
  switch (m.t) {
    case 'restart':
      return EMPTY
    case 'open':
      return v.status === 'online' ? v : { ...v, status: v.meta ? 'online' : 'connecting' }
    case 'lost':
      return { ...v, status: 'reconnecting' }
    case 'absent':
      return { ...v, status: 'absent', state: { kind: 'absent', since: Date.now() } }
    case 'hello':
      return { ...v, status: 'online', meta: m.meta, items: m.items, state: m.state, files: m.files, agents: m.agents ?? [], attente: m.attente ?? [] }
    case 'items':
      return { ...v, items: merge(v.items, m.items) }
    case 'agents':
      return { ...v, agents: m.agents }
    case 'attente':
      return { ...v, attente: m.attente }
    case 'agent':
      if (m.all) return { ...v, agent: { id: m.id, items: m.items } }
      return v.agent?.id === m.id ? { ...v, agent: { id: m.id, items: merge(v.agent.items, m.items) } } : v
    case 'state':
      return { ...v, state: m.state }
    case 'meta':
      return { ...v, meta: m.meta }
    case 'files':
      return { ...v, files: m.files }
    case 'screen':
      return { ...v, screen: m.text }
    case 'pong':
      return v
  }
  return v
}

export function useLive(session: string, term: boolean, agent: string | null = null): LiveView {
  const [view, dispatch] = useReducer(reduce, EMPTY)
  const ws = useRef<SocketLike | null>(null)
  const termRef = useRef(term)
  termRef.current = term
  const agentRef = useRef(agent)
  agentRef.current = agent

  useEffect(() => {
    dispatch({ t: 'restart' })
    const Ctor: SocketCtor | undefined = Socket ?? (typeof WebSocket !== 'undefined' ? (WebSocket as unknown as SocketCtor) : undefined)
    if (!Ctor || !session) return
    let closed = false
    let delay = 500
    let retry: ReturnType<typeof setTimeout> | null = null
    let beat: ReturnType<typeof setInterval> | null = null
    let pong: ReturnType<typeof setTimeout> | null = null
    const stopBeat = () => {
      if (beat) clearInterval(beat)
      if (pong) clearTimeout(pong)
      beat = pong = null
    }
    const lost = (s: SocketLike) => {
      if (ws.current === s) ws.current = null
      stopBeat()
      if (closed) return
      dispatch({ t: 'lost' })
      if (retry) clearTimeout(retry)
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 5000)
    }
    /** Un socket mort peut mettre des minutes à se fermer : on l'oublie tout de suite. */
    const dead = (s: SocketLike) => {
      if (ws.current !== s) return
      s.onclose = null
      s.onmessage = null
      try {
        s.close()
      } catch {
        /* déjà fermé */
      }
      lost(s)
    }
    const ping = (s: SocketLike, wait: number) => {
      if (ws.current !== s || s.readyState !== 1) return
      try {
        s.send(JSON.stringify({ t: 'ping' }))
      } catch {
        return dead(s)
      }
      if (!pong) pong = setTimeout(() => dead(s), wait)
    }
    const connect = () => {
      retry = null
      const s = new Ctor(liveUrl(session))
      ws.current = s
      s.onopen = () => {
        if (ws.current !== s) return
        delay = 500
        dispatch({ t: 'open' })
        if (termRef.current) s.send(JSON.stringify({ t: 'mode', term: true }))
        if (agentRef.current) s.send(JSON.stringify({ t: 'agent', id: agentRef.current }))
        stopBeat()
        beat = setInterval(() => ping(s, PONG_MS), PING_MS)
      }
      s.onmessage = (ev) => {
        if (ws.current !== s) return
        if (pong) clearTimeout(pong)
        pong = null
        try {
          dispatch(JSON.parse(String(ev.data)) as LiveMsg)
        } catch {
          /* message abîmé : ignoré */
        }
      }
      s.onclose = () => lost(s)
    }
    const wake = () => {
      if (closed || document.visibilityState === 'hidden') return
      const s = ws.current
      if (s) {
        // « Ouvert » ne prouve rien après une veille : on vérifie, réponse attendue en 4 s.
        if (s.readyState === 1) {
          if (pong) clearTimeout(pong)
          pong = null
          ping(s, WAKE_PONG_MS)
        }
        return
      }
      if (retry) {
        clearTimeout(retry)
        delay = 500
        connect()
      }
    }
    connect()
    addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      closed = true
      if (retry) clearTimeout(retry)
      stopBeat()
      removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
      ws.current?.close()
      ws.current = null
    }
  }, [session])

  useEffect(() => {
    const s = ws.current
    if (s && s.readyState === 1) s.send(JSON.stringify({ t: 'mode', term }))
  }, [term])

  useEffect(() => {
    const s = ws.current
    if (s && s.readyState === 1) s.send(JSON.stringify({ t: 'agent', id: agent }))
  }, [agent])

  return view
}
