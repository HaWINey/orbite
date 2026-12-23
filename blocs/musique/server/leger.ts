import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Run } from '../../../server/src/types.ts'
import { guichet, menage, touche } from './cache.ts'

/**
 * La version légère d'une piste sans perte (AAC 256), pour le cellulaire, seulement si l’utilisateur l'active.
 * Un fichier complet plutôt qu'une conversion au vol : Safari a besoin des plages. L'original n'est jamais touché.
 */
const LIMITE = 2e9

export type Leger = ReturnType<typeof makeLeger>

export function makeLeger(o: { dir: string; run: Run; now: () => number; limite?: number }) {
  const enCours = new Map<string, Promise<string>>()
  const passe = guichet(1)

  async function convertit(id: string, source: string, sortie: string): Promise<string> {
    const part = `${sortie}.part`
    await mkdir(o.dir, { recursive: true })
    try {
      const r = await o.run(
        'nice',
        [
          '-n', '5', 'ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', `file:${source}`, '-map', '0:a:0', '-map_metadata', '-1',
          '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', '256k', '-ac', '2', '-ar', '44100', '-movflags', '+faststart', '-f', 'ipod', `file:${part}`,
        ],
        { timeout: 5 * 60_000 },
      )
      if (r.code !== 0) throw new Error(r.stderr.trim().slice(0, 200) || `ffmpeg : code ${r.code}`)
      await rename(part, sortie)
      void menage(o.dir, o.limite ?? LIMITE)
      return sortie
    } finally {
      await rm(part, { force: true })
    }
  }

  return {
    /** Le chemin de la copie, faite au besoin (quelques secondes). */
    async fais(id: string, source: string, signal: AbortSignal): Promise<string> {
      const sortie = join(o.dir, `${id}.m4a`)
      const [s, original] = await Promise.all([stat(sortie).catch(() => null), stat(source).catch(() => null)])
      if (s && !(original && original.mtimeMs > s.mtimeMs)) {
        void touche(sortie, o.now())
        return sortie
      }
      let p = enCours.get(id)
      if (!p) {
        p = passe(async () => {
          if (signal.aborted) throw new Error('la page est partie')
          return convertit(id, source, sortie)
        }).finally(() => enCours.delete(id))
        enCours.set(id, p)
      }
      return p
    },
  }
}
