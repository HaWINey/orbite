import { join } from 'node:path'
import { ecrire, lireJson } from './cache.ts'

/**
 * Le vrai shuffle. Un sac par source : une piste jouée n'y revient qu'une fois toutes les autres passées.
 * Les fonctions du haut sont pures (le hasard est injecté) ; `makeSacs`, en bas, garde les sacs sur disque.
 */

/** Ce que le shuffle a besoin de savoir d'une piste. `artiste` et `album` : des clés à comparer (absent : jamais pareil). */
export type Entree = { id: string; artiste?: string; album?: string }
export type Rng = () => number

export type Sac = {
  /** Le numéro du tour, à partir de 1. */
  tour: number
  /** Jouées pendant ce tour, de la plus ancienne à la plus récente. */
  joues: string[]
  /** Données au client pendant ce tour et encore dans sa file. */
  donnes: string[]
  /** Encore dans la file au début du tour, et venues du tour d'avant. */
  reports: string[]
  /** Parmi `reports`, celles qui n'ont pas encore joué : leur prochaine lecture compte pour l'ancien tour. */
  dues: string[]
  /** Les dernières jouées du tour d'avant : elles passent à la fin de ce tour. */
  tard: string[]
}
export const sacNeuf = (): Sac => ({ tour: 1, joues: [], donnes: [], reports: [], dues: [], tard: [] })

const TARD_MAX = 500

/* ---------- Une suite sans deux fois de suite le même artiste ou album ---------- */

type Cle = 'artiste' | 'album'

/** Un paquet de pistes où l'on pige et retire en temps constant (le ménage des pistes prises se fait en passant). */
class Paquet {
  private pris: Uint8Array
  private tous: number[]
  private groupes = { artiste: new Map<string, number[]>(), album: new Map<string, number[]>() }
  private compte = { artiste: new Map<string, number>(), album: new Map<string, number>() }
  /** combien[k][c] : le nombre de groupes qui ont encore c pistes. */
  private combien = { artiste: [] as number[], album: [] as number[] }
  private max = { artiste: 0, album: 0 }
  reste: number

  constructor(
    private e: Entree[],
    private rng: Rng,
  ) {
    this.reste = e.length
    this.pris = new Uint8Array(e.length)
    this.tous = e.map((_, i) => i)
    for (const k of ['artiste', 'album'] as const) {
      e.forEach((x, i) => {
        const g = x[k]
        if (g === undefined) return
        const l = this.groupes[k].get(g)
        if (l) l.push(i)
        else this.groupes[k].set(g, [i])
      })
      for (const [g, l] of this.groupes[k]) {
        this.compte[k].set(g, l.length)
        this.combien[k][l.length] = (this.combien[k][l.length] ?? 0) + 1
        if (l.length > this.max[k]) this.max[k] = l.length
      }
    }
  }

  /** Le groupe qui a plus de la moitié de ce qui reste : il faut le jouer maintenant, sinon il finira côte à côte. */
  majorite(k: Cle): { nom: string; n: number } | null {
    if (this.max[k] * 2 <= this.reste) return null
    for (const [nom, n] of this.compte[k]) if (n === this.max[k]) return { nom, n }
    return null
  }

  private hasard(l: number[]): number {
    while (l.length) {
      const j = Math.min(l.length - 1, Math.floor(this.rng() * l.length))
      if (!this.pris[l[j]]) return l[j]
      l[j] = l[l.length - 1]
      l.pop()
    }
    return -1
  }

  /** Une piste au hasard qui convient, dans tout le paquet ou dans un groupe. -1 : aucune. */
  cherche(ok: (x: Entree) => boolean, dans?: [Cle, string]): number {
    const l = dans ? (this.groupes[dans[0]].get(dans[1]) ?? []) : this.tous
    for (let essai = 0; essai < 24; essai++) {
      const i = this.hasard(l)
      if (i < 0) return -1
      if (ok(this.e[i])) return i
    }
    const bons = l.filter((i) => !this.pris[i] && ok(this.e[i]))
    return bons.length ? bons[Math.min(bons.length - 1, Math.floor(this.rng() * bons.length))] : -1
  }

  prends(i: number): Entree {
    const x = this.e[i]
    this.pris[i] = 1
    this.reste--
    for (const k of ['artiste', 'album'] as const) {
      const g = x[k]
      if (g === undefined) continue
      const c = this.compte[k].get(g)!
      this.compte[k].set(g, c - 1)
      this.combien[k][c]--
      this.combien[k][c - 1] = (this.combien[k][c - 1] ?? 0) + 1
      if (c === this.max[k] && !this.combien[k][c]) this.max[k]--
    }
    return x
  }
}

/**
 * Pige `n` pistes au hasard, sans deux fois de suite le même artiste ni le même album quand c'est possible.
 * `avant` : la piste qui joue juste avant la première. Un artiste majoritaire est réparti, pas entassé à la fin.
 */
export function suite(entrees: Entree[], n: number, rng: Rng, avant?: Omit<Entree, 'id'>): Entree[] {
  const p = new Paquet(entrees, rng)
  const out: Entree[] = []
  let prec: Omit<Entree, 'id'> | undefined = avant
  while (out.length < n && p.reste > 0) {
    const autreArtiste = (x: Entree) => x.artiste === undefined || x.artiste !== prec?.artiste
    const autreAlbum = (x: Entree) => x.album === undefined || x.album !== prec?.album
    const deux = (x: Entree) => autreArtiste(x) && autreAlbum(x)
    const A = p.majorite('artiste')
    const B = p.majorite('album')
    let i = -1
    if (A) {
      const autres = p.reste - A.n
      const horsA = (x: Entree) => x.artiste !== A.nom
      if (A.n > autres + 1) {
        // Trop de pistes du même artiste pour les séparer toutes : on répartit les autres entre elles, une à la fois.
        if (prec?.artiste === A.nom && autres > 0 && rng() < autres / A.n) i = p.cherche((x) => horsA(x) && deux(x))
        if (i < 0) i = p.cherche(autreAlbum, ['artiste', A.nom])
        // Un seul artiste, un album majoritaire : c'est l'album qu'il faut répartir.
        if (B && prec?.album !== B.nom) {
          const j = p.cherche((x) => x.artiste === A.nom, ['album', B.nom])
          if (j >= 0 && (i < 0 || !horsA(entrees[i]))) i = j
        }
      } else if (prec?.artiste !== A.nom) {
        i = B && prec?.album !== B.nom ? p.cherche((x) => x.album === B.nom, ['artiste', A.nom]) : -1
        if (i < 0) i = p.cherche(autreAlbum, ['artiste', A.nom])
        if (i < 0) i = p.cherche(() => true, ['artiste', A.nom])
      }
    } else if (B && prec?.album !== B.nom) i = p.cherche(autreArtiste, ['album', B.nom])
    if (i < 0) i = p.cherche(deux)
    if (i < 0) i = p.cherche(autreArtiste)
    if (i < 0) i = p.cherche(autreAlbum)
    if (i < 0) i = p.cherche(() => true)
    const x = p.prends(i)
    out.push(x)
    prec = x
  }
  return out
}

/* ---------- Le sac ---------- */

/**
 * Un lot de `n` pistes au plus, sans jamais dépasser la fin du tour. `exclure` : la file du client (la dernière est la
 * dernière prévue). Quand le sac est vide, l'appel commence un nouveau tour. `reste` : ce qui reste à donner dans ce tour.
 */
export function tirer(
  sac: Sac,
  entrees: Entree[],
  o: { n: number; exclure?: string[]; rng: Rng; avant?: Omit<Entree, 'id'> },
): { ids: string[]; reste: number; sac: Sac } {
  const parId = new Map(entrees.map((e) => [e.id, e]))
  const uniques = [...parId.values()]
  const file = o.exclure ?? []
  const dansFile = new Set(file)
  const garde = (l: string[]) => l.filter((id) => dansFile.has(id))
  let s: Sac = { ...sac, donnes: garde(sac.donnes), reports: garde(sac.reports), dues: garde(sac.dues) }

  const libres = () => {
    const joues = new Set(s.joues)
    const donnes = new Set(s.donnes)
    const reports = new Set(s.reports)
    return uniques.filter(({ id }) => !joues.has(id) && !(dansFile.has(id) && (donnes.has(id) || !reports.has(id))))
  }
  let bassin = libres()
  if (!bassin.length && uniques.length) {
    // Nouveau tour : les dernières jouées et prévues attendent la fin, et la file en cours appartient à l'ancien tour.
    const joues = new Set(s.joues)
    const recentes = [...new Set([...s.joues, ...file].reverse())].filter((id) => parId.has(id))
    s = {
      tour: s.tour + 1,
      joues: [],
      donnes: [],
      reports: [...dansFile].filter((id) => parId.has(id)),
      dues: [...dansFile].filter((id) => parId.has(id) && !joues.has(id)),
      tard: recentes.slice(0, Math.min(TARD_MAX, Math.floor(uniques.length / 2))),
    }
    bassin = libres()
  }

  const tard = new Set(s.tard)
  const n = Math.max(1, Math.floor(o.n))
  const derniere = file.length ? parId.get(file[file.length - 1]) : parId.get(s.joues.at(-1) ?? s.tard[0] ?? '')
  const lot = suite(bassin.filter((e) => !tard.has(e.id)), n, o.rng, o.avant ?? derniere)
  if (lot.length < n) lot.push(...suite(bassin.filter((e) => tard.has(e.id)), n - lot.length, o.rng, lot.at(-1) ?? o.avant ?? derniere))
  const ids = lot.map((e) => e.id)
  return { ids, reste: bassin.length - ids.length, sac: { ...s, donnes: [...new Set([...s.donnes, ...ids])] } }
}

/** Une piste vient de jouer (jusqu'au bout, ou plus de 30 s) : elle sort du sac. */
export function noter(sac: Sac, id: string): Sac {
  if (sac.dues.includes(id)) return { ...sac, dues: sac.dues.filter((x) => x !== id) }
  return { ...sac, joues: [...sac.joues.filter((x) => x !== id), id] }
}

/** Est-ce qu'une lecture compte ? */
export const compte = (evenement: string, position: number) => evenement === 'fin' || (evenement === 'saut' && position > 30)

/* ---------- Sur disque ---------- */

export type Sacs = ReturnType<typeof makeSacs>

/** Un fichier par source. Les opérations d'un même sac passent une à la fois. */
export function makeSacs(dir: string) {
  const memoire = new Map<string, Sac>()
  const tours = new Map<string, Promise<unknown>>()
  const liste = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : [])

  async function lire(cle: string): Promise<Sac> {
    const s = memoire.get(cle) ?? (await lireJson<Partial<Sac>>(join(dir, `${cle}.json`)))
    if (!s) return sacNeuf()
    return { tour: Number(s.tour) || 1, joues: liste(s.joues), donnes: liste(s.donnes), reports: liste(s.reports), dues: liste(s.dues), tard: liste(s.tard) }
  }
  return {
    /** `cle` devient un nom de fichier : seulement [a-z0-9-]. */
    change<T>(cle: string, fn: (s: Sac) => { sac: Sac; rend: T }): Promise<T> {
      if (!/^[a-z0-9-]{1,60}$/.test(cle)) return Promise.reject(new Error('Sac invalide.'))
      const suivant = (tours.get(cle) ?? Promise.resolve())
        .catch(() => {})
        .then(async () => {
          const { sac, rend } = fn(await lire(cle))
          memoire.set(cle, sac)
          await ecrire(join(dir, `${cle}.json`), JSON.stringify(sac))
          return rend
        })
      tours.set(cle, suivant)
      return suivant
    },
  }
}
