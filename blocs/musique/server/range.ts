import { mkdir, open, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join, resolve, sep } from 'node:path'
import type { Run } from '../../../server/src/types.ts'
import type { Qualite } from '../types.ts'
import { decoupe, dureeOk, norm, ressemblance, versions, type Cible } from './appariement.ts'

/**
 * Vérifier un fichier téléchargé, puis le ranger dans la bibliothèque avec les bonnes étiquettes, sans réencoder.
 * On écrit à côté puis on renomme ; un fichier existant n'est jamais remplacé (suffixe « (2) »).
 */

/** Ce fichier-là ne convient pas : on en essaie un autre. */
export class FichierRefuse extends Error {}

/** Le vrai chemin de `p` s'il est bien dans `racine` (liens symboliques suivis), sinon null. */
export async function dansRacine(racine: string, p: string): Promise<string | null> {
  try {
    const r = await realpath(racine), v = await realpath(p)
    return v.startsWith(r + sep) ? v : null
  } catch {
    return null
  }
}

/** Un nom de fichier ou de dossier sûr : ni séparateur, ni « .. », ni nom trop long (en octets). */
export function nomSur(s: string, max = 120): string {
  let n = s
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  while (Buffer.byteLength(n) > max) n = [...n].slice(0, -1).join('')
  return n.trim().replace(/[.\s]+$/, '') || 'inconnu'
}

export type Etiquettes = {
  titre: string
  artiste: string
  album: string
  artisteAlbum: string
  annee?: number
  no?: number
  pistes?: number
  disque?: number
  isrc?: string
  genre?: string
}
export type Verifie = { ext: 'flac' | 'mp3' | 'm4a'; qualite: Qualite; duree: number }

type Sonde = {
  streams?: { codec_type?: string; codec_name?: string; bit_rate?: string; tags?: Record<string, string> }[]
  format?: { duration?: string; bit_rate?: string; tags?: Record<string, string> }
}

export function makeRange(d: { run: Run; musique: string; tmp: string }) {
  async function sonde(f: string): Promise<Sonde> {
    const r = await d.run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', f], { timeout: 60_000 })
    if (r.code !== 0) throw new FichierRefuse('Fichier illisible.')
    try {
      return JSON.parse(r.stdout) as Sonde
    } catch {
      throw new FichierRefuse('Fichier illisible.')
    }
  }

  /** Le bon format, la bonne durée, la bonne chanson, et tout le son décodable. */
  async function verifie(f: string, c: Cible, attendu: 'flac' | 'mp3' | 'youtube'): Promise<Verifie> {
    const s = await sonde(f)
    const son = s.streams?.find((x) => x.codec_type === 'audio')
    const codec = son?.codec_name ?? ''
    const ext = codec === 'flac' ? 'flac' : codec === 'mp3' ? 'mp3' : codec === 'aac' ? 'm4a' : null
    if (!ext || (attendu === 'youtube' ? ext !== 'm4a' : ext !== attendu)) throw new FichierRefuse(`Mauvais format (${codec || 'pas de son'}).`)
    const annonce = Number(s.format?.duration ?? 0)
    if (!annonce || !dureeOk(annonce, c.duree)) throw new FichierRefuse(`Mauvaise durée (${Math.round(annonce)} s au lieu de ${c.duree} s).`)

    if (attendu !== 'youtube') {
      const tags = Object.fromEntries(Object.entries({ ...son?.tags, ...s.format?.tags }).map(([k, v]) => [k.toLowerCase(), v]))
      const voulu = decoupe(c.titre), dit = tags.title ? decoupe(tags.title) : null
      if (dit?.base) {
        const permis = new Set([...voulu.versions, ...versions(norm(c.album))])
        for (const v of dit.versions) if (!permis.has(v)) throw new FichierRefuse(`Autre version (${v}).`)
        const a = dit.base.replace(/ /g, ''), b = voulu.base.replace(/ /g, '')
        if (!a.includes(b) && !b.includes(a) && ressemblance(a, b) < 0.5) throw new FichierRefuse('Ses étiquettes disent une autre chanson.')
      }
    }

    // Tout décoder : un FLAC coupé en route garde la bonne durée dans son en-tête.
    const r = await d.run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-nostats', '-progress', 'pipe:1', '-i', f, '-map', '0:a:0', '-f', 'null', '-'], { timeout: 5 * 60_000 })
    const joue = Number([...r.stdout.matchAll(/^out_time_us=(\d+)/gm)].at(-1)?.[1] ?? 0) / 1e6
    if (r.code !== 0 || /invalid data|error while decoding|decode_frame|crc/i.test(r.stderr)) throw new FichierRefuse('Fichier abîmé.')
    if (!dureeOk(joue, c.duree)) throw new FichierRefuse('Fichier incomplet.')

    const debit = Number(son?.bit_rate ?? s.format?.bit_rate ?? 0) / 1000
    if (ext === 'mp3' && debit < 250) throw new FichierRefuse(`Débit trop bas (${Math.round(debit)} kbit/s).`)
    return { ext, duree: annonce, qualite: attendu === 'youtube' ? 'youtube' : ext === 'flac' ? 'flac' : '320' }
  }

  /** Un dossier qui existe déjà sous un nom équivalent (« AC DC », « AC-DC ») est repris. */
  async function dossier(parent: string, voulu: string, pareil: (nom: string) => boolean): Promise<string> {
    const noms = (await readdir(parent, { withFileTypes: true }).catch(() => [])).filter((x) => x.isDirectory()).map((x) => x.name)
    return join(parent, noms.includes(voulu) ? voulu : (noms.find(pareil) ?? voulu))
  }

  /** Copie le fichier dans la bibliothèque et rend son nouveau chemin. L'original reste où il est. */
  async function range(src: string, e: Etiquettes, v: Verifie, o: { youtube?: boolean; pochette?: Buffer | null; signal?: AbortSignal } = {}): Promise<string> {
    const racine = resolve(d.musique)
    if (!(await stat(racine).catch(() => null))?.isDirectory()) throw new Error('Le dossier de musique est introuvable (NAS débranché ?).')
    const nomArtiste = nomSur(o.youtube ? e.artiste : e.artisteAlbum)
    const nArtiste = norm(nomArtiste)
    const dArtiste = await dossier(racine, nomArtiste, (n) => nArtiste !== '' && norm(n) === nArtiste)
    let cible: string, nom: string
    if (o.youtube) {
      cible = join(dArtiste, 'Singles (YouTube)')
      nom = nomSur(`${e.artiste} - ${e.titre}`, 200)
    } else {
      const nAlbum = norm(e.album)
      const nomAlbum = nomSur(e.album, 180) + (e.annee ? ` (${e.annee})` : '')
      cible = await dossier(dArtiste, nomAlbum, (n) => nAlbum !== '' && n !== 'Singles (YouTube)' && norm(n.replace(/\s*\((?:19|20)\d\d\)$/, '')) === nAlbum)
      if ((e.disque ?? 1) > 1) cible = join(cible, `CD ${String(e.disque).padStart(2, '0')}`)
      const no = e.no ? ` - ${String(e.no).padStart(2, '0')}` : ''
      nom = `${nomSur(e.artisteAlbum, 60)} - ${nomSur(e.album, 60)}${no} - ${nomSur(e.titre, 100)}`
    }
    if (!resolve(cible).startsWith(racine + sep)) throw new Error('Nom de dossier refusé.')

    await mkdir(d.tmp, { recursive: true })
    const image = join(d.tmp, `${randomUUID()}.jpg`)
    const part = join(cible, `.${randomUUID()}.orbite-part`)
    const tags: [string, string | undefined][] = [
      ['title', e.titre], ['artist', e.artiste], ['album', e.album], ['album_artist', e.artisteAlbum], ['date', e.annee ? String(e.annee) : undefined],
      ['track', e.no ? (e.pistes ? `${e.no}/${e.pistes}` : String(e.no)) : undefined], ['disc', e.disque ? String(e.disque) : undefined],
      [v.ext === 'mp3' ? 'TSRC' : 'ISRC', e.isrc], ['genre', e.genre],
    ]
    try {
      if (o.pochette?.length) await writeFile(image, o.pochette)
      await mkdir(cible, { recursive: true })
      const copie = (avecImage: boolean) =>
        d.run(
          'ffmpeg',
          [
            '-nostdin', '-v', 'error', '-y', '-i', src, ...(avecImage ? ['-i', image] : []),
            '-map', '0:a:0', ...(avecImage ? ['-map', '1:v:0', '-disposition:v:0', 'attached_pic', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)'] : []),
            '-c', 'copy', '-map_metadata', '-1',
            ...tags.flatMap(([k, x]) => (x ? ['-metadata', `${k}=${x}`] : [])),
            ...(v.ext === 'mp3' ? ['-id3v2_version', '3'] : v.ext === 'm4a' ? ['-movflags', '+faststart'] : []),
            '-f', v.ext === 'm4a' ? 'ipod' : v.ext, part,
          ],
          { timeout: 5 * 60_000 },
        )
      let r = await copie(!!o.pochette?.length)
      if (r.code !== 0 && o.pochette?.length) r = await copie(false) // une image étrange ne doit pas bloquer la chanson
      if (r.code !== 0) throw new Error(`Je n’arrive pas à ranger le fichier : ${r.stderr.trim().slice(0, 160)}`)
      const fait = Number((await sonde(part)).format?.duration ?? 0)
      if (Math.abs(fait - v.duree) > 1) throw new Error('La copie rangée est incomplète.')
      o.signal?.throwIfAborted()

      for (let i = 1; i < 100; i++) {
        const dest = join(cible, `${nom}${i > 1 ? ` (${i})` : ''}.${v.ext}`)
        try {
          await (await open(dest, 'wx')).close() // réserve le nom : échoue si le fichier existe déjà
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
          throw err
        }
        try {
          await rename(part, dest)
        } catch (err) {
          await rm(dest, { force: true }) // notre réservation vide
          throw err
        }
        return dest
      }
      throw new Error('Trop de fichiers du même nom.')
    } finally {
      await Promise.all([rm(part, { force: true }), rm(image, { force: true })])
    }
  }

  return { verifie, range }
}
export type Range = ReturnType<typeof makeRange>
