import type { Jellyfin } from './jellyfin.ts'
import { ficheDe, type Fiche } from './repertoire.ts'
import { cleArtiste, coeur, premier } from './texte.ts'

/** Ce que l’utilisateur écoute et aime, lu dans Jellyfin : sert au mix, à la radio, à la planète et aux demandes à Claude. */

export type Ecoute = { f: Fiche; ecoutes: number; /** ms, 0 : jamais */ le: number; aime: boolean; genres: string[]; artisteNom: string }
export type Ecoutes = ReturnType<typeof makeEcoutes>

const FRAIS = 10 * 60_000

export const cleChanson = (x: { artiste: string; titre: string }) => `${cleArtiste(x.artiste)}|${coeur(x.titre)}`

/** « Rap, Hip-Hop », « Alternative; Indie » : un genre à la fois. */
export const genresDe = (l: string[] | undefined) => [...new Set((l ?? []).flatMap((g) => g.split(/[;,/|]/)).map((g) => g.trim()).filter((g) => /\p{L}{2}/u.test(g)))]

/**
 * Garde une valeur ; périmée, elle est rendue tout de suite et refaite derrière. Seul le premier appel attend.
 * Une erreur n'est jamais gardée.
 */
export function perime<T>(now: () => number, duree: number, fais: () => Promise<T>) {
  let garde: { le: number; v: T } | null = null
  let enCours: Promise<T> | null = null
  function refais(): Promise<T> {
    enCours ??= fais().then((v) => ((garde = { le: now(), v }), v)).finally(() => (enCours = null))
    return enCours
  }
  return {
    lis(): Promise<T> {
      if (!garde) return refais()
      if (now() - garde.le >= duree) refais().catch(() => {})
      return Promise.resolve(garde.v)
    },
    /** La prochaine lecture rendra encore l'ancienne valeur, et la refera derrière. */
    vieillis: () => void (garde && (garde.le = -Infinity)),
  }
}

export function makeEcoutes(o: { jf: Jellyfin; now: () => number }) {
  async function lit(): Promise<Ecoute[]> {
    const q = { includeItemTypes: 'Audio', fields: 'Path,Genres', limit: 5000, enableTotalRecordCount: 'false' }
    const [joues, aimes] = await Promise.all([o.jf.items({ ...q, filters: 'IsPlayed', sortBy: 'DatePlayed', sortOrder: 'Descending' }), o.jf.items({ ...q, filters: 'IsFavorite' })])
    const out = new Map<string, Ecoute>()
    for (const i of [...joues.Items, ...aimes.Items]) {
      if (out.has(i.Id)) continue
      const f = ficheDe(i)
      out.set(i.Id, {
        f, ecoutes: i.UserData?.PlayCount ?? 0, le: Date.parse(i.UserData?.LastPlayedDate ?? '') || 0, aime: !!i.UserData?.IsFavorite, genres: genresDe(i.Genres),
        artisteNom: premier(i.ArtistItems?.[0]?.Name ?? i.Artists?.[0] ?? f.artiste),
      })
    }
    return [...out.values()]
  }
  const m = perime(o.now, FRAIS, lit)
  return {
    lis: m.lis,
    vieillis: m.vieillis,
    /** Les artistes les plus écoutés, le premier d'abord. */
    async artistes(n: number): Promise<string[]> {
      const p = new Map<string, { nom: string; n: number }>()
      for (const e of await m.lis()) {
        const k = cleArtiste(e.artisteNom)
        const x = p.get(k) ?? { nom: e.artisteNom, n: 0 }
        x.n += e.ecoutes + (e.aime ? 3 : 0)
        p.set(k, x)
      }
      return [...p.values()].sort((a, b) => b.n - a.n).slice(0, n).map((x) => x.nom)
    },
  }
}
