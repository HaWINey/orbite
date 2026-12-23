/**
 * Le programme de dictée (ecoute.py), gardé ouvert entre deux phrases : charger le modèle prend 4 s.
 * Il se ferme après un quart d'heure sans rien (il tient environ 2 Go).
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const REPOS = 15 * 60_000
const DELAI = 150_000

export type Lance = (python: string, args: string[]) => ChildProcessWithoutNullStreams

export class Voix {
  private p: ChildProcessWithoutNullStreams | null = null
  private attend = new Map<number, { ok: (t: string) => void; non: (e: Error) => void; t: NodeJS.Timeout }>()
  private n = 0
  private repos: NodeJS.Timeout | null = null

  constructor(
    private dossier: string,
    private log: (m: string) => void,
    private lance: Lance = (python, args) => spawn(python, args, { stdio: 'pipe', env: { ...process.env, HF_HUB_OFFLINE: '1' } }),
  ) {}

  private get python() {
    return join(this.dossier, 'venv/bin/python')
  }
  private get modele() {
    return join(this.dossier, 'modele')
  }
  /** scripts/voix.sh est passé. */
  installee(): boolean {
    return existsSync(this.python) && existsSync(join(this.modele, 'model.bin'))
  }

  /** Démarre le programme s'il dort : appelé dès que l’utilisateur ouvre le micro, pendant qu'il parle. */
  chauffer(): void {
    if (!this.installee()) throw new Error('La dictée n’est pas installée sur le serveur.')
    this.veiller()
    if (this.p) return
    const p = this.lance(this.python, [fileURLToPath(new URL('./ecoute.py', import.meta.url)), this.modele])
    this.p = p
    let err = ''
    p.stderr.on('data', (b) => (err = (err + String(b)).slice(-1500)))
    p.stdin.on('error', () => {})
    createInterface({ input: p.stdout }).on('line', (l) => {
      let r: { id?: number; texte?: string; erreur?: string }
      try {
        r = JSON.parse(l)
      } catch {
        return
      }
      const a = r.id === undefined ? undefined : this.attend.get(r.id)
      if (!a) return
      this.attend.delete(r.id!)
      clearTimeout(a.t)
      if (r.erreur) {
        this.log(`dictée : ${r.erreur}`)
        a.non(new Error('Je n’ai pas pu lire l’enregistrement. Réessaie.'))
      } else a.ok(r.texte ?? '')
    })
    const fin = (m: string) => {
      if (this.p !== p) return
      this.p = null
      if (this.attend.size) this.log(`dictée arrêtée (${m}) ${err}`)
      for (const a of this.attend.values()) (clearTimeout(a.t), a.non(new Error('La dictée s’est arrêtée. Réessaie.')))
      this.attend.clear()
    }
    p.on('error', (e) => fin(e.message))
    p.on('exit', (c) => fin(`code ${c}`))
  }

  lire(son: string, mots: string): Promise<string> {
    this.chauffer()
    const id = ++this.n
    return new Promise((ok, non) => {
      const t = setTimeout(() => {
        this.attend.delete(id)
        non(new Error('La dictée a pris trop de temps. Réessaie.'))
        this.fermer()
      }, DELAI)
      this.attend.set(id, { ok, non, t })
      this.p!.stdin.write(JSON.stringify({ id, son, mots }) + '\n')
    })
  }

  private veiller() {
    if (this.repos) clearTimeout(this.repos)
    this.repos = setTimeout(() => (this.attend.size ? this.veiller() : this.fermer()), REPOS)
    this.repos.unref()
  }

  fermer(): void {
    if (this.repos) clearTimeout(this.repos)
    this.p?.kill()
  }
}
