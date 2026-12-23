import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Link } from '../core/link.ts'
import { FakeWS } from './fakews.ts'

beforeEach(() => {
  FakeWS.reset()
  vi.useFakeTimers()
})
// Chaque Link écoute visibilitychange/online : on les ferme tous pour qu'ils ne se mêlent pas au test suivant.
const links: Link[] = []
afterEach(() => {
  links.splice(0).forEach((l) => l.close())
  vi.useRealTimers()
})

const mk = () => {
  const l = new Link('ws://x/ws', FakeWS as unknown as typeof WebSocket)
  links.push(l)
  return l
}

describe('Link', () => {
  it('subscribe envoie sub une seule fois par sujet et distribue les messages', () => {
    const link = mk()
    FakeWS.last().open()
    const a: any[] = []
    const b: any[] = []
    link.subscribe('x', (d) => a.push(d))
    link.subscribe('x', (d) => b.push(d))
    expect(FakeWS.last().sent).toEqual([{ t: 'sub', topic: 'x' }])
    FakeWS.last().server({ t: 'msg', topic: 'x', data: 1 })
    expect(a).toEqual([1])
    expect(b).toEqual([1])
    expect(link.peek('x')).toBe(1)
  })

  it('un nouvel abonné reçoit tout de suite la dernière valeur connue', () => {
    const link = mk()
    FakeWS.last().open()
    link.subscribe('x', () => {})
    FakeWS.last().server({ t: 'msg', topic: 'x', data: 'déjà' })
    const got: any[] = []
    link.subscribe('x', (d) => got.push(d))
    expect(got).toEqual(['déjà'])
  })

  it('se désabonner du dernier envoie unsub', () => {
    const link = mk()
    FakeWS.last().open()
    const off = link.subscribe('x', () => {})
    off()
    expect(FakeWS.last().sent).toEqual([
      { t: 'sub', topic: 'x' },
      { t: 'unsub', topic: 'x' },
    ])
  })

  it('après une coupure, se reconnecte (0,5 s, puis ×2 jusqu’à 5 s) et se réabonne à tout', () => {
    const link = mk()
    const status: string[] = []
    link.onStatus((s) => status.push(s))
    FakeWS.last().open()
    link.subscribe('a', () => {})
    link.subscribe('b', () => {})
    FakeWS.last().drop()
    expect(FakeWS.all).toHaveLength(1)
    vi.advanceTimersByTime(499)
    expect(FakeWS.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeWS.all).toHaveLength(2)
    FakeWS.last().drop()
    vi.advanceTimersByTime(999)
    expect(FakeWS.all).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(FakeWS.all).toHaveLength(3)
    FakeWS.last().open()
    expect(FakeWS.last().sent).toEqual([
      { t: 'sub', topic: 'a' },
      { t: 'sub', topic: 'b' },
    ])
    expect(status).toEqual(['online', 'reconnecting', 'online'])
  })

  it('le délai plafonne à 5 s et revient à 0,5 s après un retour', () => {
    const link = mk()
    for (let i = 0; i < 6; i++) {
      FakeWS.last().drop()
      vi.advanceTimersByTime(5000)
    }
    const before = FakeWS.all.length
    FakeWS.last().drop()
    vi.advanceTimersByTime(4999)
    expect(FakeWS.all.length).toBe(before)
    vi.advanceTimersByTime(1)
    expect(FakeWS.all.length).toBe(before + 1)
    FakeWS.last().open()
    FakeWS.last().drop()
    vi.advanceTimersByTime(500)
    expect(FakeWS.all.length).toBe(before + 2)
    link.close()
  })

  it('act reçoit sa réponse selon son id', async () => {
    const link = mk()
    FakeWS.last().open()
    const p1 = link.act('t', 'a', { n: 1 })
    const p2 = link.act('t', 'b')
    const [s1, s2] = FakeWS.last().sent
    expect(s1).toMatchObject({ t: 'act', topic: 't', action: 'a', data: { n: 1 } })
    FakeWS.last().server({ t: 'res', id: s2.id, ok: false, error: 'Nom invalide' })
    FakeWS.last().server({ t: 'res', id: s1.id, ok: true, data: 'fait' })
    await expect(p1).resolves.toBe('fait')
    await expect(p2).rejects.toThrow('Nom invalide')
  })

  it('un act en cours lors d’une coupure est rejeté « déconnecté » ; hors ligne aussi', async () => {
    const link = mk()
    FakeWS.last().open()
    const p = link.act('t', 'a')
    FakeWS.last().drop()
    await expect(p).rejects.toThrow('déconnecté')
    await expect(link.act('t', 'a')).rejects.toThrow('déconnecté')
  })

  it('un lien muet (pas de pong) est fermé puis rebranché', () => {
    const link = mk()
    FakeWS.last().open()
    vi.advanceTimersByTime(20_000)
    expect(FakeWS.last().sent).toContainEqual({ t: 'ping' })
    vi.advanceTimersByTime(10_000)
    expect(FakeWS.last().readyState).toBe(3)
    vi.advanceTimersByTime(500)
    expect(FakeWS.all).toHaveLength(2)
    link.close()
  })

  it('un pong garde le lien ouvert', () => {
    const link = mk()
    FakeWS.last().open()
    vi.advanceTimersByTime(20_000)
    FakeWS.last().server({ t: 'pong' })
    vi.advanceTimersByTime(15_000)
    expect(FakeWS.last().readyState).toBe(1)
    link.close()
  })

  it('reconnectNow rebranche tout de suite (retour au premier plan)', () => {
    const link = mk()
    FakeWS.last().drop()
    link.reconnectNow()
    expect(FakeWS.all).toHaveLength(2)
    link.close()
  })

  it('au réveil (visibilitychange → visible), un socket encore OPEN mais mort est détecté en moins de 5 s', () => {
    const link = mk()
    FakeWS.last().open()
    const status: string[] = []
    link.onStatus((s) => status.push(s))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(FakeWS.last().sent).toContainEqual({ t: 'ping' })
    vi.advanceTimersByTime(4000)
    expect(FakeWS.all[0].readyState).toBe(3)
    expect(status).toEqual(['reconnecting'])
    vi.advanceTimersByTime(500)
    expect(FakeWS.all).toHaveLength(2)
    link.close()
  })

  it('au réveil, un pong rapide garde le lien', () => {
    const link = mk()
    FakeWS.last().open()
    document.dispatchEvent(new Event('visibilitychange'))
    FakeWS.last().server({ t: 'pong' })
    vi.advanceTimersByTime(10_000)
    expect(FakeWS.last().readyState).toBe(1)
    expect(FakeWS.all).toHaveLength(1)
    link.close()
  })
})
