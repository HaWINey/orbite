import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { Demande } from '../../../server/src/partage/ia.ts'
import { RUBRIQUES, type Article, type Avis, type Numero, type Photo, type Rubrique } from '../types.ts'
import { lirePage } from './page.ts'
import { choisir, ecrire, francais, GOUTS, type Matiere } from './redaction.ts'
import { adresse, lireFil, SOURCES, type Nouvelle, type Source } from './sources.ts'

const JOUR = 86_400_000
const PAR_RUBRIQUE = 60
/** Un fil très actif ne doit pas enterrer les petits médias spécialisés. */
const PAR_FIL = 14
/** Les médias de la construction publient peu : on regarde plus loin en arrière (les adresses déjà lues sont écartées). */
const RECUL_METIER = 12 * JOUR
const AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36'

/** Une panne, avec une phrase pour l’utilisateur. */
export class ErreurNumero extends Error {}

export type Outils = {
  fetch: typeof fetch
  ia: Demande
  log: (m: string) => void
  now: () => number
  /** L'étape en cours, pour l'écran. */
  etape: (m: string) => void
  /** Le dossier des photos d'un numéro. */
  photos: (id: string) => string
  sources?: Source[]
}

async function prendre(o: Outils, url: string, max: number, type: RegExp): Promise<Buffer | null> {
  try {
    const r = await o.fetch(url, { headers: { 'user-agent': AGENT, 'accept-language': 'fr-CA,fr;q=0.9,en;q=0.7' }, signal: AbortSignal.timeout(20_000) })
    // Une redirection ne doit pas mener dans le réseau de l’utilisateur.
    if (!r.ok || (r.url && !adresse(r.url)) || !type.test(r.headers.get('content-type') ?? '') || !r.body) return null
    const morceaux: Uint8Array[] = []
    let n = 0
    for await (const m of r.body as unknown as AsyncIterable<Uint8Array>) {
      n += m.length
      if (n > max) return null
      morceaux.push(m)
    }
    return Buffer.concat(morceaux)
  } catch {
    return null
  }
}

/** Au plus `n` à la fois, dans l'ordre. */
async function parPaquets<A, B>(l: A[], n: number, f: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = new Array(l.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, l.length) }, async () => {
      while (i < l.length) {
        const k = i++
        out[k] = await f(l[k])
      }
    }),
  )
  return out
}

export async function ramasser(o: Outils, depuis: number, dejaUrls: Set<string>): Promise<Nouvelle[]> {
  const muets: string[] = []
  const fils = await parPaquets(o.sources ?? SOURCES, 6, async (s) => {
    const b = await prendre(o, s.url, 8e6, /xml|rss|atom|text/i)
    const l = b ? lireFil(b.toString('utf8'), s) : []
    if (!l.length) muets.push(`${s.nom} (${s.rubrique})`)
    const debut = s.rubrique === 'metier' ? Math.min(depuis, o.now() - RECUL_METIER) : depuis
    return l.filter((n) => n.date >= debut && n.date <= o.now() + JOUR / 4).sort((a, b) => b.date - a.date).slice(0, PAR_FIL)
  })
  if (muets.length) o.log(`fils muets : ${muets.join(', ')}`)
  const vus = new Set(dejaUrls)
  const frais = fils
    .flat()
    .sort((a, b) => b.date - a.date)
    .filter((n) => !vus.has(n.url) && vus.add(n.url))
  return RUBRIQUES.flatMap(({ id }) => frais.filter((n) => n.rubrique === id).slice(0, PAR_RUBRIQUE))
}

async function photo(o: Outils, m: Matiere, dossier: string, id: string): Promise<Omit<Photo, 'legende'> | undefined> {
  if (!m.page.image) return
  const b = await prendre(o, m.page.image, 25e6, /^image\//i)
  if (!b) return
  try {
    const im = sharp(b, { limitInputPixels: 80e6 }).rotate()
    const { width = 0, height = 1 } = await im.metadata()
    // Une vignette ou une bannière étroite n'est pas une photo de presse.
    if (width < 480 || width / height < 0.6 || width / height > 3.2) return
    const jpg = await im.resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).flatten({ background: 'white' }).jpeg({ quality: 78 }).toBuffer()
    await mkdir(dossier, { recursive: true })
    await writeFile(join(dossier, `${id}.jpg`), jpg)
    return { fichier: `${id}.jpg`, credit: m.page.credit || m.nouvelle.source, genre: m.page.genre }
  } catch {
    return
  }
}

const menu = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} et ${l.at(-1)}`)

export async function fabriquer(o: Outils, id: string, passes: Numero[], avis: { titre: string; avis: Avis }[]): Promise<Numero> {
  o.etape('Je ramasse les nouvelles')
  // Depuis le dernier numéro, avec un peu de recul : entre 3 et 7 jours.
  const depuis = Math.max(o.now() - 7 * JOUR, Math.min(o.now() - 3 * JOUR, passes[0]?.fait ?? 0))
  const recents = passes.slice(0, 21)
  const nouvelles = await ramasser(o, depuis, new Set(recents.flatMap((n) => n.articles.flatMap((a) => a.sources.map((s) => s.url)))))
  if (nouvelles.length < 10) throw new ErreurNumero('Presque aucun site de nouvelles ne répond.')

  o.etape(`Je choisis parmi ${nouvelles.length} nouvelles`)
  const choix = await choisir(o.ia, nouvelles, recents.flatMap((n) => n.articles.map((a) => a.titre)), avis)

  o.etape('Je lis les articles')
  const lire = async (n: number, bref: boolean): Promise<Matiere | null> => {
    const b = await prendre(o, nouvelles[n].url, 8e6, /html/i)
    if (!b) return null
    const page = lirePage(b.toString('utf8'), nouvelles[n].url)
    return page.texte.length < (bref ? 300 : 900) ? null : { nouvelle: nouvelles[n], page, bref }
  }
  const lus = {} as Record<Rubrique, Matiere[]>
  await Promise.all(
    RUBRIQUES.map(async ({ id: r }) => {
      const aLire = [...choix[r].pleins.map((n) => ({ n, bref: false })), ...choix[r].brefs.map((n) => ({ n, bref: true }))]
      lus[r] = (await parPaquets(aLire, 4, (x) => lire(x.n, x.bref))).filter((m): m is Matiere => !!m)
    }),
  )

  const articles: Article[] = []
  const accroches: string[] = []
  for (const { id: r, titre } of RUBRIQUES) {
    if (!lus[r].length) continue
    o.etape(`J’écris : ${titre}`)
    const ecrits = await ecrire(o.ia, r, lus[r], o.log)
    const bons = lus[r].flatMap((m, i) => (ecrits[i] ? [{ m, e: ecrits[i]! }] : []))
    const retenus = [...bons.filter((x) => !x.m.bref).slice(0, GOUTS[r].pleins), ...bons.filter((x) => x.m.bref).slice(0, GOUTS[r].brefs)]
    const faits = await parPaquets(retenus.map((x, i) => ({ ...x, aid: `${r}-${i + 1}` })), 4, async ({ m, e, aid }) => {
      const p = await photo(o, m, o.photos(id), aid)
      const a: Article = {
        id: aid, rubrique: r, place: m.bref ? 'bref' : 'article', titre: e.titre, paragraphes: e.paragraphes,
        sources: [{ nom: m.nouvelle.source, url: m.nouvelle.url }],
      }
      if (e.pourToi) a.pourToi = e.pourToi
      if (p) a.photo = { ...p, legende: e.legende }
      return { a, accroche: e.accroche }
    })
    // La une a une photo si possible : le premier sujet qui en a une passe devant.
    const k = Math.max(0, faits.findIndex((f) => f.a.place === 'article' && f.a.photo))
    if (faits[k]?.a.place === 'article') {
      const [une] = faits.splice(k, 1)
      une.a.place = 'une'
      if (une.accroche) accroches.push(une.accroche)
      faits.unshift(une)
    }
    articles.push(...faits.map((f) => f.a))
  }
  const pleins = articles.filter((a) => a.place !== 'bref')
  if (pleins.length < 4 || new Set(pleins.map((a) => a.rubrique)).size < 2) throw new ErreurNumero('Je n’ai pas trouvé assez de bonnes nouvelles à te raconter.')
  return { v: 1, id, fait: o.now(), resume: accroches.length ? francais(`Au menu : ${menu(accroches)}.`) : '', annonce: false, articles }
}
