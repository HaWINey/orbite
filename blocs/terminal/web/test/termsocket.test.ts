import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TermSocket, termUrl, type TermStatus } from '../TermSocket.ts'

/** Un faux WebSocket binaire, piloté par le test. */
class FakeTermWS {
  static all: FakeTermWS[] = []
  static last = () => FakeTermWS.all[FakeTermWS.all.length - 1]
  readyState = 0
  binaryType = 'blob'
  sent: Array<string | Uint8Array> = []
  onopen: (() => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    FakeTermWS.all.push(this)
  }
  send(d: string | Uint8Array) {
    if (this.readyState !== 1) throw new Error('pas ouvert')
    this.sent.push(d)
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1000 })
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  drop(code = 1006) {
    this.readyState = 3
    this.onclose?.({ code })
  }
  bytes = () => this.sent.filter((s): s is Uint8Array => typeof s !== 'string').map((b) => new TextDecoder().decode(b))
  texts = () => this.sent.filter((s): s is string => typeof s === 'string').map((s) => JSON.parse(s))
}

const WS = FakeTermWS as unknown as typeof WebSocket

beforeEach(() => {
  FakeTermWS.all = []
  vi.useFakeTimers()
})
// Chaque TermSocket écoute document/window : on les ferme tous, sinon un test réveille ceux des précédents.
const made: TermSocket[] = []
afterEach(() => {
  made.splice(0).forEach((s) => s.close())
  vi.useRealTimers()
})

function make() {
  const s = new TermSocket('ws://orbite/b/terminal/term/crm-dev?cols=80&rows=24', WS)
  made.push(s)
  const statuses: TermStatus[] = []
  const data: string[] = []
  s.onStatus((x) => statuses.push(x))
  s.onData((b) => data.push(new TextDecoder().decode(b)))
  return { s, statuses, data }
}

describe('TermSocket', () => {
  it('reçoit le binaire du terminal en arraybuffer', () => {
    const { data } = make()
    const ws = FakeTermWS.last()
    expect(ws.binaryType).toBe('arraybuffer')
    ws.open()
    ws.onmessage?.({ data: new TextEncoder().encode('salut').buffer })
    expect(data).toEqual(['salut'])
  })

  it('send en ligne : une trame binaire', () => {
    const { s } = make()
    FakeTermWS.last().open()
    s.send('a')
    expect(FakeTermWS.last().bytes()).toEqual(['a'])
  })

  it('pendant une coupure, la frappe est jetée et jamais rejouée au retour', () => {
    const { s, statuses } = make()
    FakeTermWS.last().open()
    FakeTermWS.last().drop()
    expect(statuses).toEqual(['online', 'reconnecting'])
    s.send('b')
    vi.advanceTimersByTime(10_000)
    const back = FakeTermWS.last()
    expect(FakeTermWS.all).toHaveLength(2)
    back.open()
    expect(statuses).toEqual(['online', 'reconnecting', 'online'])
    expect(back.bytes()).toEqual([])
    s.send('c')
    expect(back.bytes()).toEqual(['c'])
  })

  it('au retour, renvoie le dernier resize (et se rebranche à la bonne taille)', () => {
    const { s } = make()
    FakeTermWS.last().open()
    s.resize(100, 30)
    expect(FakeTermWS.last().texts()).toEqual([{ type: 'resize', cols: 100, rows: 30 }])
    FakeTermWS.last().drop()
    vi.advanceTimersByTime(10_000)
    const back = FakeTermWS.last()
    expect(back.url).toBe('ws://orbite/b/terminal/term/crm-dev?cols=100&rows=30')
    back.open()
    expect(back.texts()).toEqual([{ type: 'resize', cols: 100, rows: 30 }])
  })

  it('un resize pendant la coupure n’est pas perdu', () => {
    const { s } = make()
    FakeTermWS.last().open()
    FakeTermWS.last().drop()
    s.resize(50, 20)
    vi.advanceTimersByTime(10_000)
    FakeTermWS.last().open()
    expect(FakeTermWS.last().texts()).toEqual([{ type: 'resize', cols: 50, rows: 20 }])
  })

  it('une fermeture 4404 → gone, et plus aucune tentative', () => {
    const { statuses } = make()
    FakeTermWS.last().open()
    FakeTermWS.last().drop(4404)
    vi.advanceTimersByTime(60_000)
    expect(statuses).toEqual(['online', 'gone'])
    expect(FakeTermWS.all).toHaveLength(1)
  })

  it('les tentatives s’espacent, sans dépasser quelques secondes', () => {
    make()
    FakeTermWS.last().drop()
    vi.advanceTimersByTime(300)
    expect(FakeTermWS.all.length).toBe(2)
    for (let i = 0; i < 6; i++) {
      FakeTermWS.last().drop()
      vi.advanceTimersByTime(4000)
    }
    expect(FakeTermWS.all.length).toBe(8)
  })

  it('au réveil (page visible, réseau revenu), on retente tout de suite', () => {
    make()
    FakeTermWS.last().open()
    FakeTermWS.last().drop()
    expect(FakeTermWS.all).toHaveLength(1)
    window.dispatchEvent(new Event('online'))
    expect(FakeTermWS.all).toHaveLength(2)
  })

  it('socket mort qui reste OPEN : au réveil, ping ; sans réponse en 4 s → reconnecting, puis rebranché, frappes jetées', () => {
    const { s, statuses } = make()
    const dead = FakeTermWS.last()
    dead.open()
    // L'iPhone se réveille : le socket dit OPEN mais ne répondra plus jamais.
    document.dispatchEvent(new Event('visibilitychange'))
    expect(dead.texts()).toContainEqual({ type: 'ping' })
    expect(FakeTermWS.all).toHaveLength(1)
    vi.advanceTimersByTime(3_900)
    expect(statuses).toEqual(['online'])
    vi.advanceTimersByTime(200)
    expect(statuses).toEqual(['online', 'reconnecting'])
    // Frappe tapée pendant la coupure : jetée.
    expect(s.send('rm -rf x\r')).toBe(false)
    vi.advanceTimersByTime(10_000)
    const back = FakeTermWS.last()
    expect(back).not.toBe(dead)
    back.open()
    expect(statuses).toEqual(['online', 'reconnecting', 'online'])
    expect(back.bytes()).toEqual([])
    expect(dead.bytes()).toEqual([])
  })

  it('au réveil, un pong (ou des octets) garde le socket', () => {
    const { statuses } = make()
    const ws = FakeTermWS.last()
    ws.open()
    document.dispatchEvent(new Event('visibilitychange'))
    ws.onmessage?.({ data: JSON.stringify({ type: 'pong' }) })
    vi.advanceTimersByTime(10_000)
    expect(statuses).toEqual(['online'])
    expect(FakeTermWS.all).toHaveLength(1)
    document.dispatchEvent(new Event('visibilitychange'))
    ws.onmessage?.({ data: new TextEncoder().encode('x').buffer })
    vi.advanceTimersByTime(10_000)
    expect(statuses).toEqual(['online'])
  })

  it('ping toutes les 20 s ; sans réponse en 10 s, le socket est déclaré mort', () => {
    const { statuses } = make()
    const ws = FakeTermWS.last()
    ws.open()
    vi.advanceTimersByTime(20_000)
    expect(ws.texts().filter((t) => t.type === 'ping')).toHaveLength(1)
    ws.onmessage?.({ data: JSON.stringify({ type: 'pong' }) })
    vi.advanceTimersByTime(20_000)
    expect(ws.texts().filter((t) => t.type === 'ping')).toHaveLength(2)
    vi.advanceTimersByTime(9_900)
    expect(statuses).toEqual(['online'])
    vi.advanceTimersByTime(200)
    expect(statuses).toEqual(['online', 'reconnecting'])
  })

  it('close() ferme pour de bon', () => {
    const { s, statuses } = make()
    FakeTermWS.last().open()
    s.close()
    vi.advanceTimersByTime(60_000)
    expect(FakeTermWS.all).toHaveLength(1)
    expect(statuses).toEqual(['online'])
    s.send('x')
  })
})

describe('termUrl', () => {
  it('construit l’adresse wss du bloc, nom encodé', () => {
    expect(termUrl('crm dev', 80, 24, { protocol: 'https:', host: 'alex.ts.net:4443' })).toBe(
      'wss://alex.ts.net:4443/b/terminal/term/crm%20dev?cols=80&rows=24',
    )
    expect(termUrl('a', 1, 2, { protocol: 'http:', host: '127.0.0.1:7710' })).toBe('ws://127.0.0.1:7710/b/terminal/term/a?cols=1&rows=2')
  })
})
