/**
 * Envoyer un fichier ou une photo dans le dossier courant d'un terminal (depuis l'iPhone).
 * Le nom est assaini (jamais de chemin, d'option ni de caractère de contrôle) et on n'écrase jamais rien :
 * « photo.jpg » existe déjà → « photo-2.jpg », « photo-3.jpg »…
 */
import { writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { safeFileName } from '../../../server/src/partage/fichiers.ts'

/** Écrit le fichier sans jamais écraser (flag wx) ; renvoie le chemin complet obtenu. */
export async function saveUpload(dir: string, rawName: string, data: Buffer): Promise<string> {
  const name = safeFileName(rawName)
  const ext = extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  for (let i = 1; i <= 500; i++) {
    const path = join(dir, i === 1 ? name : `${stem}-${i}${ext}`)
    try {
      await writeFile(path, data, { flag: 'wx', mode: 0o644 })
      return path
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new Error(`Trop de fichiers « ${name} » dans ${dir}`)
}
