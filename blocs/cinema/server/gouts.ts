import { THEMES, convient, type Quand, type Sujet, type Theme } from './themes.ts'

/** Hasard qui se répète : le même tirage redonne la même page. */
export function hasard(graine: string): () => number {
  let h = 1779033703 ^ graine.length
  for (let i = 0; i < graine.length; i++) h = Math.imul(h ^ graine.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19))
  return () => {
    h = (h + 0x6d2b79f5) | 0
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Tire `n` éléments, sans remise ; un poids plus grand sort plus souvent, jamais toujours. */
export function piger<T>(liste: T[], poids: (x: T) => number, n: number, r: () => number): T[] {
  return liste
    .map((x) => ({ x, k: Math.pow(r(), 1 / Math.max(poids(x), 1e-6)) }))
    .sort((a, b) => b.k - a.k)
    .slice(0, n)
    .map((e) => e.x)
}

export type Gout = { genres: Map<string, number>; mots: Map<string, number> }
export type Ecoute = { sujet: Sujet; quand: number; fois: number; contre?: boolean }

const DEMI_VIE = 60 * 86_400_000

/** Le goût de l’utilisateur : ce qu'il regarde plus que la moyenne de sa bibliothèque. Le récent compte plus. */
export function gout(ecoutes: Ecoute[], biblio: Sujet[], maintenant: number): Gout {
  const total = Math.max(biblio.length, 1)
  const compte = (de: (s: Sujet) => string[]) => {
    const c = new Map<string, number>()
    for (const s of biblio) for (const x of de(s)) c.set(x, (c.get(x) ?? 0) + 1)
    return c
  }
  const profil = (de: (s: Sujet) => string[]) => {
    const freq = compte(de)
    const p = new Map<string, number>()
    for (const e of ecoutes) {
      const w = Math.pow(0.5, Math.max(0, maintenant - e.quand) / DEMI_VIE) * Math.log2(1 + e.fois) * (e.contre ? -1 : 1)
      for (const x of de(e.sujet)) p.set(x, (p.get(x) ?? 0) + w * Math.log(1 + total / ((freq.get(x) ?? 0) + 1)))
    }
    const max = Math.max(...[...p.values()].map(Math.abs), 1e-9)
    for (const [k, v] of p) p.set(k, v / max)
    return p
  }
  return { genres: profil((s) => s.genres), mots: profil((s) => s.mots) }
}

/** De 0,05 (pas du tout) à environ 3 (tout à fait lui). */
export function attrait(s: Sujet, go: Gout): number {
  const moy = (l: string[], p: Map<string, number>, n: number) => l.map((x) => p.get(x) ?? 0).sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, n).reduce((a, b) => a + b, 0) / n
  const note = s.note ? (s.note - 6.2) / 4 : 0
  return Math.max(0.05, 0.6 + 1.3 * moy(s.genres, go.genres, 2) + 1.2 * moy(s.mots, go.mots, 4) + note)
}

/** À quel point deux titres se ressemblent : mots rares en commun d'abord, puis genres. */
export function ressemble(a: Sujet, b: Sujet, rarete: (mot: string) => number): number {
  const mots = a.mots.filter((x) => b.mots.includes(x)).reduce((s, x) => s + rarete(x), 0)
  const union = new Set([...a.genres, ...b.genres]).size || 1
  return mots + 3 * (a.genres.filter((x) => b.genres.includes(x)).length / union)
}

/** Les rayons du moment : selon le goût, au hasard, en évitant ceux des derniers tirages. */
export function choisirThemes(biblio: Sujet[], go: Gout, q: Quand, n: number, r: () => number, usure: (id: string) => number, min = 6): Theme[] {
  const offerts = THEMES.map((t) => ({ t, l: biblio.filter((s) => convient(t, s, q)) })).filter((x) => x.l.length >= min)
  const ordre = piger(
    offerts,
    ({ t, l }) => (l.reduce((a, s) => a + attrait(s, go), 0) / l.length) * usure(t.id) * (t.mois ? 6 : 1),
    offerts.length,
    r,
  ).map((x) => x.t)
  // Pas deux rayons presque pareils : au plus deux qui partagent un même genre.
  const pris = new Map<string, number>()
  const garde: Theme[] = []
  for (const t of ordre) {
    if (garde.length >= n) break
    if (t.genres?.some((x) => (pris.get(x) ?? 0) >= 2)) continue
    t.genres?.forEach((x) => pris.set(x, (pris.get(x) ?? 0) + 1))
    garde.push(t)
  }
  return garde
}
