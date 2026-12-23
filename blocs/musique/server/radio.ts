import type { Piste } from '../types.ts'
import type { Catalogue } from './catalogue.ts'
import { cleChanson, genresDe, type Ecoute, type Ecoutes } from './ecoutes.ts'
import { ErreurJellyfin, lireId, type Jellyfin } from './jellyfin.ts'
import { Refus } from './manifestes.ts'
import { suite, type Entree, type Rng } from './melange.ts'
import { ficheDe, rang, type Fiche, type Repertoire } from './repertoire.ts'
import { cleArtiste, norme, premier } from './texte.ts'

/** POST /radio : 25 titres de la bibliothèque proches d'une piste. Sans Claude. */

const LOT = 25
const DELAI_DEEZER = 2_500

/** Trop larges pour dire que deux chansons se ressemblent. */
const VAGUES = new Set('pop rock music musique other autre divers various alternative alternatif soundtrack world indie misc unknown dance vocal international'.split(' '))

const precisDe = (l: string[] | undefined) => new Set(genresDe(l).map(norme).filter((g) => !VAGUES.has(g)))

/** Une chanson une seule fois, dans sa meilleure copie. */
export function uniques(l: Iterable<Fiche>): Fiche[] {
  const m = new Map<string, Fiche>()
  for (const f of l) {
    const k = cleChanson(f)
    const v = m.get(k)
    if (!v || rang(f) > rang(v)) m.set(k, f)
  }
  return [...m.values()]
}
export const entreeDe = (f: Fiche): Entree => ({ id: f.id, artiste: cleArtiste(f.artiste), album: f.albumId })

/** Pige au hasard, les plus lourds plus souvent, `max` par artiste. */
export function pige<T extends { f: Fiche; poids: number }>(l: T[], n: number, max: number, rng: Rng, deja = new Map<string, number>()): T[] {
  const out: T[] = []
  for (const { x } of l.map((x) => ({ x, r: Math.log(1 - rng()) / x.poids })).sort((a, b) => b.r - a.r)) {
    if (out.length >= n) break
    const k = cleArtiste(x.f.artiste)
    const c = deja.get(k) ?? 0
    if (c >= max) continue
    deja.set(k, c + 1)
    out.push(x)
  }
  return out
}

/** Mélange sans jamais deux fois de suite le même artiste : ce qui ne peut pas être séparé est laissé de côté. */
export function enOrdre(l: Fiche[], rng: Rng, avant?: Fiche): Fiche[] {
  const parId = new Map(l.map((f) => [f.id, f]))
  let prec = avant && cleArtiste(avant.artiste)
  return suite(l.map(entreeDe), l.length, rng, avant && entreeDe(avant)).flatMap((e) => (e.artiste === prec ? [] : ((prec = e.artiste), parId.get(e.id)!)))
}

export function makeRadio(o: {
  jf: Jellyfin
  rep: Repertoire
  ecoutes: Ecoutes
  dePistes(l: readonly Fiche[]): Promise<Piste[]>
  catalogue: () => Partial<Pick<Catalogue, 'proches'>> | null
  rng: Rng
}) {
  /** Les pistes du répertoire par artiste principal, refaites quand il change. */
  let index = { version: -1, m: new Map<string, Fiche[]>() }
  function parArtiste() {
    if (index.version !== o.rep.version()) {
      const m = new Map<string, Fiche[]>()
      for (const f of o.rep.fiches()) {
        const k = cleArtiste(f.artiste)
        const g = m.get(k)
        if (g) g.push(f)
        else m.set(k, [f])
      }
      index = { version: o.rep.version(), m }
    }
    return index.m
  }
  /** `sur` : les genres précis se ressemblent. Un seul en commun sur dix (« Jazz » chez Adele) ne suffit pas. */
  async function duMixDe(id: string, genres: Set<string>): Promise<{ f: Fiche; sur: boolean }[]> {
    const l = (await o.jf.mixDe(id, 200)).Items.filter((i) => i.Type === undefined || i.Type === 'Audio')
    return l.map((i) => {
      const siens = precisDe(i.Genres)
      const communs = [...siens].filter((g) => genres.has(g)).length
      return { f: o.rep.fiche(i.Id) ?? ficheDe(i), sur: communs > 0 && communs / (siens.size + genres.size - communs) >= 0.25 }
    })
  }

  return async function radio(corps: unknown): Promise<{ pistes: Piste[] }> {
    const c = (corps ?? {}) as { piste?: unknown; exclure?: unknown }
    const id = lireId(c.piste)
    if (!id) throw new Refus('Chanson invalide.')
    const item = (await o.jf.parIds([id], 'Audio', 'Path,Genres'))[0]
    if (!item) throw new ErreurJellyfin('Cette chanson n’est pas dans la bibliothèque.', 404)
    const depart = o.rep.fiche(id) ?? ficheDe(item)
    const exclure = (Array.isArray(c.exclure) ? c.exclure : []).slice(-2000).flatMap((x) => lireId(x) ?? [])

    const nom = premier(depart.artiste)
    const precis = precisDe(item.Genres)
    const [mix, proches, vues] = await Promise.all([
      // Sans genre, Jellyfin pigerait n'importe où dans la bibliothèque.
      item.Genres?.length ? duMixDe(id, precis).catch(() => []) : Promise.resolve([]),
      (async () => (await o.catalogue()?.proches?.(nom, DELAI_DEEZER)) ?? [])().catch(() => [] as string[]),
      o.ecoutes.lis().catch(() => [] as Ecoute[]),
    ])
    const ecoute = new Map(vues.map((e) => [e.f.id, e]))
    const gout = (f: Fiche) => {
      const e = ecoute.get(f.id)
      return e ? (e.aime ? 1.6 : 1) * (1 + Math.min(1, e.ecoutes / 10)) : 1
    }
    const lui = cleArtiste(depart.artiste)
    const tous = parArtiste()
    type Cand = { f: Fiche; poids: number; /** 0 : le même artiste ou un artiste proche ; 1 : genre semblable ; 2 : genre vaguement commun */ loin: 0 | 1 | 2 }
    const cands = new Map<string, Cand>()
    // Un artiste aux 300 pistes ne doit pas compter plus qu'un artiste aux 5 pistes : chacun entre avec quelques titres.
    const entre = (l: Fiche[], poids: number, n: number, loin: Cand['loin']) => {
      const choisis = pige(l.map((f) => ({ f, poids: gout(f) })), n, n, o.rng)
      for (const { f } of choisis) if (!cands.has(f.id)) cands.set(f.id, { f, poids: poids * gout(f), loin })
    }
    const bonne = (exclus: Set<string>, chansons: Set<string>) => (f: Fiche) =>
      !exclus.has(f.id) && !chansons.has(cleChanson(f)) && (!f.duree || (f.duree >= 60 && f.duree <= Math.max(900, depart.duree * 1.5)))

    function remplis(dernieres: string[], n: number) {
      cands.clear()
      const exclus = new Set([id!, ...dernieres])
      const chansons = new Set([depart, ...dernieres.flatMap((x) => o.rep.fiche(x) ?? [])].map(cleChanson))
      const ok = bonne(exclus, chansons)
      const de = (k: string) => uniques((tous.get(k) ?? []).filter(ok))
      const cles = [...new Set(proches.map(cleArtiste))].filter((k) => k !== lui && tous.has(k))
      cles.forEach((k, i) => entre(de(k), 4 * (1 - i / (cles.length + 10)), n, 0))
      entre(de(lui), 3, n, 0)
      for (const loin of [1, 2] as const) {
        const duMix = new Map<string, Fiche[]>()
        for (const f of uniques(mix.filter((x) => x.sur === (loin === 1)).map((x) => x.f).filter(ok))) duMix.set(cleArtiste(f.artiste), [...(duMix.get(cleArtiste(f.artiste)) ?? []), f])
        for (const l of duMix.values()) entre(l, 1, 3, loin)
      }
      return cands.size
    }
    // La radio est infinie : quand tout a joué, on oublie les plus anciennes.
    for (const [garde, n] of [[2000, 6], [2000, 30], [200, 30], [50, 30], [10, 30]]) if (remplis(exclure.slice(-garde), n) >= LOT) break

    const l = uniques([...cands.values()].map((x) => x.f)).map((f) => cands.get(f.id)!)
    const choix: Cand[] = []
    const deja = new Map<string, number>()
    // Les étiquettes de genre se trompent souvent : les artistes proches passent d'abord, le genre complète.
    for (const [max, loin] of [[2, 0], [4, 0], [3, 1], [10, 1], [10, 2]]) {
      if (choix.length < LOT) choix.push(...pige(l.filter((x) => x.loin <= loin && !choix.includes(x)), LOT - choix.length, max, o.rng, deja))
    }
    const der = exclure.at(-1)
    const avant = (der && o.rep.fiche(der)) || depart
    return { pistes: await o.dePistes(enOrdre(choix.map((x) => x.f), o.rng, avant)) }
  }
}
