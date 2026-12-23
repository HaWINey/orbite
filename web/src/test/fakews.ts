/** Un faux WebSocket de navigateur, piloté par le test. */
export class FakeWS {
  static all: FakeWS[] = []
  static last() {
    return FakeWS.all[FakeWS.all.length - 1]
  }
  static reset() {
    FakeWS.all = []
  }
  readyState = 0
  sent: any[] = []
  onopen: (() => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    FakeWS.all.push(this)
  }
  send(data: string) {
    if (this.readyState !== 1) throw new Error('pas ouvert')
    this.sent.push(JSON.parse(data))
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1000 })
  }
  // côté test
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  server(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
  drop() {
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}
