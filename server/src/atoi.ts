import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AToiEntry, AToiItem } from './types.ts'

const RANK: Record<AToiItem['severity'], number> = { ask: 0, fault: 1, caution: 2 }

/** Un élément caché par l’utilisateur revient après une semaine si le problème est encore là. */
const CACHE_MS = 7 * 86_400_000

/** « À toi » : les éléments de tous les blocs, triés (ask, fault, caution, puis le plus ancien d'abord). */
export class Atoi {
  private items = new Map<string, AToiEntry>()
  /** Cachés par l’utilisateur : id → jusqu'à quand. Un problème réglé (`null`) s'oublie : s'il revient, il se montre. */
  private caches = new Map<string, number>()

  constructor(
    private publish: (list: AToiEntry[]) => void,
    private now: () => number = Date.now,
    private file?: string,
  ) {
    try {
      if (file && existsSync(file)) for (const [id, fin] of Object.entries(JSON.parse(readFileSync(file, 'utf8')) ?? {})) if (typeof fin === 'number') this.caches.set(id, fin)
    } catch {
      this.caches.clear() // fichier abîmé : tout se montre
    }
  }

  /** « Cacher une semaine ». Une demande qui attend sa réponse (ask) ne se cache pas. */
  cacher(id: unknown): void {
    const e = typeof id === 'string' ? this.items.get(id) : undefined
    if (!e) throw new Error('Cet élément n’est plus là.')
    if (e.severity === 'ask') throw new Error('Une demande ne se cache pas : réponds-y.')
    // Le même problème vu par deux blocs (même titre) se cache d'un coup.
    for (const x of this.items.values()) if (x.title === e.title && x.severity !== 'ask') this.caches.set(x.id, this.now() + CACHE_MS)
    this.garder()
    this.emit()
  }

  private garder() {
    if (!this.file) return
    for (const [id, fin] of this.caches) if (fin <= this.now()) this.caches.delete(id)
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file + '.tmp', JSON.stringify(Object.fromEntries(this.caches)), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
  }

  set(bloc: string, key: string, item: AToiItem | null): void {
    const id = `${bloc}:${key}`
    if (item === null) {
      if (this.caches.delete(id)) {
        try {
          this.garder()
        } catch {
          // Sans disque, la liste marche quand même (en mémoire).
        }
      }
      if (this.items.delete(id)) this.emit()
      return
    }
    validate(item)
    const since = this.items.get(id)?.since ?? this.now()
    this.items.set(id, { ...item, id, bloc, since })
    this.emit()
  }

  clear(bloc: string): void {
    let changed = false
    for (const e of [...this.items.values()]) if (e.bloc === bloc) changed = this.items.delete(e.id) || changed
    if (changed) this.emit()
  }

  list(): AToiEntry[] {
    const now = this.caches.size ? this.now() : 0
    const titres = new Set<string>()
    return [...this.items.values()]
      .filter((e) => e.severity === 'ask' || !((this.caches.get(e.id) ?? 0) > now))
      .sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.since - b.since)
      // La même panne vue par deux blocs (Docker et Permanentes) ne se montre qu'une fois.
      .filter((e) => e.severity === 'ask' || (!titres.has(e.title) && !!titres.add(e.title)))
  }

  private emit() {
    this.publish(this.list())
  }
}

function validate(item: AToiItem) {
  if (!item || typeof item.title !== 'string' || item.title.trim() === '') throw new Error('À toi : il faut un titre.')
  if (!(item.severity in RANK)) throw new Error(`À toi : sévérité inconnue « ${String(item.severity)} ».`)
  for (const a of item.actions ?? []) {
    if (!a || !a.label) throw new Error('À toi : chaque action a besoin d’un label.')
    if (a.href !== undefined) {
      if (typeof a.href !== 'string' || !a.href.startsWith('#/')) throw new Error('À toi : href doit être une page d’Orbite (#/…).')
      if (a.topic !== undefined || a.action !== undefined) throw new Error('À toi : une action a soit href, soit topic et action.')
    } else if (!a.topic || !a.action) throw new Error('À toi : chaque action a besoin de topic et action (ou de href).')
  }
}
