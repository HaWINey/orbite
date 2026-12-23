import { open, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as souffle } from 'node:timers/promises'
import type { Run } from '../../../server/src/types.ts'
import type { Onde } from '../types.ts'
import { ecrire, menage, touche } from './cache.ts'

/**
 * Le spectre d'une chanson, calculé d'avance : 20 images par seconde, 24 bandes logarithmiques, un octet chacune.
 * ffmpeg décode vers un fichier temporaire (ctx.run ne rend que du texte), puis la FFT se fait ici, par petits morceaux
 * pour ne pas bloquer Orbite. Une chanson à la fois, en priorité basse ; le résultat reste sur disque.
 */

export const IPS = 20
export const BANDES = 24
export const TAUX = 22_050
const FFT = 2048
const BAS = 40
const HAUT = 10_500
const LIMITE = 300e6
/** Trois heures au plus : au-delà, le reste de la piste n'a pas de spectre. */
const MAX_S = 3 * 3600

/* ---------- FFT (radix 2, sur place) ---------- */

const cosT = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FFT))
const sinT = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / FFT))
const HANN = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT))
const INVERSE = Uint16Array.from({ length: FFT }, (_, i) => {
  let r = 0
  for (let b = 1, x = i; b < FFT; b <<= 1, x >>= 1) r = (r << 1) | (x & 1)
  return r
})

function fft(re: Float64Array, im: Float64Array) {
  for (let i = 0; i < FFT; i++) {
    const j = INVERSE[i]
    if (j > i) {
      const t = re[i]
      re[i] = re[j]
      re[j] = t
    }
  }
  for (let taille = 2; taille <= FFT; taille <<= 1) {
    const demi = taille >> 1
    const pas = FFT / taille
    for (let d = 0; d < FFT; d += taille) {
      for (let k = 0, t = 0; k < demi; k++, t += pas) {
        const a = d + k
        const b = a + demi
        const r = re[b] * cosT[t] + im[b] * sinT[t]
        const i = im[b] * cosT[t] - re[b] * sinT[t]
        re[b] = re[a] - r
        im[b] = im[a] - i
        re[a] += r
        im[a] += i
      }
    }
  }
}

/** Les cases de la FFT de chaque bande : [début, fin[, au moins une case, sans trou ni recouvrement. */
export const CASES: [number, number][] = (() => {
  const out: [number, number][] = []
  let debut = Math.round((BAS * FFT) / TAUX)
  for (let b = 1; b <= BANDES; b++) {
    const fin = Math.max(debut + 1, Math.round((BAS * (HAUT / BAS) ** (b / BANDES) * FFT) / TAUX))
    out.push([debut, fin])
    debut = fin
  }
  return out
})()

/* ---------- Du son aux décibels, des décibels aux octets ---------- */

/** Lit les échantillons (16 bits, mono) et rend images × BANDES décibels. `lis(de, tampon)` rend le nombre d'octets lus. */
export async function decibels(octets: number, lis: (de: number, tampon: Buffer) => Promise<number>): Promise<Float32Array> {
  const n = Math.floor(octets / 2)
  const images = Math.ceil((n / TAUX) * IPS)
  const out = new Float32Array(images * BANDES).fill(-120)
  const re = new Float64Array(FFT)
  const im = new Float64Array(FFT)
  const LOT = 40
  const tampon = Buffer.alloc((Math.ceil((LOT * TAUX) / IPS) + FFT + 2) * 2)
  for (let i0 = 0; i0 < images; i0 += LOT) {
    // La fenêtre est centrée sur l'instant de l'image : le dessin colle à la musique.
    const base = Math.max(0, Math.round((i0 * TAUX) / IPS) - FFT / 2)
    const lus = Math.floor((await lis(base * 2, tampon)) / 2)
    for (let i = i0; i < Math.min(images, i0 + LOT); i++) {
      const centre = Math.round((i * TAUX) / IPS)
      let vide = true
      for (let k = 0; k < FFT; k++) {
        const p = centre - FFT / 2 + k - base
        const v = p >= 0 && p < lus ? tampon.readInt16LE(p * 2) / 32768 : 0
        if (v) vide = false
        re[k] = v * HANN[k]
      }
      if (vide) continue
      im.fill(0)
      fft(re, im)
      for (let b = 0; b < BANDES; b++) {
        const [d, f] = CASES[b]
        let e = 0
        for (let c = d; c < f; c++) e += re[c] * re[c] + im[c] * im[c]
        // (FFT / 4)² : l'énergie d'un son pur à pleine échelle avec cette fenêtre, donc 0 dB au maximum.
        out[i * BANDES + b] = Math.max(-120, 10 * Math.log10(e / (FFT / 4) ** 2 + 1e-12))
      }
    }
    await souffle()
  }
  return out
}

/** La valeur sous laquelle se trouve la part `p` des décibels d'une bande (ou de toutes), au demi-décibel près. */
function centile(db: Float32Array, p: number, bande = -1): number {
  const h = new Uint32Array(280)
  let n = 0
  for (let i = bande < 0 ? 0 : bande; i < db.length; i += bande < 0 ? 1 : BANDES) {
    if (db[i] < -90) continue // le silence ne compte pas
    h[Math.min(279, Math.floor((db[i] + 120) * 2))]++
    n++
  }
  if (!n) return -120
  let vu = 0
  for (let k = 0; k < 280; k++) if ((vu += h[k]) >= n * p) return k / 2 - 120
  return 20
}

/**
 * Étale les décibels sur 0 à 255. Les aigus sont toujours plus faibles que les graves : chaque bande est mesurée surtout
 * contre elle-même, un peu contre l'ensemble, pour que tout le dessin bouge sans mentir sur la chanson.
 */
export function etale(db: Float32Array): Uint8Array {
  const out = new Uint8Array(db.length)
  const hauts = Array.from({ length: BANDES }, (_, b) => centile(db, 0.98, b))
  const plafond = Math.max(...hauts)
  if (plafond < -70) return out
  for (let b = 0; b < BANDES; b++) {
    const haut = Math.max(plafond - 60, hauts[b]) * 0.85 + plafond * 0.15
    const milieu = centile(db, 0.25, b)
    const ecart = Math.min(42, Math.max(16, (haut - milieu) * 1.5))
    for (let i = b; i < db.length; i += BANDES) {
      const v = (db[i] - (haut - ecart)) / ecart
      out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(255 * v ** 1.25)
    }
  }
  return out
}

/* ---------- Le service ---------- */

export type Ondes = ReturnType<typeof makeOndes>

export function makeOndes(o: { dir: string; run: Run; now: () => number; limite?: number }) {
  type Travail = { id: string; source: string; signaux: AbortSignal[]; fini: Promise<Uint8Array>; ok: (v: Uint8Array) => void; non: (e: unknown) => void }
  const file: Travail[] = []
  const actifs = new Map<string, Travail>()
  let occupe = false
  let faites = 0

  async function calcule(id: string, source: string): Promise<Uint8Array> {
    const pcm = join(o.dir, `${id}.pcm.part`)
    try {
      await ecrire(pcm, '')
      const r = await o.run(
        'nice',
        [
          '-n', '19', 'ffmpeg', '-nostdin', '-v', 'error', '-y', '-threads', '1', '-i', `file:${source}`,
          '-map', '0:a:0', '-t', String(MAX_S), '-ac', '1', '-ar', String(TAUX), '-f', 's16le', `file:${pcm}`,
        ],
        { timeout: 5 * 60_000 },
      )
      const taille = (await stat(pcm)).size
      // Un fichier un peu abîmé donne quand même du son : on garde ce qui a été décodé.
      if (r.code !== 0 && taille < TAUX * 2) throw new Error(r.stderr.trim().slice(0, 200) || `ffmpeg : code ${r.code}`)
      if (taille < 2) throw new Error('aucun son décodé')
      const h = await open(pcm)
      try {
        return etale(await decibels(taille, async (de, tampon) => (await h.read(tampon, 0, tampon.length, de)).bytesRead))
      } finally {
        await h.close()
      }
    } finally {
      await rm(pcm, { force: true })
    }
  }

  async function avance() {
    if (occupe) return
    occupe = true
    try {
      // La dernière demandée passe d'abord : c'est celle que l’utilisateur écoute.
      for (let t = file.pop(); t; t = file.pop()) {
        if (t.signaux.every((s) => s.aborted)) {
          actifs.delete(t.id)
          t.non(new Error('plus personne ne regarde'))
          continue
        }
        try {
          const d = await calcule(t.id, t.source)
          await ecrire(join(o.dir, `${t.id}.onde`), d)
          if (++faites % 20 === 0) await menage(o.dir, o.limite ?? LIMITE)
          t.ok(d)
        } catch (e) {
          t.non(e)
        } finally {
          actifs.delete(t.id)
        }
      }
    } finally {
      occupe = false
    }
  }

  return {
    /** `id` : 32 hexadécimaux, déjà vérifié. `source` : le fichier sur l'hôte, jamais donné par la page. */
    async lis(id: string, source: string, signal: AbortSignal): Promise<Onde> {
      const chemin = join(o.dir, `${id}.onde`)
      const [cache, son] = await Promise.all([stat(chemin).catch(() => null), stat(source).catch(() => null)])
      let d: Uint8Array | null = null
      if (cache && cache.size % BANDES === 0 && !(son && son.mtimeMs > cache.mtimeMs)) {
        d = await readFile(chemin)
        void touche(chemin, o.now())
      }
      if (!d) {
        let t = actifs.get(id)
        if (!t) {
          let ok!: Travail['ok'], non!: Travail['non']
          const fini = new Promise<Uint8Array>((a, b) => ((ok = a), (non = b)))
          t = { id, source, signaux: [], fini, ok, non }
          actifs.set(id, t)
          file.push(t)
        }
        t.signaux.push(signal)
        void avance()
        d = await t.fini
      }
      return { ips: IPS, bandes: BANDES, d: Buffer.from(d.buffer, d.byteOffset, d.byteLength).toString('base64') }
    },
  }
}
