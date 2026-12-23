import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AlbumCat, ArtisteCat, PisteCat } from '../types.ts'
import { artistePrincipal, decoupe, memeChanson, norm } from './appariement.ts'

/**
 * Le catalogue Deezer (gratuit, sans clé). L'écran ne voit jamais une adresse de Deezer : les images et les extraits
 * passent par Orbite, et seulement depuis les domaines de Deezer.
 */
const API = 'https://api.deezer.com'
const IMAGES = 'https://cdn-images.dzcdn.net/images'
export const PREFIXE_IMAGE = '/api/b/musique/catalogue/image'
const TAILLES = [96, 300, 800, 1000]
const GARDE_IMAGES = 60 * 86_400_000

type DzArtiste = { id: number; name: string; picture_medium?: string; nb_album?: number }
type DzAlbum = { id: number; title: string; md5_image?: string; cover_medium?: string; release_date?: string; nb_tracks?: number; record_type?: string; artist?: DzArtiste; genres?: { data?: { name: string }[] } }
type DzPiste = {
  id: number; title: string; duration: number; isrc?: string; preview?: string; track_position?: number; disk_number?: number
  release_date?: string; md5_image?: string; artist: DzArtiste; album?: DzAlbum; contributors?: DzArtiste[]
}
type Liste<T> = { data?: T[]; next?: string }

export class CatalogueMuet extends Error {}
export class PasTrouve extends Error {}

const annee = (d?: string) => (/^[1-9]\d{3}/.test(d ?? '') ? Number(d!.slice(0, 4)) : undefined)
/** Garde seulement les champs remplis. */
const plein = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
function image(type: 'cover' | 'artist', md5?: string, url?: string): string | undefined {
  const m = md5 && /^[0-9a-f]{32}$/.test(md5) ? md5 : /\/([0-9a-f]{32})\//.exec(url ?? '')?.[1]
  return m ? `${PREFIXE_IMAGE}/${type}/${m}` : undefined
}

export const versArtiste = (a: DzArtiste): ArtisteCat => plein({ cat: a.id, nom: a.name, image: image('artist', undefined, a.picture_medium), albums: a.nb_album })
export const versAlbum = (a: DzAlbum, artiste?: DzArtiste): AlbumCat => {
  const q = a.artist ?? artiste
  return plein({ cat: a.id, titre: a.title, artiste: q?.name ?? '', artisteCat: q?.id ?? 0, annee: annee(a.release_date), image: image('cover', a.md5_image, a.cover_medium), pistes: a.nb_tracks, genre: a.record_type })
}
export const versPiste = (p: DzPiste, album?: DzAlbum): PisteCat => {
  const al = p.album ?? album
  return plein({
    cat: p.id, titre: p.title, artiste: p.artist.name, artisteCat: p.artist.id, album: al?.title ?? '', albumCat: al?.id ?? 0, duree: p.duration,
    no: p.track_position || undefined, disque: p.disk_number || undefined, annee: annee(al?.release_date ?? album?.release_date ?? p.release_date), isrc: p.isrc || undefined,
    image: image('cover', al?.md5_image ?? p.md5_image, al?.cover_medium), extrait: !!p.preview,
  })
}

/** Seulement https et les domaines de Deezer. */
export function adresseDeezer(u: string | undefined): string | null {
  try {
    const x = new URL(u ?? '')
    return x.protocol === 'https:' && !x.port && !x.username && /(?:^|\.)dzcdn\.net$/.test(x.hostname) ? x.href : null
  } catch {
    return null
  }
}

export function makeCatalogue(d: { fetch: typeof fetch; now: () => number; dossier: string; attends?: (ms: number) => Promise<void> }) {
  const memoire = new Map<string, { a: number; v: unknown }>()
  const extraits = new Map<number, { a: number; url: string }>()

  async function lis<T>(chemin: string, o: { ttl: number; delai?: number; patient?: boolean }): Promise<T> {
    const m = memoire.get(chemin)
    if (m && d.now() - m.a < o.ttl) return m.v as T
    for (let essai = 0; ; essai++) {
      let v: T & { error?: { code?: number } }
      try {
        const r = await d.fetch(`${API}${chemin}`, { signal: AbortSignal.timeout(o.delai ?? 8_000), headers: { accept: 'application/json' } })
        if (!r.ok) throw new Error(String(r.status))
        v = await r.json()
      } catch {
        throw new CatalogueMuet('Le catalogue Deezer ne répond pas.')
      }
      if (v?.error?.code === 800) throw new PasTrouve('Deezer ne connaît pas cette page.')
      if (v?.error?.code === 4 && o.patient && essai < 4) {
        await (d.attends ?? ((ms) => new Promise((f) => setTimeout(f, ms))))(5_000) // 50 demandes par 5 secondes
        continue
      }
      if (v?.error) throw new CatalogueMuet('Le catalogue Deezer refuse de répondre.')
      memoire.delete(chemin)
      memoire.set(chemin, { a: d.now(), v })
      while (memoire.size > 150) memoire.delete(memoire.keys().next().value!)
      return v
    }
  }
  const HEURE = 3_600_000

  async function cherche(q: string, delai: number) {
    const e = encodeURIComponent(q)
    const [p, al, ar] = await Promise.all([
      lis<Liste<DzPiste>>(`/search?q=${e}&limit=25`, { ttl: HEURE / 6, delai }),
      lis<Liste<DzAlbum>>(`/search/album?q=${e}&limit=12`, { ttl: HEURE / 6, delai }).catch(() => ({ data: [] })),
      lis<Liste<DzArtiste>>(`/search/artist?q=${e}&limit=8`, { ttl: HEURE / 6, delai }).catch(() => ({ data: [] })),
    ])
    return { pistes: (p.data ?? []).map((x) => versPiste(x)), albums: (al.data ?? []).map((x) => versAlbum(x)), artistes: (ar.data ?? []).map(versArtiste) }
  }

  const ficheAlbum = (cat: number, patient = false) => lis<DzAlbum>(`/album/${cat}`, { ttl: HEURE, patient })
  async function album(cat: number, patient = false): Promise<{ album: AlbumCat; pistes: PisteCat[] }> {
    const [a, l] = await Promise.all([ficheAlbum(cat, patient), lis<Liste<DzPiste>>(`/album/${cat}/tracks?limit=500`, { ttl: HEURE, patient })])
    return { album: versAlbum(a), pistes: (l.data ?? []).map((p) => versPiste(p, a)) }
  }
  async function artiste(cat: number, patient = false): Promise<{ artiste: ArtisteCat; albums: AlbumCat[]; pistes: PisteCat[] }> {
    const [a, albums, top] = await Promise.all([
      lis<DzArtiste>(`/artist/${cat}`, { ttl: HEURE, patient }),
      lis<Liste<DzAlbum>>(`/artist/${cat}/albums?limit=500`, { ttl: HEURE, patient }),
      lis<Liste<DzPiste>>(`/artist/${cat}/top?limit=20`, { ttl: HEURE, patient }),
    ])
    return { artiste: versArtiste(a), albums: (albums.data ?? []).map((x) => versAlbum(x, a)).sort((x, y) => (y.annee ?? 0) - (x.annee ?? 0)), pistes: (top.data ?? []).map((x) => versPiste(x)) }
  }
  /** La fiche complète (numéro, disque, année, invités) : la recherche ne les donne pas. */
  async function piste(cat: number): Promise<{ piste: PisteCat; artistes: string[] }> {
    const p = await lis<DzPiste>(`/track/${cat}`, { ttl: 60_000, patient: true })
    return { piste: versPiste(p), artistes: [...new Set([p.artist.name, ...(p.contributors ?? []).map((c) => c.name)])] }
  }
  let prochain = 0
  /** Une chanson par son artiste et son titre (import d'une playlist). null : introuvable. */
  async function titre(artiste: string, nom: string): Promise<PisteCat | null> {
    const propre = (s: string) => s.replace(/["\s]+/g, ' ').trim()
    const a = propre(artistePrincipal(artiste))
    for (const q of [`artist:"${a}" track:"${propre(nom)}"`, `${a} ${decoupe(nom).base}`]) {
      // Deezer accepte 50 demandes par 5 secondes : une à la fois, espacées.
      const quand = Math.max(d.now(), prochain)
      prochain = quand + 110
      if (quand > d.now()) await (d.attends ?? ((ms) => new Promise((f) => setTimeout(f, ms))))(quand - d.now())
      const { data } = await lis<Liste<DzPiste>>(`/search?q=${encodeURIComponent(q)}&limit=15`, { ttl: HEURE, patient: true })
      const l = (data ?? []).map((x) => versPiste(x)).filter((p) => memeChanson(p, { artiste, titre: nom }))
      const mieux = l.find((p) => norm(p.titre) === norm(nom)) ?? l[0]
      if (mieux) return mieux
    }
    return null
  }
  /** Les noms des artistes proches, les plus proches d'abord. Vide : artiste inconnu. */
  async function proches(nom: string, delai: number): Promise<string[]> {
    const a = norm(nom)
    const o = { ttl: 24 * HEURE, delai }
    const { data } = await lis<Liste<DzArtiste>>(`/search/artist?q=${encodeURIComponent(nom)}&limit=8`, o)
    const lui = (data ?? []).find((x) => norm(x.name) === a)
    if (!lui) return []
    return ((await lis<Liste<DzArtiste>>(`/artist/${lui.id}/related?limit=50`, o)).data ?? []).map((x) => x.name)
  }
  async function infosAlbum(cat: number): Promise<{ album: AlbumCat; genre?: string }> {
    const a = await ficheAlbum(cat, true)
    return plein({ album: versAlbum(a), genre: a.genres?.data?.[0]?.name })
  }

  /** L'extrait de 30 s : l'adresse expire après 15 minutes, on la redemande à Deezer. */
  async function extrait(cat: number, range: string | undefined, signal: AbortSignal): Promise<Response> {
    for (let essai = 0; ; essai++) {
      let u = extraits.get(cat)
      if (!u || d.now() - u.a > 5 * 60_000) {
        const url = adresseDeezer((await lis<DzPiste>(`/track/${cat}`, { ttl: 0 })).preview)
        if (!url) throw new PasTrouve('Pas d’extrait pour cette chanson.')
        extraits.set(cat, (u = { a: d.now(), url }))
        while (extraits.size > 100) extraits.delete(extraits.keys().next().value!)
      }
      let r: Response
      try {
        r = await d.fetch(u.url, { headers: range ? { range } : {}, redirect: 'error', signal })
      } catch {
        throw new CatalogueMuet('L’extrait ne répond pas.')
      }
      if (r.status !== 403 || essai) return r
      void r.body?.cancel()
      extraits.delete(cat)
    }
  }

  let menage = 0
  /** Une image de Deezer, gardée sur le disque. null : introuvable. */
  async function imageDe(type: string, md5: string, t: number): Promise<Buffer | null> {
    if (!/^(?:cover|artist)$/.test(type) || !/^[0-9a-f]{32}$/.test(md5)) return null
    const taille = TAILLES.find((x) => x >= t) ?? 1000
    const f = join(d.dossier, `${type}-${md5}-${taille}.jpg`)
    const deja = await readFile(f).catch(() => null)
    if (deja) return deja
    let octets: Buffer
    try {
      const r = await d.fetch(`${IMAGES}/${type}/${md5}/${taille}x${taille}-000000-80-0-0.jpg`, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
      if (!r.ok || !(r.headers.get('content-type') ?? '').startsWith('image/jpeg')) return void r.body?.cancel(), null
      octets = Buffer.from(await r.arrayBuffer())
    } catch {
      return null
    }
    try {
      await mkdir(d.dossier, { recursive: true })
      const part = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.part`
      await writeFile(part, octets)
      await rename(part, f)
      if (d.now() - menage > 86_400_000) {
        menage = d.now()
        for (const x of await readdir(d.dossier)) {
          const s = await stat(join(d.dossier, x)).catch(() => null)
          if (s && s.mtimeMs < d.now() - GARDE_IMAGES) await rm(join(d.dossier, x), { force: true })
        }
      }
    } catch {
      /* pas de cache : l'image est quand même servie */
    }
    return octets
  }
  /** La pochette d'une piste, en grand, pour l'étiqueter. */
  const pochette = (p: PisteCat) => {
    const m = /\/(cover)\/([0-9a-f]{32})$/.exec(p.image ?? '')
    return m ? imageDe(m[1], m[2], 1000) : Promise.resolve(null)
  }

  return { cherche, album, artiste, piste, titre, proches, infosAlbum, extrait, image: imageDe, pochette }
}
export type Catalogue = ReturnType<typeof makeCatalogue>
