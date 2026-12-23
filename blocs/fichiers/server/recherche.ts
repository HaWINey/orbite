/** Côté serveur de l'index : le fil à part, le parcours régulier, la lecture du texte des documents. */
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import type { BlocContext } from '../../../server/src/types.ts'
import type { DefRacine } from './acces.ts'
import type { Resultats } from './types.ts'

const PDF = fileURLToPath(new URL('./texte-pdf.mjs', import.meta.url))
const AUTRES = fileURLToPath(new URL('./texte.py', import.meta.url))
export type Brut = { noms: string[]; textes: Array<{ chemin: string; extrait: string }>; index: Resultats['index'] }

export class Recherche {
  private fil?: Worker
  private n = 0
  private attente = new Map<number, { ok: (v: any) => void; non: (e: Error) => void }>()
  private ferme = false
  private tour?: Promise<void>

  constructor(
    private ctx: BlocContext,
    private base: string,
    private racines: DefRacine[],
  ) {}

  private demander<T = void>(op: string, d?: unknown): Promise<T> {
    if (this.ferme) return Promise.reject(new Error('Orbite s’arrête.'))
    if (!this.fil) {
      const w = (this.fil = new Worker(new URL('./index-travail.ts', import.meta.url), {
        workerData: { base: this.base, racines: this.racines.map(({ id, path, ecriture }) => ({ id, path, ecriture })) },
        execArgv: ['--disable-warning=ExperimentalWarning'],
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      }))
      const tombe = (e: Error) => {
        if (this.fil !== w) return
        this.fil = undefined // la prochaine demande en repart un
        if (!this.ferme) this.ctx.log(`index : ${e.message}`)
        for (const a of this.attente.values()) a.non(new Error('La recherche redémarre. Réessaie.'))
        this.attente.clear()
      }
      w.on('message', ({ id, r, erreur }) => {
        const a = this.attente.get(id)
        this.attente.delete(id)
        if (erreur) a?.non(new Error(erreur))
        else a?.ok(r)
      })
      w.on('error', tombe)
      w.on('exit', () => tombe(new Error('le fil s’est arrêté')))
      w.unref()
    }
    const id = ++this.n
    return new Promise((ok, non) => {
      this.attente.set(id, { ok, non })
      this.fil!.postMessage({ id, op, d })
    })
  }

  chercher = (q: string) => this.demander<Brut>('chercher', { q })
  /** Des dossiers ont changé : l'index suit tout de suite. */
  relire(dossiers: string[]): Promise<void> {
    return this.demander('relire', { dossiers: [...new Set(dossiers)].filter(Boolean) }).catch(() => {})
  }
  at = () => this.demander<number>('at')

  /** Parcourt tout (sauf si `parcours` est faux), puis lit le texte des documents nouveaux ou changés, un à la fois. */
  actualiser(parcours = true): Promise<void> {
    return (this.tour ??= this.faire(parcours)
      .catch((e) => this.ferme || this.ctx.log(`index : ${(e as Error).message}`))
      .then(() => void (this.tour = undefined)))
  }
  private async faire(parcours: boolean): Promise<void> {
    if (parcours) await this.demander('parcourir')
    for (const x of await this.demander<Array<{ chemin: string; reel: string; mtime: number; taille: number }>>('aLire')) {
      if (this.ferme) return
      const args = /\.pdf$/i.test(x.reel) ? [process.execPath, '--max-old-space-size=700', PDF, x.reel] : ['python3', '-I', AUTRES, x.reel]
      // Illisible (abîmé, protégé, trop long) : retenu sans texte, pour ne pas y revenir à chaque passage.
      const r = await this.ctx.run('nice', ['-n', '15', ...args], { timeout: 60_000, killGroup: true }).catch(() => null)
      // Un redémarrage d'Orbite arrête aussi la lecture : ce n'est pas un document illisible, il sera relu.
      if (r?.code !== 0) await new Promise((ok) => setTimeout(ok, 1000))
      if (this.ferme) return
      await this.demander('texte', { chemin: x.chemin, mtime: x.mtime, taille: x.taille, texte: r?.code === 0 ? r.stdout : '' })
    }
  }

  async fermer(): Promise<void> {
    const w = this.fil
    if (w) await Promise.race([this.demander('fermer').catch(() => {}), new Promise((r) => setTimeout(r, 1500))])
    this.ferme = true
    await w?.terminate()
    for (const a of this.attente.values()) a.non(new Error('Orbite s’arrête.'))
    this.attente.clear()
    await this.tour
  }
}
