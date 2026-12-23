import { genresDe, type Sujet } from './themes.ts'
import type { Sorte } from './types.ts'

/** Plex, Seerr, Radarr et Sonarr. Les clés partent en en-tête, jamais dans une adresse ni dans un message. */
export class SourceError extends Error {
  constructor(public qui: string, public statut: number, detail = '') {
    super(!statut ? `${qui} ne répond pas.` : qui === 'Seerr' && /^unable to retrieve/i.test(detail) ? 'La base de données des films ne répond pas pour l’instant. Réessaie dans une minute.' : `${qui} a refusé (${statut})${detail ? ` : ${detail.replace(/\.+$/, '')}` : ''}.`)
  }
}

export type Reglages = { plex: string; plexUrl: string; seerr: string; seerrUrl: string; radarr: string; radarrUrl: string; sonarr: string; sonarrUrl: string }

/** Un titre connu d'Orbite, avec ce qui sert aux suggestions. */
export type Oeuvre = Sujet & {
  cle: string
  tmdb: number
  titre: string
  plex?: string
  vignette?: string
  tmdbAffiche?: string
  /** Vu, ou commencé pour une série. */
  vu: boolean
  avance?: number
  suivi?: boolean
  bande?: string
}
export type Lecture = { plex: string; quand: number }

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms))
const pct = (v: unknown) => (typeof v === 'number' && v > 0 ? Math.round(v * 10) / 10 : undefined)
const dernier = (u: unknown) => (typeof u === 'string' ? u.match(/\/([A-Za-z0-9_-]+\.(?:jpg|png|webp))$/)?.[1] : undefined)

/** Seerr perd parfois TMDB de vue quelques secondes (DNS) : on insiste un peu avant d'abandonner. */
const PAUSES = [700, 1500, 3000]

export function makeSources(r: Reglages, fetch: typeof globalThis.fetch, pauses = PAUSES) {
  async function json(qui: string, url: string, headers: Record<string, string>, init: RequestInit = {}): Promise<any> {
    const lire = !init.method || init.method === 'GET'
    for (let essai = 0; ; essai++) {
      let res: Response
      try {
        res = await fetch(url, { ...init, headers: { accept: 'application/json', ...headers, ...(init.body ? { 'content-type': 'application/json' } : {}) }, signal: init.signal ?? AbortSignal.timeout(20_000) })
      } catch {
        if (lire && essai < 1) { await attendre(400); continue }
        throw new SourceError(qui, 0)
      }
      if (res.ok) {
        // Une suppression peut répondre sans rien dire.
        if (lire) return res.json()
        const texte = await res.text()
        return texte ? JSON.parse(texte) : null
      }
      // Seerr répond 500 quand TMDB a un raté passager : on redemande, jamais pour une écriture.
      if (lire && res.status >= 500 && essai < (qui === 'Seerr' ? pauses.length : 1)) { void res.body?.cancel(); await attendre(pauses[essai] ?? 700); continue }
      const corps = await res.json().catch(() => null)
      throw new SourceError(qui, res.status, typeof corps?.message === 'string' ? corps.message.slice(0, 160) : '')
    }
  }
  const plexTetes = { 'x-plex-token': r.plex, 'x-plex-client-identifier': 'orbite-cinema', 'x-plex-product': 'Orbite' }
  const plex = (chemin: string, init?: RequestInit) => json('Plex', r.plexUrl + chemin, plexTetes, init).then((j) => j?.MediaContainer ?? {})
  const seerr = (chemin: string, init?: RequestInit) => json('Seerr', `${r.seerrUrl}/api/v1${chemin}`, { 'x-api-key': r.seerr }, init)
  const radarr = (chemin: string, init?: RequestInit) => json('Radarr', `${r.radarrUrl}/api/v3${chemin}`, { 'x-api-key': r.radarr }, init)
  const sonarr = (chemin: string, init?: RequestInit) => json('Sonarr', `${r.sonarrUrl}/api/v3${chemin}`, { 'x-api-key': r.sonarr }, init)

  async function bibliotheque(): Promise<{ oeuvres: Oeuvre[]; notes: string[] }> {
    const sections = ((await plex('/library/sections')).Directory ?? []).filter((d: any) => d.type === 'movie' || d.type === 'show')
    const notes: string[] = []
    const doux = (qui: string, p: Promise<any>) => p.catch(() => (notes.push(`${qui} ne répond pas`), []))
    const [listes, films, series] = await Promise.all([
      Promise.all(sections.map((d: any) => plex(`/library/sections/${encodeURIComponent(d.key)}/all?includeGuids=1`).then((c) => c.Metadata ?? []))),
      doux('Radarr', radarr('/movie')),
      doux('Sonarr', sonarr('/series')),
    ])
    const parCle = new Map<string, Oeuvre>()
    const ajoute = (sorte: Sorte, x: any) => {
      if (!x.tmdbId) return
      const image = (x.images ?? []).find((i: any) => i.coverType === 'poster')
      const o: Oeuvre = {
        cle: `${sorte}:${x.tmdbId}`, sorte, tmdb: x.tmdbId, titre: x.title, annee: x.year || undefined, genres: genresDe(x.genres ?? []),
        mots: (x.keywords ?? []).map((k: string) => k.toLowerCase()), duree: x.runtime || undefined, note: pct(x.ratings?.tmdb?.value ?? x.ratings?.value),
        vu: false, suivi: !!x.monitored, tmdbAffiche: sorte === 'film' ? dernier(image?.remoteUrl) : undefined, bande: x.youTubeTrailerId || undefined,
      }
      parCle.set(o.cle, o)
    }
    for (const x of films) ajoute('film', x)
    for (const x of series) ajoute('serie', x)
    for (const p of listes.flat() as any[]) {
      const tmdb = Number((p.Guid ?? []).map((x: any) => String(x.id).match(/^tmdb:\/\/(\d+)$/)?.[1]).find(Boolean))
      if (!tmdb) continue
      const sorte: Sorte = p.type === 'show' ? 'serie' : 'film'
      const cle = `${sorte}:${tmdb}`
      const base = parCle.get(cle)
      const commence = sorte === 'serie' ? (p.viewedLeafCount ?? 0) > 0 : !!p.viewCount
      parCle.set(cle, {
        cle, sorte, tmdb, titre: p.title, annee: p.year, mots: base?.mots ?? [], suivi: base?.suivi, bande: base?.bande, tmdbAffiche: base?.tmdbAffiche,
        genres: [...new Set([...(base?.genres ?? []), ...genresDe((p.Genre ?? []).map((x: any) => x.tag))])],
        duree: base?.duree ?? (p.duration ? Math.round(p.duration / 60_000) : undefined),
        note: base?.note ?? pct(p.audienceRating ?? p.rating), ajoute: p.addedAt ? p.addedAt * 1000 : undefined,
        plex: String(p.ratingKey), vignette: String(p.thumb ?? '').match(/(\d+)$/)?.[1], vu: commence,
        ...(p.viewOffset && p.duration ? { avance: p.viewOffset / p.duration } : {}),
      })
    }
    return { oeuvres: [...parCle.values()], notes }
  }

  /** Les lectures du compte principal seulement : celles des autres comptes ne sont jamais gardées. */
  async function historique(): Promise<Lecture[]> {
    const c = await plex('/status/sessions/history/all?accountID=1&sort=viewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=2000')
    return (c.Metadata ?? [])
      .filter((x: any) => x.accountID === 1)
      .map((x: any) => ({ plex: String(x.type === 'episode' ? (x.grandparentKey ?? '').split('/').pop() : x.ratingKey), quand: (x.viewedAt ?? 0) * 1000 }))
      .filter((x: Lecture) => /^\d+$/.test(x.plex))
  }

  return { plex, seerr, radarr, sonarr, bibliotheque, historique, plexTetes }
}
export type Sources = ReturnType<typeof makeSources>
