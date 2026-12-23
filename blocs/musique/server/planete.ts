import type { Planete } from '../types.ts'
import { perime, type Ecoutes } from './ecoutes.ts'
import { net, type Jellyfin } from './jellyfin.ts'
import { cleArtiste, norme } from './texte.ts'

/** GET /planete : les artistes de l’utilisateur, du plus écouté au moins écouté. */

const MAX = 40

export function makePlanete(o: { jf: Jellyfin; ecoutes: Ecoutes; now: () => number }) {
  type Astre = { nom: string; ids: Map<string, number>; ecoutes: number; aimes: number; genres: Map<string, number>; image?: string; mieux: number }
  async function fais(): Promise<Planete> {
    const par = new Map<string, Astre>()
    for (const e of await o.ecoutes.lis()) {
      const id = e.f.artisteId
      if (!id) continue
      const k = cleArtiste(e.artisteNom)
      const a: Astre = par.get(k) ?? { nom: e.artisteNom, ids: new Map(), ecoutes: 0, aimes: 0, genres: new Map(), mieux: -1 }
      par.set(k, a)
      const p = e.ecoutes + (e.aime ? 2 : 0)
      a.ids.set(id, (a.ids.get(id) ?? 0) + p)
      a.ecoutes += e.ecoutes
      if (e.aime) a.aimes++
      if (e.genres[0]) a.genres.set(e.genres[0], (a.genres.get(e.genres[0]) ?? 0) + Math.max(1, p))
      if (e.f.image && p > a.mieux) (a.image = e.f.image), (a.mieux = p)
    }
    const force = (a: Astre) => a.ecoutes + 2 * a.aimes
    const l = [...par.values()].filter((a) => force(a) > 0).sort((a, b) => force(b) - force(a)).slice(0, MAX)
    const max = l.length ? force(l[0]) : 1
    // Le vrai portrait de l'artiste s'il existe ; sans Jellyfin, la pochette suffit.
    const fiches = new Map((await o.jf.parIds([...new Set(l.flatMap((a) => [...a.ids.keys()]))], 'MusicArtist').catch(() => [])).map((i) => [i.Id, i]))
    const premier = (m: Map<string, number>) => [...m].sort((x, y) => y[1] - x[1])[0]?.[0]
    return {
      astres: l.map((a) => {
        // « Biga*Ranx; Atili » et « Biga Ranx » ont chacun une fiche : on ouvre celle au nom simple.
        const id = [...a.ids.keys()].find((x) => norme(fiches.get(x)?.Name ?? '') === norme(a.nom)) ?? premier(a.ids)!
        // Une racine : le premier artiste n'écrase pas tous les autres.
        return net({ id, nom: a.nom, image: fiches.get(id)?.ImageTags?.Primary ? id : a.image, poids: Math.round(Math.sqrt(force(a) / max) * 1000) / 1000, ecoutes: a.ecoutes, genre: premier(a.genres) })
      }),
    }
  }
  const m = perime(o.now, 60_000, fais)
  return { lis: m.lis, vieillis: m.vieillis }
}
