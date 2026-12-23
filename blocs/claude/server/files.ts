/**
 * Aperçu des fichiers que Claude crée ou modifie : seulement dans le dossier de la session, seulement des types
 * connus (images, PDF, HTML, texte). Le HTML est servi « sandboxé » (CSP sandbox, aucune connexion réseau).
 */
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { previewOf } from './types.ts'

export const MAX_FILE = 30 * 1024 * 1024

export class FileError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Le chemin réel du fichier, s'il est bien dans `root` (liens symboliques résolus) et prévisualisable. */
export async function resolvePreview(root: string, p: string): Promise<{ file: string; type: string; kind: string; size: number; mtime: number }> {
  if (!p || p.includes('\0')) throw new FileError(400, 'Chemin manquant.')
  const kind = previewOf(p)
  if (!kind) throw new FileError(415, 'Ce type de fichier ne s’affiche pas en aperçu.')
  let real: string
  let base: string
  try {
    base = await realpath(root)
    real = await realpath(isAbsolute(p) ? p : join(root, p))
  } catch {
    throw new FileError(404, 'Fichier introuvable.')
  }
  if (real !== base && !real.startsWith(base.endsWith(sep) ? base : base + sep)) {
    throw new FileError(403, 'Ce fichier est hors du dossier de la session.')
  }
  const st = await stat(real)
  if (!st.isFile()) throw new FileError(404, 'Ce n’est pas un fichier.')
  if (st.size > MAX_FILE) throw new FileError(413, 'Fichier trop gros pour l’aperçu.')
  return { file: real, type: kind.type, kind: kind.kind, size: st.size, mtime: st.mtimeMs }
}
