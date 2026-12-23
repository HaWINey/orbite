import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Avis, Numero, Sommaire } from '../types.ts'

export const ID = /^\d{4}-\d{2}-\d{2}$/
export const FICHIER = /^[a-z0-9-]{1,40}\.jpg$/

export const minutes = (n: Numero) =>
  Math.max(1, Math.round(n.articles.flatMap((a) => [a.titre, ...a.paragraphes, a.pourToi ?? '']).join(' ').split(/\s+/).length / 220))

export function sommaire(n: Numero): Sommaire {
  return {
    id: n.id, resume: n.resume, minutes: minutes(n),
    titres: n.articles.map(({ titre, rubrique, place }) => ({ titre, rubrique, place })),
    photo: n.articles.find((a) => a.place === 'une' && a.photo)?.photo ?? n.articles.find((a) => a.photo)?.photo,
  }
}

/** Un fichier par numéro (numeros/), un dossier de photos par numéro (photos/), les avis de l’utilisateur (avis.json). */
export class Magasin {
  private numeros = new Map<string, Numero>()
  /** Clé « numéro/article ». */
  avis: Record<string, { titre: string; avis: Avis; le: number }> = {}

  constructor(private dossier: string, log: (m: string) => void) {
    mkdirSync(join(dossier, 'numeros'), { recursive: true })
    for (const f of readdirSync(join(dossier, 'numeros')).filter((x) => x.endsWith('.json'))) {
      try {
        const n = JSON.parse(readFileSync(join(dossier, 'numeros', f), 'utf8')) as Numero
        if (n.v === 1 && ID.test(n.id) && Array.isArray(n.articles)) this.numeros.set(n.id, n)
      } catch {
        log(`numéro illisible, laissé de côté : ${f}`)
      }
    }
    try {
      this.avis = JSON.parse(readFileSync(join(dossier, 'avis.json'), 'utf8'))
    } catch {
      /* aucun avis encore */
    }
  }

  private ecrire(chemin: string, x: unknown) {
    writeFileSync(`${chemin}.tmp`, JSON.stringify(x))
    renameSync(`${chemin}.tmp`, chemin)
  }
  photos(id: string) {
    return join(this.dossier, 'photos', id)
  }
  lire(id: string): Numero | null {
    return this.numeros.get(id) ?? null
  }
  /** Du plus récent au plus vieux. */
  tous(): Numero[] {
    return [...this.numeros.values()].sort((a, b) => b.id.localeCompare(a.id))
  }
  garder(n: Numero) {
    this.ecrire(join(this.dossier, 'numeros', `${n.id}.json`), n)
    this.numeros.set(n.id, n)
  }
  noter(cle: string, titre: string, avis: Avis | null, le: number) {
    const { [cle]: _, ...reste } = this.avis
    this.avis = avis ? { ...reste, [cle]: { titre, avis, le } } : reste
    this.ecrire(join(this.dossier, 'avis.json'), this.avis)
  }
}
