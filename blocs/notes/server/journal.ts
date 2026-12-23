/**
 * Le journal git du dossier des notes : chaque changement finit dans un commit.
 * Les enregistrements rapprochés d'une même note (frappe au clavier) sont regroupés après `delai` ms de calme ;
 * créer, épingler, lier et supprimer commitent tout de suite. Toujours `git -C <dossier> …` en tableau, jamais de shell.
 */
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Run } from '../../../server/src/types.ts'

const IDENTITE = ['-c', 'user.name=Orbite', '-c', 'user.email=orbite@localhost', '-c', 'commit.gpgsign=false']

export class Journal {
  private attente = new Map<string, string>()
  private timer: NodeJS.Timeout | null = null
  private file: Promise<void> = Promise.resolve()
  private actif = true

  constructor(
    private run: Run,
    private dir: string,
    private log: (m: string) => void,
    private delai: number,
  ) {}

  private git(...args: string[]) {
    return this.run('git', ['-C', this.dir, ...args], { timeout: 20_000 })
  }

  async init(): Promise<void> {
    const ignore = join(this.dir, '.gitignore')
    if (!existsSync(ignore)) writeFileSync(ignore, '.*.tmp\n')
    if (existsSync(join(this.dir, '.git'))) return
    try {
      const r = await this.git('init', '-q')
      if (r.code !== 0) throw new Error(r.stderr.trim() || `code ${r.code}`)
    } catch (e) {
      this.actif = false
      this.log(`notes : git indisponible, les notes ne seront pas versionnées (${(e as Error).message})`)
    }
  }

  /** Note un changement. `cle` regroupe les messages (la dernière version gagne) ; `tout_de_suite` commite sans attendre. */
  noter(cle: string, message: string, tout_de_suite = false): void {
    if (!this.actif) return
    this.attente.delete(cle)
    this.attente.set(cle, message)
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (tout_de_suite || this.delai <= 0) void this.vider()
    else {
      this.timer = setTimeout(() => void this.vider(), this.delai)
      this.timer.unref()
    }
  }

  /** Commite ce qui attend (à la file : jamais deux git en même temps sur le même index). */
  vider(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.attente.size) return this.file
    const messages = [...this.attente.values()]
    this.attente.clear()
    const message =
      messages.length === 1 ? messages[0] : `Notes : ${messages.length} changements\n\n${messages.map((m) => `- ${m}`).join('\n')}`
    this.file = this.file.then(() => this.commit(message))
    return this.file
  }

  private async commit(message: string): Promise<void> {
    try {
      const add = await this.git('add', '-A', '--', '.')
      if (add.code !== 0) throw new Error(add.stderr.trim())
      const r = await this.git(...IDENTITE, 'commit', '-q', '--no-verify', '-m', message)
      if (r.code !== 0 && !/nothing to commit|rien à valider/i.test(r.stdout + r.stderr)) throw new Error(r.stderr.trim() || r.stdout.trim())
    } catch (e) {
      this.log(`notes : commit raté (${(e as Error).message})`)
    }
  }
}
