import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { FastifyReply } from 'fastify'

/** Petits outils de la partie bibliothèque : fichiers écrits d'un coup, cache avec limite de taille, plages HTTP. */

let suite = 0

/** Écrit à côté puis renomme : un arrêt au milieu ne laisse jamais un fichier à moitié écrit. */
export async function ecrire(chemin: string, contenu: string | Uint8Array) {
  await mkdir(dirname(chemin), { recursive: true })
  const part = `${chemin}.${process.pid}-${++suite}.part`
  try {
    await writeFile(part, contenu)
    await rename(part, chemin)
  } catch (e) {
    await rm(part, { force: true })
    throw e
  }
}

/** null : absent ou illisible. */
export async function lireJson<T>(chemin: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(chemin, 'utf8')) as T
  } catch {
    return null
  }
}

/** Marque un fichier du cache comme utile (atime) ; la date du contenu (mtime) ne bouge pas. */
export async function touche(chemin: string, maintenant: number) {
  const s = await stat(chemin).catch(() => null)
  if (s) await utimes(chemin, new Date(maintenant), s.mtime).catch(() => {})
}

/** Enlève les fichiers servis il y a le plus longtemps, jusqu'à repasser sous 90 % de la limite. */
export async function menage(dir: string, limite: number) {
  const noms = await readdir(dir).catch(() => [] as string[])
  const fichiers: { p: string; t: number; o: number }[] = []
  for (const nom of noms) {
    const p = join(dir, nom)
    const s = await stat(p).catch(() => null)
    if (nom.endsWith('.part')) {
      if (s && Date.now() - s.mtimeMs > 6 * 3_600_000) await rm(p, { force: true }) // reste d'un arrêt brutal
      continue
    }
    if (s?.isFile()) fichiers.push({ p, t: Math.max(s.atimeMs, s.mtimeMs), o: s.size })
  }
  let total = fichiers.reduce((a, f) => a + f.o, 0)
  if (total <= limite) return
  for (const f of fichiers.sort((a, b) => a.t - b.t)) {
    if (total <= limite * 0.9) break
    await rm(f.p, { force: true })
    total -= f.o
  }
}

/** Au plus `max` travaux en même temps ; les autres attendent leur tour. */
export function guichet(max: number) {
  let actifs = 0
  const attente: (() => void)[] = []
  return async function passe<T>(fn: () => Promise<T>): Promise<T> {
    if (actifs >= max) await new Promise<void>((r) => attente.push(r))
    else actifs++
    try {
      return await fn()
    } finally {
      const suivant = attente.shift()
      if (suivant) suivant()
      else actifs--
    }
  }
}

/** Sert un fichier à nous, en entier ou par plage (Safari refuse l'audio sans plages). */
export async function servir(chemin: string, type: string, entetes: { range?: string; 'if-range'?: string }, reply: FastifyReply) {
  const { size, mtime } = await stat(chemin)
  const date = mtime.toUTCString()
  reply.headers({ 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-type': type, 'accept-ranges': 'bytes', 'last-modified': date })
  const si = entetes['if-range']
  const m = si && si !== date ? null : /^bytes=(\d*)-(\d*)$/.exec(entetes.range ?? '')
  if (!m || (!m[1] && !m[2])) return reply.header('content-length', size).send(createReadStream(chemin))
  const debut = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const fin = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (debut >= size || debut > fin) return reply.code(416).header('content-range', `bytes */${size}`).send()
  return reply
    .code(206)
    .headers({ 'content-range': `bytes ${debut}-${fin}/${size}`, 'content-length': fin - debut + 1 })
    .send(createReadStream(chemin, { start: debut, end: fin }))
}
