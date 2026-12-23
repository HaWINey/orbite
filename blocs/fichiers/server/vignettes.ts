/** Miniatures et grands aperçus, gardés dans ~/.local/share/orbite/fichiers/vignettes (jamais sur le NAS). */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp, { type Sharp } from 'sharp'
import type { Run } from '../../../server/src/types.ts'
import { apercuRaw } from './raw.ts'
import { extDe, genreDe } from './types.ts'

sharp.concurrency(2)
sharp.cache(false)
const TOURNER: Record<number, number> = { 3: 180, 6: 90, 8: 270 }
const HEIC = fileURLToPath(new URL('./heic.mjs', import.meta.url))
export const TAILLES = [360, 2048]

export class Vignettes {
  private enCours = new Map<string, { p: Promise<string | null>; partis: Array<() => boolean> }>()
  private actifs = 0
  private attente: Array<() => void> = []
  constructor(
    readonly dir: string,
    private run: Run,
    private maxOctets = 3 * 1024 ** 3,
    private paralleles = 2,
  ) {}

  /** Le fichier WebP, ou null si ce fichier ne se dessine pas. `annule` : la page est partie, on saute son tour. */
  async pour(f: { reel: string; mtime: number; taille: number }, t: number, annule: () => boolean = () => false): Promise<string | null> {
    const cle = createHash('sha256').update(`${f.reel}\0${f.mtime}\0${f.taille}\0${t}`).digest('hex').slice(0, 40)
    const out = join(this.dir, cle.slice(0, 2), `${cle}.webp`)
    if (existsSync(out)) {
      const now = new Date()
      void utimes(out, now, now).catch(() => {}) // le ménage garde ce qui sert
      return out
    }
    const deja = this.enCours.get(out)
    if (deja) {
      deja.partis.push(annule)
      return deja.p
    }
    const partis = [annule]
    const p = this.tour(async () => (partis.every((x) => x()) ? null : this.faire(f.reel, out, t))).finally(() => this.enCours.delete(out))
    this.enCours.set(out, { p, partis })
    return p
  }

  private async tour<T>(fn: () => Promise<T>): Promise<T> {
    if (this.actifs >= this.paralleles) await new Promise<void>((r) => this.attente.push(r))
    else this.actifs++
    try {
      return await fn()
    } finally {
      const suivant = this.attente.shift()
      if (suivant) suivant()
      else this.actifs--
    }
  }

  private async faire(src: string, out: string, t: number): Promise<string | null> {
    await mkdir(join(out, '..'), { recursive: true })
    const tmp = `${out}.${randomBytes(4).toString('hex')}`
    try {
      const img = await this.image(src, tmp, t)
      if (!img) return null
      await img.resize(t, t, { fit: 'inside', withoutEnlargement: true }).webp({ quality: t > 1000 ? 84 : 74 }).toFile(`${tmp}.webp`)
      await rename(`${tmp}.webp`, out)
      return out
    } catch {
      return null
    } finally {
      for (const e of ['.webp', '.png', '.rgba']) await rm(tmp + e, { force: true })
    }
  }

  private async image(src: string, tmp: string, t: number): Promise<Sharp | null> {
    const opts = { failOn: 'none' as const, limitInputPixels: 400_000_000 }
    const genre = genreDe(src)
    const ext = extDe(src)
    if (genre === 'raw') {
      const a = await apercuRaw(src)
      if (!a) return null
      const dedans = (await sharp(a.jpeg, opts).metadata()).orientation ?? 1
      return dedans > 1 ? sharp(a.jpeg, opts).rotate() : sharp(a.jpeg, opts).rotate(TOURNER[a.orientation] ?? 0)
    }
    if (ext === 'heic' || ext === 'heif') {
      const r = await this.run('nice', ['-n', '10', process.execPath, HEIC, src, `${tmp}.rgba`], { timeout: 40_000, killGroup: true })
      if (r.code !== 0) return null
      const { width, height } = JSON.parse(r.stdout)
      return sharp(await readFile(`${tmp}.rgba`), { raw: { width, height, channels: 4 }, limitInputPixels: opts.limitInputPixels })
    }
    if (genre === 'video' || ext === 'bmp') {
      const cadre = async (debut: string[]) => {
        const args = ['-n', '10', 'ffmpeg', '-v', 'error', '-nostdin', ...debut, '-i', `file:${src}`, '-frames:v', '1', '-vf', `scale='min(${t},iw)':-2`, '-y', `file:${tmp}.png`]
        await this.run('nice', args, { timeout: 30_000, killGroup: true })
        return existsSync(`${tmp}.png`)
      }
      if (!(genre === 'video' && (await cadre(['-ss', '1']))) && !(await cadre([]))) return null
      return sharp(await readFile(`${tmp}.png`), opts)
    }
    return genre === 'image' ? sharp(src, opts).rotate() : null
  }

  /** Au-delà de la limite, les moins utilisées partent. */
  async menage(): Promise<void> {
    if (!existsSync(this.dir)) return
    const l: Array<{ p: string; n: number; m: number }> = []
    for (const nom of await readdir(this.dir, { recursive: true })) {
      if (!/^..\/[0-9a-f]{40}\.webp$/.test(nom)) continue
      const p = join(this.dir, nom)
      const st = await stat(p).catch(() => null)
      if (st) l.push({ p, n: st.size, m: st.mtimeMs })
    }
    let total = l.reduce((s, x) => s + x.n, 0)
    for (const x of l.sort((a, b) => a.m - b.m)) {
      if (total <= this.maxOctets) break
      await rm(x.p, { force: true })
      total -= x.n
    }
  }
}
