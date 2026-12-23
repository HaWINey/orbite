/**
 * L'aperçu JPEG que l'appareil photo range dans chaque RAW : on le lit sans développer le fichier (quelques Mo lus
 * au lieu de 25 à 60). ARW, CR2, NEF, DNG… sont des TIFF ; CR3 est une boîte ISO avec une étiquette « PRVW ».
 */
import { open, type FileHandle } from 'node:fs/promises'

export type ApercuRaw = { jpeg: Buffer; orientation: number }
const MAX = 80 * 1024 * 1024

async function lire(f: FileHandle, pos: number, n: number): Promise<Buffer> {
  const b = Buffer.alloc(n)
  const { bytesRead } = await f.read(b, 0, n, pos)
  return b.subarray(0, bytesRead)
}

/** Un JPEG affichable (SOF0 à SOF2), pas les données brutes compressées en JPEG sans perte (SOF3). */
function affichable(b: Buffer): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false
  let i = 2
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) return false
    const m = b[i + 1]
    if (m === 0xff) {
      i++
      continue
    }
    if (m >= 0xc0 && m <= 0xc2) return true
    if (m === 0xc3 || m === 0xda) return false
    i += 2 + b.readUInt16BE(i + 2)
  }
  return i >= b.length // l'en-tête lu ne va pas plus loin (gros EXIF) : on lui fait confiance
}

async function deTiff(f: FileHandle, le: boolean): Promise<ApercuRaw | null> {
  const u16 = (b: Buffer, o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o))
  const u32 = (b: Buffer, o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o))
  const file = [u32(await lire(f, 4, 4), 0)]
  const vus = new Set<number>()
  const candidats: Array<{ pos: number; len: number }> = []
  let orientation = 0
  while (file.length && vus.size < 24) {
    const pos = file.shift()!
    if (!pos || vus.has(pos)) continue
    vus.add(pos)
    const tete = await lire(f, pos, 2)
    if (tete.length < 2) continue
    const n = u16(tete, 0)
    if (n > 1000) continue
    const b = await lire(f, pos + 2, n * 12 + 4)
    if (b.length < n * 12) continue
    const tag = new Map<number, number[]>()
    for (let i = 0; i < n; i++) {
      const o = i * 12
      const id = u16(b, o)
      if (![0x103, 0x111, 0x112, 0x117, 0x14a, 0x201, 0x202].includes(id)) continue
      const type = u16(b, o + 2)
      const nb = Math.min(u32(b, o + 4), 16)
      const t = type === 3 ? 2 : 4
      const src = nb * t <= 4 ? b.subarray(o + 8, o + 12) : await lire(f, u32(b, o + 8), nb * t)
      if (src.length < nb * t) continue
      tag.set(id, Array.from({ length: nb }, (_, k) => (t === 2 ? u16(src, k * 2) : u32(src, k * 4))))
    }
    orientation ||= tag.get(0x112)?.[0] ?? 0
    const un = (k: number) => (tag.get(k)?.length === 1 ? tag.get(k)![0] : 0)
    if (un(0x201) && un(0x202)) candidats.push({ pos: un(0x201), len: un(0x202) })
    if ([6, 7].includes(un(0x103)) && un(0x111) && un(0x117)) candidats.push({ pos: un(0x111), len: un(0x117) })
    file.push(...(tag.get(0x14a) ?? []))
    if (b.length >= n * 12 + 4) file.push(u32(b, n * 12))
  }
  for (const c of candidats.sort((a, b) => b.len - a.len)) {
    if (c.len > MAX || !affichable(await lire(f, c.pos, Math.min(c.len, 65536)))) continue
    return { jpeg: await lire(f, c.pos, c.len), orientation: orientation || 1 }
  }
  return null
}

async function deCr3(f: FileHandle): Promise<ApercuRaw | null> {
  const b = await lire(f, 0, 4 * 1024 * 1024)
  const p = b.indexOf('PRVW', 0, 'latin1')
  if (p < 0) return null
  const debut = b.indexOf(Buffer.from([0xff, 0xd8, 0xff]), p)
  if (debut < 0 || debut - p > 64) return null
  // La boîte CMT1 contient un petit TIFF avec l'orientation.
  let orientation = 1
  const c = b.indexOf('CMT1', 0, 'latin1')
  if (c > 0) {
    const t = b.subarray(c + 4)
    const le = t.toString('latin1', 0, 2) === 'II'
    const r16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o))
    const ifd = le ? t.readUInt32LE(4) : t.readUInt32BE(4)
    if (ifd < 4096) for (let i = 0; i < Math.min(r16(ifd), 60); i++) if (r16(ifd + 2 + i * 12) === 0x112) orientation = r16(ifd + 10 + i * 12)
  }
  return { jpeg: await lire(f, debut, b.readUInt32BE(debut - 4)), orientation }
}

export async function apercuRaw(path: string): Promise<ApercuRaw | null> {
  const f = await open(path, 'r')
  try {
    const t = await lire(f, 0, 12)
    if (t.length < 12) return null
    const ordre = t.toString('latin1', 0, 2)
    if (ordre === 'II' || ordre === 'MM') return await deTiff(f, ordre === 'II')
    return t.toString('latin1', 4, 11) === 'ftypcrx' ? await deCr3(f) : null
  } catch (e) {
    if (e instanceof RangeError) return null // fichier abîmé
    throw e
  } finally {
    await f.close()
  }
}
