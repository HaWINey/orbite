import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Où est un bloc sur la Maison : sa colonne (0 = gauche), sa largeur en colonnes et sa hauteur standard (1 Petit à 4 Géant ;
 *  absente dans un vieux rangement). L'ordre est celui de la liste. */
export type Place = { id: string; c: number; w: number; h?: 1 | 2 | 3 | 4 }
/** Le rangement choisi par l’utilisateur, gardé par nombre de colonnes (1 = téléphone, 2 = tablette, 3 = ordinateur). */
export type EtatMaison = {
  /** Blocs que l’utilisateur a cachés. */
  caches: string[]
  /** Blocs sans carte au départ (`maison: false`) que l’utilisateur a ajoutés. */
  montres: string[]
  formats: Record<string, Place[]>
}

const NOM = /^[a-z][a-z0-9-]{0,30}$/
const vide = (): EtatMaison => ({ caches: [], montres: [], formats: {} })

function noms(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 200 || v.some((x) => typeof x !== 'string' || !NOM.test(x))) throw new Error('Rangement invalide.')
  return [...new Set(v as string[])]
}

function places(v: unknown, colonnes: number): Place[] {
  if (!Array.isArray(v) || v.length > 200) throw new Error('Rangement invalide.')
  const vus = new Set<string>()
  return v.map((p) => {
    const { id, c, w, h } = (p ?? {}) as Place
    if (typeof id !== 'string' || !NOM.test(id) || vus.has(id)) throw new Error('Rangement invalide.')
    if (!Number.isInteger(c) || !Number.isInteger(w) || c < 0 || w < 1 || c + w > colonnes) throw new Error('Rangement invalide.')
    if (h !== undefined && ![1, 2, 3, 4].includes(h)) throw new Error('Rangement invalide.')
    vus.add(id)
    return h === undefined ? { id, c, w } : { id, c, w, h }
  })
}

/** Le rangement de la Maison, le même sur tous les appareils (sujet core:maison), gardé sur disque. */
export class Maison {
  private etat: EtatMaison = vide()

  constructor(
    private file: string,
    private publish: (e: EtatMaison) => void,
  ) {
    try {
      if (existsSync(file)) this.etat = this.fusion(vide(), JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      this.etat = vide() // fichier abîmé : le rangement de départ
    }
  }

  lire(): EtatMaison {
    return this.etat
  }

  /** Ne change que ce qui est donné. `{ depart: true }` : tout revient au rangement de départ. */
  regler(patch: unknown): EtatMaison {
    const suivant = this.fusion((patch as { depart?: unknown })?.depart === true ? vide() : this.etat, patch)
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(suivant))
    renameSync(`${this.file}.tmp`, this.file)
    this.etat = suivant
    this.publish(suivant)
    return suivant
  }

  private fusion(base: EtatMaison, patch: unknown): EtatMaison {
    if (!patch || typeof patch !== 'object') throw new Error('Rangement invalide.')
    const p = patch as Partial<EtatMaison>
    const formats = { ...base.formats }
    for (const [n, liste] of Object.entries(p.formats ?? {})) {
      if (!/^[123]$/.test(n)) throw new Error('Rangement invalide.')
      formats[n] = places(liste, Number(n))
    }
    return {
      caches: p.caches === undefined ? base.caches : noms(p.caches),
      montres: p.montres === undefined ? base.montres : noms(p.montres),
      formats,
    }
  }
}
