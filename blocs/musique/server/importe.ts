import { basename } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import type { ApercuImport, Piste, PisteCat } from '../types.ts'
import { CatalogueMuet, PasTrouve, type Catalogue } from './catalogue.ts'
import { Refus, uneLigne } from './manifestes.ts'
import { cleArtiste, coeur } from './texte.ts'

/** Importer une playlist : un lien Spotify ou une liste collée. L'aperçu ne crée rien et ne télécharge rien. */

export const MAX_LIGNES = 500
/** Une playlist Spotify plus longue que ça est coupée. */
export const MAX_SPOTIFY = 2000
const GARDE = 10 * 60_000

type Brut = { artiste: string; titre: string }

/** L'id d'une playlist Spotify, ou null. Rien d'autre du lien ne sert. */
export function idSpotify(lien: string): string | null {
  const m = /^(?:https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?playlist\/|spotify:playlist:)([A-Za-z0-9]{22})(?:[/?#]\S*)?$/.exec(lien.trim())
  return m?.[1] ?? null
}

/** Une ligne par chanson, « Artiste - Titre ». Les numéros devant (« 12. ») partent. */
export function lireTexte(texte: string): Brut[] {
  const out: Brut[] = []
  for (const brute of texte.split(/\r\n?|\n/)) {
    const l = uneLigne(brute.replace(/\t+/g, ' - ')).replace(/^\d{1,3}[.)]\s+/, '').slice(0, 400)
    if (!l) continue
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(l)
    out.push(m ? { artiste: m[1].trim(), titre: m[2].trim() } : { artiste: '', titre: l })
  }
  return out
}

/**
 * Se sert des fonctions du majordome sans jamais appeler son main(), qui écrirait un manifeste. -B : ne laisse pas de
 * fichier compilé à côté du script. Le message d'Apify est seulement regardé, jamais répété.
 */
const PYTHON = `
import contextlib, importlib.util, io, json, sys
spec = importlib.util.spec_from_file_location("spotify_playlist", sys.argv[1])
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)
dit = io.StringIO()
with contextlib.redirect_stderr(dit), contextlib.redirect_stdout(io.StringIO()):
    nom, titres = s.fetch(sys.argv[2])
complet = bool(s._apify_token()) and "apify:" not in dit.getvalue()
print(json.dumps({"nom": nom, "titres": titres, "tronque": len(titres) >= 100 and not complet}))
`

export type Importe = ReturnType<typeof makeImporte>

export function makeImporte(o: {
  run: BlocContext['run']
  now: () => number
  log: (m: string) => void
  /** Le chemin de spotify_playlist.py. */
  script: string
  catalogue: () => Pick<Catalogue, 'titre' | 'piste'> | null
  ici: (l: Brut[]) => Promise<(Piste | null)[]>
}) {
  const spotifys = new Map<string, { le: number; v: Promise<{ nom: string; titres: Brut[]; tronque: boolean }> }>()
  /** Ce que Deezer a déjà dit, pour créer la playlist sans tout redemander. */
  const parTexte = new Map<string, { le: number; p: PisteCat | null }>()
  const parCat = new Map<number, PisteCat>()
  const cle = (b: Brut) => `${cleArtiste(b.artiste)}|${coeur(b.titre)}`
  function retiens(b: Brut | null, p: PisteCat | null) {
    if (b) parTexte.set(cle(b), { le: o.now(), p })
    if (p) parCat.set(p.cat, p)
    for (const m of [parTexte, parCat] as Map<unknown, unknown>[]) while (m.size > 8000) m.delete(m.keys().next().value)
  }
  const catalogue = () => {
    const c = o.catalogue()
    if (!c) throw new CatalogueMuet('Le catalogue n’est pas prêt.')
    return c
  }

  async function lisSpotify(id: string) {
    let r
    try {
      r = await o.run('python3', ['-I', '-B', '-c', PYTHON, o.script, `https://open.spotify.com/playlist/${id}`], { timeout: 330_000, maxBuffer: 32e6, killGroup: true })
    } catch (e) {
      // Jamais le message complet : il contient la commande et peut contenir la sortie du script.
      o.log(`import Spotify (${basename(o.script)}) : ${(e as { code?: unknown }).code ?? 'erreur'}`)
      throw new Refus('Spotify n’a pas répondu. Réessaie dans un moment.')
    }
    let j: { nom?: unknown; titres?: unknown; tronque?: unknown } | null = null
    if (r.code === 0) {
      try {
        j = JSON.parse(r.stdout)
      } catch {
        /* traité juste après */
      }
    }
    if (!j || !Array.isArray(j.titres)) {
      o.log(`import Spotify : code ${r.code}`)
      throw new Refus('Je ne peux pas lire cette playlist. Est-elle publique ?')
    }
    const tous = (j.titres as { artist?: unknown; title?: unknown }[]).flatMap((t) => {
      const titre = uneLigne(String(t?.title ?? '')).slice(0, 300)
      return titre ? [{ artiste: uneLigne(String(t?.artist ?? '')).slice(0, 300), titre }] : []
    })
    return { nom: uneLigne(String(j.nom ?? '')) || 'Playlist Spotify', titres: tous.slice(0, MAX_SPOTIFY), tronque: j.tronque === true || tous.length > MAX_SPOTIFY }
  }
  /** Le même lien demandé deux fois de suite ne repasse pas par Spotify. */
  function spotify(id: string) {
    const deja = spotifys.get(id)
    if (deja && o.now() - deja.le < GARDE) return deja.v
    const v = lisSpotify(id)
    spotifys.set(id, { le: o.now(), v })
    v.catch(() => spotifys.get(id)?.v === v && spotifys.delete(id))
    if (spotifys.size > 10) spotifys.delete(spotifys.keys().next().value!)
    return v
  }

  /** Cherche ces chansons au catalogue, dans le même ordre. null : introuvable. Lance une erreur si Deezer est en panne. */
  async function auCatalogue(l: Brut[]): Promise<(PisteCat | null)[]> {
    const out: (PisteCat | null)[] = l.map(() => null)
    let rates = 0
    const reste = l.map((b, i) => ({ b, i })).filter(({ b }) => b.artiste && b.titre)
    const ouvrier = async () => {
      for (let x = reste.shift(); x; x = reste.shift()) {
        const deja = parTexte.get(cle(x.b))
        if (deja && (deja.p || o.now() - deja.le < GARDE)) {
          out[x.i] = deja.p
          continue
        }
        try {
          out[x.i] = await catalogue().titre(x.b.artiste, x.b.titre)
          retiens(x.b, out[x.i])
        } catch (e) {
          if (!(e instanceof CatalogueMuet)) throw e
          if (++rates > Math.max(2, l.length / 10) || rates === l.length) throw e
        }
      }
    }
    await Promise.all([ouvrier(), ouvrier(), ouvrier(), ouvrier()])
    return out
  }

  return {
    auCatalogue,
    /** L'id Deezer déjà trouvé pour cette chanson, sans rien demander. */
    connu: (b: Brut) => parTexte.get(cle(b))?.p?.cat,
    /** La fiche d'un id Deezer ; null : Deezer ne la connaît pas. */
    async pisteCat(cat: number): Promise<PisteCat | null> {
      const deja = parCat.get(cat)
      if (deja) return deja
      try {
        const { piste } = await catalogue().piste(cat)
        retiens(null, piste)
        return piste
      } catch (e) {
        if (e instanceof PasTrouve) return null
        throw e
      }
    },

    async apercu(corps: unknown): Promise<ApercuImport> {
      const c = (corps ?? {}) as { lien?: unknown; texte?: unknown }
      let lu: { nom: string; titres: Brut[]; tronque: boolean }
      if (typeof c.lien === 'string' && c.lien.trim()) {
        const id = idSpotify(c.lien.slice(0, 500))
        if (!id) throw new Refus('Ce lien n’est pas une playlist Spotify (https://open.spotify.com/playlist/…).')
        lu = await spotify(id)
      } else if (typeof c.texte === 'string' && c.texte.trim()) {
        const l = lireTexte(c.texte.slice(0, 200_000))
        lu = { nom: 'Nouvelle playlist', titres: l.slice(0, MAX_LIGNES), tronque: l.length > MAX_LIGNES }
      } else throw new Refus('Colle un lien Spotify, ou une chanson par ligne.')
      if (!lu.titres.length) throw new Refus('Je n’ai trouvé aucune chanson.')

      const ici = await o.ici(lu.titres)
      const absents = lu.titres.flatMap((_, i) => (ici[i] ? [] : [i]))
      const cats = await auCatalogue(absents.map((i) => lu.titres[i]))
      const parRang = new Map(absents.map((i, n) => [i, cats[n]]))
      return {
        nom: lu.nom,
        titres: lu.titres.map((t, i) => ({ ...t, ...(ici[i] ? { ici: ici[i]! } : parRang.get(i) ? { cat: parRang.get(i)! } : {}) })),
        ...(lu.tronque ? { tronque: true } : {}),
      }
    },
  }
}
