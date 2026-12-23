/**
 * Les anciennes versions d'un fichier : <zone>/.orbite-versions/<même chemin que le fichier>/<date de la version, ms>.
 * Une copie est faite avant chaque enregistrement. Au-delà de MAX, on enlève celle qui est la plus proche de ses voisines
 * dans le temps : la première et la dernière restent toujours.
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, chown, copyFile, mkdir, open, readdir, realpath, rename, rm, rmdir, stat, unlink, utimes } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { ErreurFichier, type Acces, type Lieu } from './acces.ts'
import type { Fait, Version } from './types.ts'

const DOSSIER = '.orbite-versions'
export const MAX = 30
const ID = /^\d{1,16}$/
const code = (e: unknown) => (e as NodeJS.ErrnoException).code

/** Laquelle enlever : jamais la première ni la dernière. */
export function deTrop(dates: number[]): number {
  let pire = 1
  for (let i = 2; i < dates.length - 1; i++) if (dates[i + 1] - dates[i - 1] < dates[pire + 1] - dates[pire - 1]) pire = i
  return pire
}

/** Déplace un dossier de versions ; s'il en existe déjà un là-bas, les deux se réunissent. */
async function reunir(de: string, vers: string): Promise<void> {
  try {
    await mkdir(dirname(vers), { recursive: true, mode: 0o700 })
    return await rename(de, vers)
  } catch (e) {
    if (code(e) === 'ENOENT') return
    if (code(e) !== 'ENOTEMPTY' && code(e) !== 'EEXIST') throw e
  }
  for (const n of await readdir(de, { withFileTypes: true })) {
    if (n.isDirectory()) await reunir(join(de, n.name), join(vers, n.name))
    else if (!(await stat(join(vers, n.name)).catch(() => null))) await rename(join(de, n.name), join(vers, n.name))
  }
  await rmdir(de).catch(() => {})
}

export class Versions {
  private files = new Map<string, Promise<unknown>>()
  constructor(
    private acces: Acces,
    /** Note un fichier provisoire, à effacer si Orbite s'arrête au milieu. */
    private partiel: (path: string, on: boolean) => Promise<void>,
  ) {}

  /** Une écriture à la fois par fichier. */
  seul<T>(reel: string, fn: () => Promise<T>): Promise<T> {
    const p = (this.files.get(reel) ?? Promise.resolve()).then(fn, fn)
    const fin: Promise<unknown> = p.catch(() => {}).then(() => void (this.files.get(reel) === fin && this.files.delete(reel)))
    this.files.set(reel, fin)
    return p
  }

  private async dossier(l: Lieu): Promise<string> {
    const base = await realpath(l.racine.path)
    const [zone, ...reste] = relative(base, l.reel).split(sep)
    return join(base, zone, DOSSIER, ...reste)
  }

  /** De la plus récente à la plus vieille. */
  async liste(l: Lieu): Promise<Version[]> {
    if (!l.ecriture) return []
    const d = await this.dossier(l)
    const noms = (await readdir(d).catch(() => [] as string[])).filter((n) => ID.test(n))
    return (await Promise.all(noms.map(async (v) => ({ v, at: Number(v), taille: (await stat(join(d, v))).size })))).sort((a, b) => b.at - a.at)
  }

  async chemin(l: Lieu, v: unknown): Promise<string> {
    if (typeof v !== 'string' || !ID.test(v)) throw new ErreurFichier(400, 'Version invalide.')
    const p = join(await this.dossier(l), v)
    if (!(await stat(p).catch(() => null))?.isFile()) throw new ErreurFichier(404, 'Cette version n’existe plus.')
    return p
  }

  private async garder(l: Lieu): Promise<void> {
    const d = await this.dossier(l)
    const st = await stat(l.reel)
    const p = join(d, String(Math.floor(st.mtimeMs)))
    await mkdir(d, { recursive: true, mode: 0o700 })
    const deja = await stat(p).catch(() => null)
    if (deja?.size !== st.size) {
      const tmp = join(d, `.${randomBytes(6).toString('hex')}`)
      try {
        await copyFile(l.reel, tmp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        await chmod(tmp, 0o600)
        const f = await open(tmp, 'r+')
        await f.sync().finally(() => f.close())
        if ((await stat(tmp)).size !== st.size) throw new Error('copie incomplète')
        await utimes(tmp, st.atime, st.mtime)
        await rename(tmp, p)
      } catch (e) {
        await rm(tmp, { force: true })
        throw e
      }
    }
    const dates = (await readdir(d)).filter((n) => ID.test(n)).map(Number).sort((a, b) => a - b)
    while (dates.length > MAX) await unlink(join(d, String(dates.splice(deTrop(dates), 1)[0])))
  }

  /**
   * Remplace le contenu d'un fichier : écrit à côté (`remplir`), garde l'ancien, puis change d'un coup.
   * `encore` est vérifié juste avant : le fichier a pu changer ailleurs entre-temps.
   */
  async remplacer(l: Lieu, remplir: (tmp: string) => Promise<void>, encore: () => Promise<void> = async () => {}): Promise<number> {
    if (!l.ecriture) throw new ErreurFichier(403, 'Cet endroit est en lecture seule.')
    const tmp = join(dirname(l.reel), `.orbite-${randomBytes(8).toString('hex')}.part`)
    await this.partiel(tmp, true)
    try {
      await remplir(tmp)
      await chmod(tmp, 0o600)
      const f = await open(tmp, 'r+')
      await f.sync().finally(() => f.close())
      const st = await stat(l.reel)
      await chown(tmp, process.getuid!(), st.gid).catch((e) => {
        // Son groupe perdrait l'accès : seulement si tout le monde y a déjà droit.
        if ((st.mode & 0o006) !== 0o006 && st.uid !== process.getuid!()) throw e
      })
      await chmod(tmp, st.mode & 0o777)
      await encore()
      await this.garder(l)
      await rename(tmp, l.reel)
      return (await stat(l.reel)).mtimeMs
    } finally {
      await rm(tmp, { force: true })
      await this.partiel(tmp, false)
    }
  }

  /** L'actuel devient une version, l'ancienne reprend sa place. */
  async revenir(chemin: unknown, v: unknown): Promise<Lieu> {
    const l = await this.acces.fichier(chemin)
    const src = await this.chemin(l, v)
    await this.seul(l.reel, () => this.remplacer(l, (tmp) => copyFile(src, tmp, constants.COPYFILE_EXCL)))
    return l
  }

  /** Les fichiers ont changé de place ou de nom : leurs versions aussi. En deux temps, pour les échanges (a→b, b→a). */
  async suivre(faits: Fait[]): Promise<void> {
    const ou = (c: string) => {
      const [id, zone, ...reste] = c.split('/')
      const r = this.acces.racines.find((x) => x.id === id)
      return r && r.ecriture.includes(zone) && reste.length ? { d: join(r.path, zone, DOSSIER), reste } : null
    }
    const l: Array<[string, string]> = []
    for (const f of faits) {
      const a = ou(f.de)
      const b = ou(f.vers)
      if (!a || !b) continue
      const tmp = join(a.d, `.${randomBytes(8).toString('hex')}`)
      try {
        await rename(join(a.d, ...a.reste), tmp)
        l.push([tmp, join(b.d, ...b.reste)])
      } catch (e) {
        if (code(e) !== 'ENOENT' && code(e) !== 'ENOTDIR') throw e
      }
    }
    for (const [a, b] of l) await reunir(a, b)
  }
}
