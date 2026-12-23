/**
 * Les barrières du bloc Fichiers. Tout chemin venu de l'écran passe par `Acces.resoudre` :
 * racine connue, aucun nom caché, liens symboliques résolus et toujours dans la même racine.
 */
import { lstat, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { cache, SAUVEGARDE } from './noms.ts'

export { cache }

export type DefRacine = {
  id: string
  label: string
  path: string
  /** Dossiers (premier niveau) où on peut écrire. Vide : lecture seule. */
  ecriture: string[]
}

export const RACINES: DefRacine[] = [
  { id: 'nas', label: 'NAS', path: '/mnt/nas', ecriture: ['data', 'media', 'archives'] },
  { id: 'docker', label: 'Docker', path: '/docker', ecriture: [] },
  { id: 'maison', label: 'Mon dossier', path: homedir(), ecriture: [] },
]

export class ErreurFichier extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export type Lieu = { chemin: string; reel: string; racine: DefRacine; ecriture: boolean }

export class Acces {
  constructor(readonly racines: DefRacine[]) {}

  /** Du chemin virtuel au vrai chemin. Lance si le chemin n'existe pas, sort de sa racine ou touche un nom caché. */
  async resoudre(brut: unknown): Promise<Lieu> {
    if (typeof brut !== 'string' || !brut || brut.length > 4096 || brut.includes('\0')) throw new ErreurFichier(400, 'Chemin invalide.')
    const parts = brut.split('/').filter(Boolean)
    if (parts.some((p) => p === '.' || p === '..')) throw new ErreurFichier(400, 'Chemin invalide.')
    const racine = this.racines.find((r) => r.id === parts[0])
    if (!racine) throw new ErreurFichier(404, 'Cet endroit n’existe pas.')
    if (parts.slice(1).some(cache)) throw new ErreurFichier(403, 'Ce fichier est protégé.')
    let base: string
    let reel: string
    try {
      base = await realpath(racine.path)
      reel = await realpath(join(base, ...parts.slice(1)))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EACCES') throw new ErreurFichier(403, 'Orbite n’a pas la permission de lire ça.')
      throw new ErreurFichier(404, 'Introuvable : il a peut-être été déplacé ou supprimé.')
    }
    const rel = relative(base, reel)
    if (rel === '..' || rel.startsWith('..' + sep)) throw new ErreurFichier(403, 'Ce lien mène hors de cet endroit.')
    const vrais = rel ? rel.split(sep) : []
    if (vrais.some(cache)) throw new ErreurFichier(403, 'Ce fichier est protégé.')
    return { chemin: parts.join('/'), reel, racine, ecriture: vrais.length > 0 && racine.ecriture.includes(vrais[0]) && !vrais.some((n) => SAUVEGARDE.test(n)) }
  }

  async dossier(brut: unknown): Promise<Lieu> {
    const l = await this.resoudre(brut)
    if (!(await stat(l.reel)).isDirectory()) throw new ErreurFichier(400, 'Ce n’est pas un dossier.')
    return l
  }

  async fichier(brut: unknown): Promise<Lieu & { taille: number; mtime: number }> {
    const l = await this.resoudre(brut)
    const st = await stat(l.reel)
    if (!st.isFile()) throw new ErreurFichier(400, 'Ce n’est pas un fichier.')
    return { ...l, taille: st.size, mtime: st.mtimeMs }
  }

  /** Un dossier où on a le droit d'écrire. */
  async destination(brut: unknown): Promise<Lieu> {
    const l = await this.dossier(brut)
    if (!l.ecriture) throw new ErreurFichier(403, 'Cet endroit est en lecture seule.')
    return l
  }

  /** Un fichier ou un dossier qu'on peut renommer, déplacer ou jeter. `path` : l'objet lui-même (un lien, jamais sa cible). */
  async objet(brut: unknown): Promise<{ chemin: string; path: string; nom: string; dossier: boolean; parent: Lieu }> {
    const l = await this.resoudre(brut)
    const nom = l.chemin.split('/').at(-1)!
    const parent = l.chemin.includes('/') ? await this.dossier(l.chemin.slice(0, -nom.length - 1)) : null
    if (!parent?.ecriture || !l.ecriture) throw new ErreurFichier(403, `« ${nom} » est en lecture seule.`)
    const path = join(parent.reel, nom)
    return { chemin: l.chemin, path, nom, dossier: (await lstat(path)).isDirectory(), parent }
  }

  /** Une entrée de dossier à montrer : ni cachée, ni un lien qui sort de la racine. */
  async visible(dossier: Lieu, nom: string): Promise<{ dossier: boolean; taille: number; mtime: number } | null> {
    if (cache(nom)) return null
    try {
      const p = join(dossier.reel, nom)
      let st = await lstat(p)
      if (st.isSymbolicLink()) {
        await this.resoudre(`${dossier.chemin}/${nom}`)
        st = await stat(p)
      }
      if (!st.isDirectory() && !st.isFile()) return null
      return { dossier: st.isDirectory(), taille: st.size, mtime: st.mtimeMs }
    } catch {
      return null
    }
  }
}
