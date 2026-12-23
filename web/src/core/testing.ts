/**
 * Aides pour tester la partie web d'un bloc (voir docs/BLOCS.md).
 *
 *   const link = new FakeLink()
 *   setLink(link)
 *   render(<bloc.Card />)
 *   act(() => link.emit('exemple:compteur', { n: 3 }))
 *   expect(link.acts).toContainEqual({ topic: 'exemple', action: 'reset', data: undefined })
 */
import type { LinkLike, LinkStatus } from './link.ts'

export class FakeLink implements LinkLike {
  status: LinkStatus = 'online'
  acts: Array<{ topic: string; action: string; data: unknown }> = []
  subscribed = new Set<string>()
  private subs = new Map<string, Set<(d: any) => void>>()
  private last = new Map<string, any>()
  private statusCbs = new Set<(s: LinkStatus) => void>()

  /** Ce que répond le faux serveur à une action (par défaut : null). Lancer une erreur → l'action échoue. */
  respond: (topic: string, action: string, data: unknown) => unknown = () => null

  subscribe(topic: string, cb: (data: any) => void): () => void {
    const set = this.subs.get(topic) ?? new Set()
    this.subs.set(topic, set)
    set.add(cb)
    this.subscribed.add(topic)
    if (this.last.has(topic)) cb(this.last.get(topic))
    return () => {
      set.delete(cb)
      if (!set.size) this.subscribed.delete(topic)
    }
  }

  peek(topic: string) {
    return this.last.get(topic)
  }

  async act<T = any>(topic: string, action: string, data?: unknown): Promise<T> {
    this.acts.push({ topic, action, data })
    return (await this.respond(topic, action, data)) as T
  }

  onStatus(cb: (s: LinkStatus) => void) {
    this.statusCbs.add(cb)
    return () => void this.statusCbs.delete(cb)
  }

  /** Simule un message du serveur. */
  emit(topic: string, data: unknown) {
    this.last.set(topic, data)
    this.subs.get(topic)?.forEach((cb) => cb(data))
  }

  setStatus(s: LinkStatus) {
    this.status = s
    this.statusCbs.forEach((cb) => cb(s))
  }
}
