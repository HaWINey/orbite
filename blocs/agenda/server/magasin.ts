/** Ce que l’utilisateur a écrit, dans un seul fichier JSON (écriture atomique). */
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Evenement, Tache } from '../types.ts'

/** Le double d'un événement dans le CRM. */
export type Lien = {
  /** id dans le CRM ; absent : pas encore créé. */
  crm?: string
  /** Ce qui y a été écrit (sert à voir si l'un ou l'autre a changé). */
  copie?: string
  /** Début, fin et titre tels que relus dans le CRM. */
  vu?: string
  /** Jours déjà retirés de la série dans le CRM. */
  sauf: string[]
  /** Une création est partie sans réponse claire : chercher avant de recréer. */
  doute?: boolean
  /** Lectures de suite où il n'y était plus. */
  absent?: number
}
export type Donnees = {
  evenements: Evenement[]
  taches: Tache[]
  liens: Record<string, Lien>
  /** Copies à effacer dans le CRM (id du CRM). */
  aEffacer: string[]
  /** Rappels déjà partis (clé → quand). */
  sonnes: Record<string, number>
  ignores: Record<string, number>
}

const VIDE = (): Donnees => ({ evenements: [], taches: [], liens: {}, aEffacer: [], sonnes: {}, ignores: {} })

export class Magasin {
  d: Donnees = VIDE()
  private file: Promise<void> = Promise.resolve()
  private chemin: string
  constructor(dossier: string) {
    this.chemin = join(dossier, 'agenda.json')
  }

  async charger() {
    try {
      this.d = { ...VIDE(), ...JSON.parse(await readFile(this.chemin, 'utf8')) }
    } catch (e) {
      // Un fichier abîmé ne doit jamais être remplacé par un agenda vide : le bloc s'arrête et le dit.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`L’agenda est illisible (${this.chemin}) : ${(e as Error).message}`)
    }
  }

  /** Les écritures se suivent, jamais deux en même temps. */
  garder(): Promise<void> {
    const p = this.file.then(async () => {
      const t = `${this.chemin}.tmp`
      await writeFile(t, JSON.stringify(this.d, null, 1), { mode: 0o600 })
      await rename(t, this.chemin)
    })
    this.file = p.catch(() => {})
    return p
  }
}
