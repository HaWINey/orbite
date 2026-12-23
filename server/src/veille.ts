import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AToiEntry, Notice } from './types.ts'

type Vu = { goneAt?: number }

/**
 * Regarde la liste « À toi » et émet une notification pour chaque NOUVEL élément de sévérité ask ou fault
 * (jamais caution). Un élément qui disparaît puis revient avant `graceMs` (15 min : Orbite qui redémarre,
 * un bloc qui republie) ne sonne pas deux fois : la mémoire est gardée sur disque.
 */
export class VeilleAtoi {
  private vus: Map<string, Vu>
  private now: () => number
  private graceMs: number

  constructor(
    private file: string,
    private notify: (n: Notice) => void,
    opts: { now?: () => number; graceMs?: number } = {},
  ) {
    this.now = opts.now ?? Date.now
    this.graceMs = opts.graceMs ?? 15 * 60_000
    let saved: Record<string, Vu> = {}
    try {
      if (existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      saved = {}
    }
    this.vus = new Map(Object.entries(saved && typeof saved === 'object' ? saved : {}))
  }

  update(list: AToiEntry[]): void {
    const now = this.now()
    let changed = false
    const present = new Set<string>()
    for (const e of list) {
      if ((e.severity !== 'ask' && e.severity !== 'fault') || e.notify === false) continue
      present.add(e.id)
      const v = this.vus.get(e.id)
      if (!v || (v.goneAt !== undefined && now - v.goneAt > this.graceMs)) {
        this.vus.set(e.id, {})
        changed = true
        this.notify({
          title: e.title,
          body: [e.detail, e.faire].filter(Boolean).join(' ') || (e.severity === 'ask' ? 'Ça t’attend dans Orbite.' : 'Quelque chose est planté.'),
          href: e.href || '#/',
          tag: `atoi:${e.id}`,
        })
      } else if (v.goneAt !== undefined) {
        delete v.goneAt
        changed = true
      }
    }
    for (const [id, v] of this.vus) {
      if (present.has(id)) continue
      if (v.goneAt === undefined) {
        v.goneAt = now
        changed = true
      } else if (now - v.goneAt > this.graceMs) {
        this.vus.delete(id)
        changed = true
      }
    }
    if (changed) this.save()
  }

  private save() {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file + '.tmp', JSON.stringify(Object.fromEntries(this.vus)), { mode: 0o600 })
      renameSync(this.file + '.tmp', this.file)
    } catch {
      // Sans disque, la veille marche quand même (en mémoire).
    }
  }
}
