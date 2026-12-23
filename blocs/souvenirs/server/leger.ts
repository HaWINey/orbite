import { createReadStream, createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FastifyReply } from 'fastify'
import type { Run } from '../../../server/src/types.ts'

/**
 * Versions légères des vidéos du jour (720p), pour la lecture automatique : une vidéo 4K d'iPhone pèse 45 Mbit/s.
 * Une à la fois, en priorité basse. Les originaux d'Immich ne sont jamais touchés ; les copies partent après 2 jours.
 */
const ASSEZ_PETIT = 6e6
const TROP_GROS = 3e9
const GARDE = 2 * 86_400_000

type Deps = {
  dir: string
  run: Run
  source: (id: string, signal: AbortSignal) => Promise<Response>
  pret: () => void
  log: (m: string) => void
}

export function makeLeger({ dir, run, source, pret, log }: Deps) {
  const fini = new AbortController()
  /** Déjà tentées, ou assez petites : on n'y revient pas avant un redémarrage. */
  const vues = new Set<string>()
  let file: string[] = []
  let enCours = false
  const chemin = (id: string) => join(dir, `${id}.mp4`)
  const a = (id: string) => existsSync(chemin(id))

  async function une(id: string) {
    const src = join(dir, `${id}.src`)
    const part = join(dir, `${id}.part`)
    try {
      const res = await source(id, fini.signal)
      const taille = Number(res.headers.get('content-length') ?? 0)
      if (res.status !== 200 || !res.body || taille < ASSEZ_PETIT || taille > TROP_GROS) {
        void res.body?.cancel()
        return
      }
      mkdirSync(dir, { recursive: true })
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(src), { signal: fini.signal })
      const r = await run(
        'nice',
        [
          '-n', '19', 'ffmpeg', '-nostdin', '-v', 'error', '-y', '-threads', '3', '-i', src,
          '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
          '-vf', "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          '-c:v', 'libx264', '-threads', '3', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4', part,
        ],
        { timeout: 20 * 60_000 },
      )
      if (r.code !== 0) throw new Error(r.stderr.trim().slice(0, 200) || `ffmpeg : code ${r.code}`)
      await rename(part, chemin(id))
      if (!fini.signal.aborted) pret()
    } catch (e) {
      if (!fini.signal.aborted) log(`version légère non faite (${id}) : ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      await Promise.all([src, part].map((f) => rm(f, { force: true })))
    }
  }

  return {
    a,
    /** Met en file les vidéos du jour qui n'ont pas encore leur version légère. */
    async prepare(ids: Iterable<string>) {
      file = [...ids].filter((id) => !vues.has(id) && !a(id))
      if (enCours) return
      enCours = true
      try {
        for (let id = file.shift(); id && !fini.signal.aborted; id = file.shift()) {
          vues.add(id)
          await une(id)
        }
      } finally {
        enCours = false
      }
    },
    async menage(maintenant: number) {
      if (!existsSync(dir)) return
      for (const f of await readdir(dir)) {
        const s = await stat(join(dir, f)).catch(() => null)
        if (!s || s.mtimeMs >= maintenant - GARDE) continue
        await rm(join(dir, f), { force: true })
        vues.delete(f.replace(/\.\w+$/, ''))
      }
    },
    /** Sert la copie, en entier ou par plage (Safari refuse une vidéo sans plages). */
    async sert(id: string, range: string | undefined, reply: FastifyReply) {
      const { size } = await stat(chemin(id))
      reply.headers({ 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-type': 'video/mp4', 'accept-ranges': 'bytes' })
      const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '')
      if (!m || (!m[1] && !m[2])) return reply.header('content-length', size).send(createReadStream(chemin(id)))
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
      if (start >= size || start > end) return reply.code(416).header('content-range', `bytes */${size}`).send()
      return reply
        .code(206)
        .headers({ 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 })
        .send(createReadStream(chemin(id), { start, end }))
    },
    arrete: () => fini.abort(),
  }
}
