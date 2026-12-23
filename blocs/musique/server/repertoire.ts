import { setImmediate as souffle, setTimeout as pause } from 'node:timers/promises'
import type { Piste, Qualite } from '../types.ts'
import { ecrire, lireJson } from './cache.ts'
import { qualiteDe, versPiste, type Item, type Jellyfin } from './jellyfin.ts'
import { cleArtiste, coeur, norme, noyau } from './texte.ts'

/**
 * Le répertoire : une copie légère de toutes les pistes (42 000), gardée en mémoire et sur disque.
 * Il sert au shuffle « tout », à la recherche (Jellyfin ne cherche que dans un champ à la fois) et à `trouver`.
 * Construit par pages, en arrière-plan ; relu toutes les 6 heures ; les nouveautés s'ajoutent entre-temps.
 */

/** Une piste du répertoire. `qualite` manque tant que le débit n'est pas lu. `chemin` : vu de Jellyfin. */
export type Fiche = Omit<Piste, 'qualite' | 'aime'> & { qualite?: Qualite; chemin: string }
type Rangee = Fiche & {
  /** Pour la recherche : le titre, puis titre + artiste + album, avec une espace devant. */
  t: string
  tout: string
  a: string
  /** Pour `trouver`. */
  coeur: string
}

const PAGE = 1000
const FRAIS = 6 * 3_600_000
const RANG: Record<Qualite, number> = { flac: 3, '320': 2, bas: 1, youtube: 0 }
export const rang = (f: { qualite?: Qualite }) => (f.qualite ? RANG[f.qualite] : 1.5)

function range(f: Fiche): Rangee {
  const t = norme(f.titre)
  const a = norme(f.artiste)
  return { ...f, t, a, tout: ` ${t} ${a} ${norme(f.album ?? '')}`, coeur: coeur(f.titre) }
}
export function ficheDe(i: Item): Fiche {
  const { aime: _, ...p } = versPiste(i)
  return { ...p, chemin: (i.Path ?? '').normalize('NFC') }
}

/** Retire les copies YouTube d'une chanson qui existe aussi en vrai fichier (même artiste, même titre). */
export function sansCopies<T extends { titre: string; artiste: string; qualite?: Qualite }>(pistes: T[]): T[] {
  if (!pistes.some((p) => p.qualite === 'youtube')) return pistes
  const cle = (p: T) => `${cleArtiste(p.artiste)}|${coeur(p.titre)}`
  const vraies = new Set(pistes.filter((p) => p.qualite !== 'youtube').map(cle))
  return pistes.filter((p) => p.qualite !== 'youtube' || !vraies.has(cle(p)))
}

/**
 * La meilleure copie de cette chanson parmi ces pistes, ou null : FLAC d'abord, YouTube en dernier, puis la durée la
 * plus proche. Une autre version (live, remix), un autre artiste ou une durée trop différente ne comptent pas.
 */
export function choisir<T extends Fiche & { coeur?: string }>(pistes: T[], artiste: string, titre: string, duree?: number): T | null {
  const c = coeur(titre)
  const court = noyau(titre)
  const veut = cleArtiste(artiste)
  if (!c || !veut) return null
  const tout = ` ${norme(artiste)} `
  let mieux: { p: T; s: number } | null = null
  for (const p of pistes) {
    const exact = (p.coeur ?? coeur(p.titre)) === c
    if (!exact && noyau(p.titre) !== court) continue
    const k = cleArtiste(p.artiste)
    const meme = k === veut
    if (!meme && !` ${norme(p.artiste)} `.includes(` ${veut} `) && !tout.includes(` ${k} `)) continue
    const ecart = duree && p.duree ? Math.abs(p.duree - duree) : 0
    if (ecart > Math.max(8, (duree ?? 0) * 0.06)) continue
    const s = rang(p) * 10 + (exact ? 4 : 0) - (meme ? 0 : 5) - Math.min(3, ecart / 3)
    if (!mieux || s > mieux.s) mieux = { p, s }
  }
  return mieux?.p ?? null
}

export type Repertoire = ReturnType<typeof makeRepertoire>

export function makeRepertoire(o: { jf: Jellyfin; fichier: string; now: () => number; log: (m: string) => void; repos?: number }) {
  const repos = o.repos ?? 250
  let rangees: Rangee[] = []
  let parId = new Map<string, Rangee>()
  let parArtiste = new Map<string, Rangee[]>()
  let parChemin = new Map<string, Rangee>()
  let version = 0
  let pret = false
  let le = 0
  let enCours: Promise<void> | null = null
  let fini = false

  function installe(l: Rangee[]) {
    rangees = l
    parId = new Map(l.map((r) => [r.id, r]))
    parChemin = new Map(l.map((r) => [r.chemin, r]))
    parArtiste = new Map()
    for (const r of l) classe(r)
    version++
    pret = true
  }
  function classe(r: Rangee) {
    const k = cleArtiste(r.artiste)
    const g = parArtiste.get(k)
    if (g) g.push(r)
    else parArtiste.set(k, [r])
  }
  function ajoute(f: Fiche) {
    if (!pret) return // la construction en cours la trouvera
    const ancienne = parId.get(f.id)
    if (ancienne) {
      if (ancienne.chemin === f.chemin && ancienne.titre === f.titre && ancienne.artiste === f.artiste) return
      retire(f.id)
    }
    const r = range(f)
    rangees.push(r)
    parId.set(r.id, r)
    parChemin.set(r.chemin, r)
    classe(r)
    version++
  }
  function retire(id: string) {
    const r = parId.get(id)
    if (!r) return
    parId.delete(id)
    if (parChemin.get(r.chemin) === r) parChemin.delete(r.chemin)
    rangees = rangees.filter((x) => x !== r)
    const k = cleArtiste(r.artiste)
    parArtiste.set(k, (parArtiste.get(k) ?? []).filter((x) => x !== r))
    version++
  }

  async function garde() {
    const pistes = rangees.map(({ t: _t, a: _a, tout: _o, coeur: _c, ...f }) => f)
    await ecrire(o.fichier, JSON.stringify({ v: 1, le, pistes }))
  }

  /** Lit le débit des pistes qui en ont besoin et le note dans le répertoire. */
  async function qualites(ids: string[]): Promise<Map<string, Qualite>> {
    const out = new Map<string, Qualite>()
    for (const i of await o.jf.parIds(ids, 'Audio', 'Path,MediaSources')) {
      const q = qualiteDe(i)
      if (!q) continue
      out.set(i.Id, q)
      const r = parId.get(i.Id)
      if (r) r.qualite = q
    }
    return out
  }

  async function construit() {
    const debut = o.now()
    const connues = new Map(rangees.map((r) => [r.id, r]))
    const neuves = new Map<string, Rangee>()
    for (let i = 0; !fini; i += PAGE) {
      const { Items } = await o.jf.items({
        includeItemTypes: 'Audio', startIndex: i, limit: PAGE, sortBy: 'DateCreated,SortName', fields: 'Path',
        enableUserData: 'false', enableTotalRecordCount: 'false',
      })
      for (const x of Items) {
        const f = ficheDe(x)
        const c = connues.get(f.id)
        if (!f.qualite && c?.chemin === f.chemin) f.qualite = c.qualite
        neuves.set(f.id, range(f))
      }
      if (Items.length < PAGE) break
      await pause(repos)
    }
    if (fini) return
    if (neuves.size < rangees.length / 2) {
      // Le NAS débranché ou une relecture de Jellyfin en cours : on garde l'ancien répertoire.
      o.log(`répertoire : seulement ${neuves.size} pistes sur ${rangees.length}, l'ancien est gardé`)
      return
    }
    installe([...neuves.values()])
    le = debut
    await garde()
    const sans = rangees.filter((r) => !r.qualite).map((r) => r.id)
    for (let i = 0; i < sans.length && !fini; i += 100) {
      await qualites(sans.slice(i, i + 100))
      await pause(repos)
    }
    if (sans.length && !fini) await garde()
    o.log(`répertoire : ${rangees.length} pistes`)
  }

  return {
    pret: () => pret,
    version: () => version,
    fiches: (): readonly Fiche[] => rangees,
    fiche: (id: string): Fiche | undefined => parId.get(id),
    parChemin: (chemin: string): Fiche | undefined => parChemin.get(chemin),
    retire,
    qualites,

    async charge() {
      const d = await lireJson<{ v?: number; le?: number; pistes?: Fiche[] }>(o.fichier)
      if (d?.v !== 1 || !Array.isArray(d.pistes)) return
      const l: Rangee[] = []
      for (let i = 0; i < d.pistes.length; i++) {
        l.push(range(d.pistes[i]))
        if (i % 2000 === 1999) await souffle()
      }
      if (pret || !l.length) return
      installe(l)
      le = Number(d.le) || 0
    },
    vieux: () => o.now() - le > FRAIS,
    /** Relit tout, une seule fois à la fois. */
    rafraichir(): Promise<void> {
      enCours ??= construit().finally(() => (enCours = null))
      return enCours
    },
    /** Ajoute les dernières pistes arrivées dans Jellyfin. */
    async nouveautes(limite = 200) {
      const { Items } = await o.jf.items({
        includeItemTypes: 'Audio', limit: limite, sortBy: 'DateCreated', sortOrder: 'Descending', fields: 'Path', enableTotalRecordCount: 'false',
      })
      for (const i of Items) ajoute(ficheDe(i))
    },
    ajouteItem: (i: Item) => ajoute(ficheDe(i)),
    arrete: () => void (fini = true),

    /** Toutes les pistes qui contiennent tous les mots (titre, artiste ou album), la meilleure d'abord. */
    cherche(q: string): Fiche[] {
      const n = norme(q)
      if (!n) return []
      const mots = n.split(' ').map((m) => ` ${m}`)
      const out: { r: Rangee; s: number }[] = []
      for (const r of rangees) {
        if (!mots.every((m) => r.tout.includes(m))) continue
        const t = ` ${r.t}`
        let s = r.t === n || r.coeur === n ? 100 : r.t.startsWith(`${n} `) ? 70 : mots.every((m) => t.includes(m)) ? 45 : 0
        if (r.a === n) s = Math.max(s, 60)
        // « daft punk one more time » : tout le titre est dans les mots cherchés, et l'artiste aussi.
        else if (!s && ` ${n} `.includes(` ${r.coeur} `)) s = 90
        else if (!s) s = mots.every((m) => ` ${r.t} ${r.a}`.includes(m)) ? 35 : 10
        out.push({ r, s: s + rang(r) - Math.min(5, r.t.length / 60) })
      }
      return out.sort((x, y) => y.s - x.s).map((x) => x.r)
    },

    trouver(artiste: string, titre: string, duree?: number): Fiche | null {
      const veut = cleArtiste(artiste)
      const tout = ` ${norme(artiste)} `
      // L'artiste peut être crédité autrement (« A & B », « B feat. A ») : on regarde aussi les noms voisins.
      const l = [...parArtiste].filter(([k]) => k === veut || ` ${k} `.includes(` ${veut} `) || tout.includes(` ${k} `)).flatMap(([, x]) => x)
      return choisir(l, artiste, titre, duree)
    },
  }
}
