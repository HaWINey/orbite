/**
 * Les notes en mémoire, adossées aux fichiers `<id>.md` du dossier. Écritures atomiques (fichier temporaire + rename).
 */
import { readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chercher, ecrire, extraitDe, ID, idDuMoment, lire, normaliser, titreDe, versionDe, type NoteMeta, type Trouve } from './format.ts'

export type Note = NoteMeta & { id: string; texte: string; titre: string; version: string; modifie: number }
export type NoteResume = NoteMeta & { id: string; titre: string; extrait: string; modifie: number }

export const MAX = 256 * 1024

export class Introuvable extends Error {
  constructor() {
    super('Note introuvable : elle a peut-être été supprimée.')
  }
}

export class Notes {
  private notes = new Map<string, Note>()

  constructor(private dir: string) {}

  /** Le vrai chemin d'une note qui existe (pour la donner à Claude). */
  fichier(id: unknown): string {
    return this.chemin(this.exige(id).id)
  }

  private chemin(id: string) {
    if (!ID.test(id)) throw new Introuvable()
    return join(this.dir, `${id}.md`)
  }

  private fabrique(id: string, raw: string, modifie: number): Note {
    const { meta, texte } = lire(raw)
    return { id, ...meta, texte, titre: titreDe(texte), version: versionDe(texte), modifie }
  }

  /** Relit tout le dossier. Renvoie vrai si quelque chose a changé. */
  async charger(): Promise<boolean> {
    const fichiers = (await readdir(this.dir)).filter((f) => f.endsWith('.md') && ID.test(f.slice(0, -3)))
    const neuves = new Map<string, Note>()
    for (const f of fichiers) {
      const id = f.slice(0, -3)
      try {
        const p = join(this.dir, f)
        const [raw, st] = await Promise.all([readFile(p, 'utf8'), stat(p)])
        const avant = this.notes.get(id)
        const n = this.fabrique(id, raw, st.mtimeMs)
        // Même contenu : on garde l'objet (et sa date) pour ne rien republier pour rien.
        neuves.set(id, avant && ecrire(avant, avant.texte) === ecrire(n, n.texte) ? avant : n)
      } catch {
        /* fichier disparu entre-temps */
      }
    }
    const change = neuves.size !== this.notes.size || [...neuves].some(([id, n]) => this.notes.get(id) !== n)
    this.notes = neuves
    return change
  }

  get(id: string): Note | undefined {
    return ID.test(id) ? this.notes.get(id) : undefined
  }

  /** Épinglées d'abord, puis la plus récemment modifiée. */
  liste(): NoteResume[] {
    return [...this.notes.values()]
      .sort((a, b) => Number(b.epingle) - Number(a.epingle) || b.modifie - a.modifie || a.id.localeCompare(b.id))
      .map(({ texte, version: _v, ...n }) => ({ ...n, extrait: extraitDe(texte) }))
  }

  chercher(q: string): Trouve[] {
    const liste = this.liste()
    const ordre = new Map(liste.map((n, i) => [n.id, i]))
    return chercher(
      [...this.notes.values()].sort((a, b) => ordre.get(a.id)! - ordre.get(b.id)!),
      q,
    )
  }

  private async ecrireNote(n: Note): Promise<Note> {
    const p = this.chemin(n.id)
    const tmp = join(this.dir, `.${n.id}.md.tmp`)
    await writeFile(tmp, ecrire(n, n.texte))
    await rename(tmp, p)
    const fait = { ...n, modifie: Date.now() }
    this.notes.set(n.id, fait)
    return fait
  }

  async creer(texte: string, meta: NoteMeta, maintenant = Date.now()): Promise<Note> {
    const id = idDuMoment(maintenant, new Set(this.notes.keys()))
    const t = normaliser(texte)
    return this.ecrireNote({ id, ...meta, texte: t, titre: titreDe(t), version: versionDe(t), modifie: maintenant })
  }

  /** Renvoie null si le texte n'a pas changé. Lance une erreur si `version` ne correspond plus (modifiée ailleurs). */
  async enregistrer(id: string, texte: string, version?: string): Promise<Note | null> {
    const n = this.exige(id)
    const t = normaliser(texte)
    if (t === n.texte) return null
    if (version !== undefined && version !== n.version) {
      throw new Error('Cette note a changé ailleurs (un autre appareil ?). Recharge-la avant de continuer.')
    }
    return this.ecrireNote({ ...n, texte: t, titre: titreDe(t), version: versionDe(t) })
  }

  async regler(id: string, meta: Partial<Record<keyof NoteMeta, unknown>>): Promise<Note> {
    const n = this.exige(id)
    const suite: Note = { ...n }
    if (meta.epingle !== undefined) suite.epingle = meta.epingle === true
    for (const k of ['session', 'conteneur', 'projet'] as const) {
      if (meta[k] === undefined) continue
      if (meta[k] === null || meta[k] === '') delete suite[k]
      else suite[k] = meta[k] as string
    }
    return this.ecrireNote(suite)
  }

  async supprimer(id: string): Promise<Note> {
    const n = this.exige(id)
    await unlink(this.chemin(id)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e
    })
    this.notes.delete(id)
    return n
  }

  private exige(id: unknown): Note {
    const n = typeof id === 'string' ? this.get(id) : undefined
    if (!n) throw new Introuvable()
    return n
  }
}
