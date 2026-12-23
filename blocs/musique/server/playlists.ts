import { randomBytes } from 'node:crypto'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { setImmediate as souffle } from 'node:timers/promises'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Demande, PagePlaylist, Piste, PisteCat, Playlist, RangeePlaylist } from '../types.ts'
import { memeChanson } from './appariement.ts'
import { ecrire, lireJson } from './cache.ts'
import { CatalogueMuet, PasTrouve } from './catalogue.ts'
import { makeImporte } from './importe.ts'
import { ErreurJellyfin, lireId, net, refusDEffacer, versPiste, versPlaylist, type Acquis, type Item, type Jellyfin } from './jellyfin.ts'
import {
  cleNom, etiquette, ID_MANIFESTE, idDuFichier, lignesDe, lireM3u8, makeCopies, makeM3u8, makeManifestes, makeVerrou, nomDeFichier, nomValide, Perime,
  pourMajordome, Refus, texteDe, uneLigne, versionDe, type Change, type Ligne, type Manifeste,
} from './manifestes.ts'
import { ficheDe, type Fiche, type Repertoire } from './repertoire.ts'
import { cleArtiste, coeur } from './texte.ts'

/**
 * Les playlists modifiables (CONTRAT.md, « Lot 3 »).
 *  - manifeste : le JSON du majordome est la vérité ; son script refait le .m3u8 derrière, puis Jellyfin le relit.
 *  - jellyfin : une playlist native, modifiée par l'API. Un titre à télécharger attend dans etat.json et y entre une fois prêt.
 * L'écran n'attend jamais le script ni la relecture : ce qu'on montre vient du JSON, du .m3u8 déjà là et du répertoire.
 */

export const SUJET = 'musique:playlists'
const MINUTE = 60_000
const MAX_TITRES = 2000
/** Après un renommage, un cron déjà parti peut réécrire l'ancien .m3u8 : on vérifie encore pendant une heure. */
const GARDE_ANCIENS = 60 * MINUTE
const GARDE_SUIVIS = 120 * 24 * 60 * MINUTE

type Deps = {
  ctx: BlocContext
  jf: Jellyfin
  rep: Repertoire
  manifestes: string
  /** Le dossier des .m3u8, vu de l'hôte. */
  dossier: string
  racineJellyfin: string
  /** La commande qui refait les .m3u8 ; vide : Orbite ne relance rien. */
  rebatir: string
  /** Le chemin de spotify_playlist.py. */
  spotify: string
  /** Des fiches du répertoire aux pistes complètes (cœurs, qualité). */
  dePistes(l: readonly Fiche[]): Promise<Piste[]>
  enPistes(l: Item[]): Promise<Piste[]>
  itemPiste(id: string): Promise<Item | null>
  /** Une playlist a changé : les caches du bloc s'oublient. */
  oublie(): void
  /** Attente avant de rebâtir, pour regrouper (ms). */
  regroupe?: number
}

/** Un titre qui attend d'entrer dans une playlist native, ou une copie YouTube (`pose`) à remplacer par mieux. */
type Suivi = { playlist: string; cat: number; artiste: string; titre: string; duree: number; pose?: string; le: number }
type Etat = {
  v: 1
  /** ancien id Jellyfin → id de manifeste : les vieux liens et les vieilles files marchent encore après un renommage */
  alias: Record<string, string>
  anciens: { nom: string; le: number }[]
  suivis: Suivi[]
}
type Rang = { cle: string; i: number; artiste: string; titre: string; cat?: number; f?: Fiche }
type Native = { item: Item; id: string; nom: string; items: Item[]; ids: string[]; cles: string[]; attente: Suivi[]; brut: string; version: string; lecture: boolean }
type Voulu = { artiste: string; titre: string; fiche?: Fiche; cat?: PisteCat }
type Corbeille = { sorte: 'manifeste' | 'jellyfin'; le: number; id: string; nom: string; fichier?: string; brut: string }

const cleTitre = (artiste: string, titre: string) => `t:${cleArtiste(artiste)}|${coeur(titre)}`
const nombre = (x: unknown) => (Number.isSafeInteger(x) && (x as number) > 0 ? (x as number) : undefined)
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Comment passer d'une liste à l'autre avec ce que Jellyfin permet : retirer des pistes (toutes leurs copies d'un coup),
 * puis en insérer à un rang. Garde en place la plus longue suite commune.
 */
export function planifie(avant: string[], apres: string[]): { retirer: string[]; inserer: { rang: number; ids: string[] }[] } {
  let d = 0
  while (d < avant.length && d < apres.length && avant[d] === apres[d]) d++
  let f = 0
  while (f < avant.length - d && f < apres.length - d && avant[avant.length - 1 - f] === apres[apres.length - 1 - f]) f++
  const a = avant.slice(d, avant.length - f), b = apres.slice(d, apres.length - f)
  const garde = new Set<number>() // rangs de `avant` gardés en place
  for (let i = 0; i < d; i++) garde.add(i)
  for (let i = 0; i < f; i++) garde.add(avant.length - 1 - i)
  if (a.length && b.length && a.length * b.length <= 16e6) {
    const L = b.length + 1
    const t = new Uint16Array((a.length + 1) * L)
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * L + j] = a[i] === b[j] ? t[(i + 1) * L + j + 1] + 1 : Math.max(t[(i + 1) * L + j], t[i * L + j + 1])
    for (let i = 0, j = 0; i < a.length && j < b.length; ) {
      if (a[i] === b[j]) garde.add(d + i++), j++
      else if (t[(i + 1) * L + j] >= t[i * L + j + 1]) i++
      else j++
    }
  }
  const retirer = new Set(avant.filter((_, i) => !garde.has(i)))
  const reste = avant.filter((id) => !retirer.has(id))
  const inserer: { rang: number; ids: string[] }[] = []
  let k = 0
  apres.forEach((id, rang) => {
    if (reste[k] === id) return void k++
    const der = inserer.at(-1)
    if (der && der.rang + der.ids.length === rang) der.ids.push(id)
    else inserer.push({ rang, ids: [id] })
  })
  return { retirer: [...retirer], inserer }
}

export type Playlists = ReturnType<typeof makePlaylists>

export function makePlaylists(d: Deps) {
  const { ctx, jf, rep } = d
  const racine = join(ctx.dataDir, 'playlists')
  const corbeille = join(racine, 'corbeille')
  const verrou = makeVerrou()
  const copies = makeCopies(join(racine, 'copies'), ctx.now)
  const man = makeManifestes({ dir: d.manifestes, copies, verrou, log: ctx.log })
  const m3u8 = makeM3u8({ dir: d.dossier, copies: join(racine, 'm3u8'), now: ctx.now })
  let acquis: Acquis | null = null
  let ferme = false

  const importe = makeImporte({ run: ctx.run, now: ctx.now, log: ctx.log, script: d.spotify, catalogue: () => acquis?.catalogue ?? null, ici: (l) => trouverTous(l) })

  /* ---------- L'état gardé ---------- */

  const fEtat = join(racine, 'etat.json')
  let lu: Promise<Etat> | null = null
  const etat = () =>
    (lu ??= lireJson<Partial<Etat>>(fEtat).then((e) => ({ v: 1, alias: e?.alias ?? {}, anciens: Array.isArray(e?.anciens) ? e.anciens : [], suivis: Array.isArray(e?.suivis) ? e.suivis : [] })))
  const gardeEtat = () => verrou('etat', async () => ecrire(fEtat, JSON.stringify(await etat())))

  let v = ctx.now()
  function dis() {
    d.oublie()
    if (!ferme) ctx.hub.publish(SUJET, { v: ++v })
  }

  /* ---------- Jellyfin : les playlists qu'il connaît ---------- */

  let vues: { le: number; v: Promise<Item[]> } | null = null
  function duJellyfin(frais = false): Promise<Item[]> {
    if (vues && !frais && ctx.now() - vues.le < MINUTE) return vues.v
    const p = jf.playlists().then((r) => r.Items.filter((i) => i.Type === 'Playlist'))
    const c = (vues = { le: ctx.now(), v: p })
    p.catch(() => vues === c && (vues = null))
    return p
  }
  /** Ce que Jellyfin sait déjà, sans le laisser retarder l'écran. */
  async function sansAttendre<T>(p: Promise<T>, defaut: T, ms = 1500): Promise<T> {
    let t: NodeJS.Timeout | undefined
    try {
      return await Promise.race([p, new Promise<T>((ok) => (t = setTimeout(() => ok(defaut), ms)))])
    } catch {
      return defaut
    } finally {
      clearTimeout(t)
    }
  }
  /** Le nom du .m3u8 dont vient cette playlist ; null : elle est native. */
  function nomM3u8(i: Item): string | null {
    const p = posix.normalize(i.Path ?? '')
    return p.startsWith(`${d.racineJellyfin}/`) ? posix.basename(p).replace(/\.[^.]+$/, '').normalize('NFC') : null
  }
  const jumeauDe = (l: Item[], m: Manifeste) => l.find((i) => nomM3u8(i) === m.nom)

  /* ---------- Trouver les chansons d'un manifeste ---------- */

  let trouvees = { version: -1, m: new Map<string, Fiche | null>() }
  function trouver(artiste: string, titre: string): Fiche | null {
    if (trouvees.version !== rep.version()) trouvees = { version: rep.version(), m: new Map() }
    const k = `${artiste}\n${titre}`
    let f = trouvees.m.get(k)
    if (f === undefined) trouvees.m.set(k, (f = artiste ? rep.trouver(artiste, titre) : null))
    return f
  }
  async function trouverTous(l: { artiste: string; titre: string }[]): Promise<(Piste | null)[]> {
    const fiches: (Fiche | null)[] = []
    for (const [i, x] of l.entries()) {
      fiches.push(trouver(x.artiste, x.titre))
      if (i % 25 === 24) await souffle()
    }
    const pistes = await versPistes(fiches.flatMap((f) => f ?? []))
    let n = 0
    return fiches.map((f) => (f ? pistes[n++] : null))
  }
  /** Jamais une erreur : sans Jellyfin, il manque seulement les cœurs. */
  const versPistes = (l: Fiche[]): Promise<Piste[]> =>
    d.dePistes(l).catch(() => l.map(({ chemin: _, ...f }) => ({ ...net({ id: f.id, titre: f.titre, artiste: f.artiste, artisteId: f.artisteId, album: f.album, albumId: f.albumId, duree: f.duree, no: f.no, disque: f.disque, annee: f.annee, image: f.image }), qualite: f.qualite ?? 'bas' })))

  /** Les pistes d'un .m3u8 que le répertoire ne connaît pas encore, lues une fois par minute dans Jellyfin. */
  const lues = new Map<string, { le: number; v: Promise<Map<string, Fiche>> }>()
  function parJellyfin(id: string): Promise<Map<string, Fiche>> {
    const c = lues.get(id)
    if (c && ctx.now() - c.le < MINUTE) return c.v
    const p = jf.dePlaylist(id).then((r) => {
      const m = new Map<string, Fiche>()
      for (const i of r.Items) {
        if (i.Type !== undefined && i.Type !== 'Audio') continue
        rep.ajouteItem(i)
        const f = ficheDe(i)
        m.set(f.chemin, f)
      }
      return m
    }, () => new Map<string, Fiche>())
    lues.set(id, { le: ctx.now(), v: p })
    if (lues.size > 60) lues.delete(lues.keys().next().value!)
    return p
  }

  const resolues = new Map<string, { cle: string; v: Promise<Rang[]> }>()
  async function resoudre(m: Manifeste): Promise<Rang[]> {
    const texte = (await m3u8.lire(m.nomBrut)) ?? ''
    const cle = `${m.version}|${versionDe(texte)}|${rep.version()}|${rep.pret()}`
    const c = resolues.get(m.id)
    if (c?.cle === cle && rep.pret()) return c.v
    const p = resous(m, texte)
    resolues.set(m.id, { cle, v: p })
    p.catch(() => resolues.delete(m.id))
    if (resolues.size > 100) resolues.delete(resolues.keys().next().value!)
    return p
  }
  async function resous(m: Manifeste, texte: string): Promise<Rang[]> {
    const la = lireM3u8(texte)
    const vus = new Map<string, number>()
    const out: Rang[] = []
    const inconnus: { r: Rang; chemin: string }[] = []
    const seul = (r: Rang, t: Ligne) => {
      const id = lireId(t.piste)
      r.f = (id && rep.fiche(id)) || trouver(r.artiste, r.titre) || undefined
    }
    for (const [i, t] of lignesDe(m.json).entries()) {
      if (i % 25 === 24) await souffle()
      const artiste = texteDe(t?.artist), titre = texteDe(t?.title)
      if (!t || !titre) continue // gardé dans le fichier, mais le majordome le saute aussi
      const nom = etiquette(artiste, titre)
      const n = (vus.get(nom) ?? 0) + 1
      vus.set(nom, n)
      const r: Rang = net({ cle: `${versionDe(`${artiste}\n${titre}`).slice(0, 12)}${n > 1 ? `-${n}` : ''}`, i, artiste, titre, cat: nombre(t.cat) })
      out.push(r)
      const l = la.get(nom)
      const relatif = l && (l.length > 1 ? l.shift() : l[0])
      if (!relatif) {
        seul(r, t)
        continue
      }
      const chemin = posix.normalize(posix.join(d.racineJellyfin, 'Playlists', relatif)).normalize('NFC')
      r.f = rep.parChemin(chemin)
      if (!r.f) inconnus.push({ r, chemin })
    }
    if (inconnus.length) {
      const j = jumeauDe(await sansAttendre(duJellyfin(), []), m)
      const plus = j ? await sansAttendre(parJellyfin(j.Id), new Map<string, Fiche>(), 5000) : new Map<string, Fiche>()
      for (const { r, chemin } of inconnus) {
        r.f = plus.get(chemin)
        if (!r.f) seul(r, lignesDe(m.json)[r.i]!)
      }
    }
    return out
  }

  function ficheManifeste(m: Manifeste, l: Rang[], jumeau: Item | undefined): Playlist {
    const la = l.filter((r) => r.f)
    return net({
      id: m.id, nom: m.nom, image: jumeau?.ImageTags?.Primary ? jumeau.Id : undefined, pistes: la.length,
      duree: la.reduce((s, r) => s + r.f!.duree, 0), manifeste: true, sorte: 'manifeste' as const, manquants: l.length - la.length,
    })
  }
  async function pageManifeste(m: Manifeste): Promise<PagePlaylist> {
    const l = await resoudre(m)
    const jumeau = jumeauDe(await sansAttendre(duJellyfin(), []), m)
    const pistes = await versPistes(l.flatMap((r) => r.f ?? []))
    let n = 0
    const rangees = l.map((r): RangeePlaylist => (r.f ? { cle: r.cle, piste: pistes[n++] } : { cle: r.cle, manque: net({ artiste: r.artiste, titre: r.titre, cat: r.cat ?? importe.connu(r) }) }))
    return { playlist: ficheManifeste(m, l, jumeau), pistes, manquants: l.filter((r) => !r.f).map((r) => ({ artiste: r.artiste, titre: r.titre, rang: r.i + 1 })), rangees, version: m.version }
  }

  /* ---------- Les playlists natives ---------- */

  async function lireNative(id: string): Promise<Native> {
    const item = (await duJellyfin(true)).find((i) => i.Id === id)
    if (!item) throw new ErreurJellyfin('Cette playlist n’existe plus.', 404)
    const items = (await jf.dePlaylist(id)).Items
    const vus = new Map<string, number>()
    const cles = items.map((i) => {
      const n = (vus.get(i.Id) ?? 0) + 1
      vus.set(i.Id, n)
      return n > 1 ? `${i.Id}-${n}` : i.Id
    })
    const attente = (await etat()).suivis.filter((s) => s.playlist === id && !s.pose)
    const nom = item.Name ?? 'Sans nom'
    const ids = items.map((i) => i.Id)
    const brut = JSON.stringify({ nom, ids, attente })
    return { item, id, nom, items, ids, cles, attente, brut, version: versionDe(brut), lecture: nomM3u8(item) !== null }
  }
  async function pageNative(n: Native): Promise<PagePlaylist> {
    const audio = n.items.flatMap((x, i) => (x.Type === undefined || x.Type === 'Audio' ? [{ x, cle: n.cles[i] }] : []))
    const pistes = await d.enPistes(audio.map((a) => a.x))
    const rangees: RangeePlaylist[] = pistes.map((piste, i) => ({ cle: audio[i].cle, piste }))
    const manquants = n.attente.map((s, i) => ({ artiste: s.artiste, titre: s.titre, rang: rangees.length + i + 1 }))
    rangees.push(...n.attente.map((s) => ({ cle: `cat-${s.cat}`, manque: { artiste: s.artiste, titre: s.titre, cat: s.cat } })))
    return {
      playlist: net({ ...versPlaylist(n.item, false), pistes: pistes.length, sorte: n.lecture ? undefined : ('jellyfin' as const), manquants: n.attente.length }),
      pistes, manquants, rangees, version: n.version,
    }
  }

  /** Amène Jellyfin à cette liste, et vérifie : une entrée morte peut décaler les rangs, on reprend alors sur l'état réel. */
  async function applique(id: string, voulu: string[]) {
    for (let essai = 0; essai < 4; essai++) {
      const ici = (await jf.dePlaylist(id)).Items.map((i) => i.Id)
      const { retirer, inserer } = planifie(ici, voulu)
      if (!retirer.length && !inserer.length) return
      if (retirer.length) await jf.retirerDePlaylist(id, retirer)
      for (const x of inserer) {
        const fin = x.rang + x.ids.length === voulu.length
        await jf.ajouterAPlaylist(id, x.ids, fin ? undefined : x.rang)
      }
    }
    if (planifie((await jf.dePlaylist(id)).Items.map((i) => i.Id), voulu).retirer.length) throw new ErreurJellyfin('Jellyfin n’a pas pris toute la modification. Annule, puis réessaie.')
  }

  /** Une modification d'une playlist native : version, copie, écriture. `fn` rend la liste voulue, ou null si rien ne change. */
  function modifieNative(id: string, version: string | undefined, fn: (n: Native) => Promise<{ ids?: string[]; nom?: string; suivis?: Suivi[] } | null>, annulee = false): Promise<{ id: string; version: string }> {
    return verrou(id, async () => {
      const n = await lireNative(id)
      if (n.lecture) throw new Refus('Cette playlist vient d’un fichier que je ne gère pas : je peux seulement la lire.')
      if (version !== undefined && version !== n.version) throw new Perime()
      const x = await fn(n)
      if (!x) return { id, version: n.version }
      const copie = await copies.garde(id, { apres: '*', brut: n.brut, ...(annulee ? { annulee } : {}) })
      try {
        if (x.nom !== undefined && x.nom !== n.nom) await jf.renommerPlaylist(id, x.nom)
        if (x.ids) await applique(id, x.ids)
        if (x.suivis) {
          const e = await etat()
          e.suivis = [...e.suivis.filter((s) => s.playlist !== id || s.pose), ...x.suivis]
          await gardeEtat()
        }
      } finally {
        dis()
      }
      const apres = await lireNative(id)
      await copies.marque(id, copie, { apres: apres.version }) // restée à « * » si l'écriture a raté : « annuler » la remet quand même
      return { id, version: apres.version }
    })
  }

  /* ---------- De l'id à la playlist ---------- */

  type Cible = { sorte: 'manifeste'; id: string } | { sorte: 'jellyfin'; id: string }
  /** Accepte un id de manifeste, un id Jellyfin natif, et l'id Jellyfin (même ancien) d'une playlist de manifeste. */
  async function cible(x: unknown): Promise<Cible> {
    if (typeof x === 'string' && ID_MANIFESTE.test(x)) return { sorte: 'manifeste', id: x }
    const id = lireId(x)
    if (!id) throw new Refus('Playlist invalide.')
    const alias = (await etat()).alias[id]
    let i: Item | undefined
    try {
      i = (await duJellyfin()).find((p) => p.Id === id) ?? (alias ? undefined : (await duJellyfin(true)).find((p) => p.Id === id))
    } catch (e) {
      if (!alias) throw e
    }
    const nom = i && nomM3u8(i)
    if (nom) {
      const m = (await man.lireTout()).find((y) => y.nom === nom)
      if (m) return { sorte: 'manifeste', id: m.id }
    }
    return alias ? { sorte: 'manifeste', id: alias } : { sorte: 'jellyfin', id }
  }
  async function manifesteDe(id: string): Promise<Manifeste> {
    const m = (await man.lireTout()).find((x) => x.id === id)
    if (!m) throw new ErreurJellyfin('Cette playlist n’existe plus.', 404)
    return m
  }
  async function page(x: unknown): Promise<PagePlaylist> {
    const c = await cible(x)
    return c.sorte === 'manifeste' ? pageManifeste(await manifesteDe(c.id)) : pageNative(await lireNative(c.id))
  }

  async function liste(): Promise<Playlist[]> {
    const [ms, vus] = await Promise.all([man.lireTout(), duJellyfin().then((l) => ({ l, e: null }), (e: unknown) => ({ l: [] as Item[], e }))])
    if (vus.e && !ms.length) throw vus.e
    const noms = new Set(ms.map((m) => m.nom))
    const fichiers = new Set((await m3u8.noms()).map((n) => n.normalize('NFC')))
    const { suivis } = await etat()
    const out: Playlist[] = []
    for (const m of ms) out.push(ficheManifeste(m, await resoudre(m), jumeauDe(vus.l, m)))
    for (const i of vus.l) {
      const nom = nomM3u8(i)
      // Un .m3u8 sans manifeste : montré s'il existe encore, sinon Jellyfin est seulement en retard sur un renommage.
      if (nom !== null && (noms.has(nom) || !fichiers.has(nom))) continue
      const n = suivis.filter((s) => s.playlist === i.Id && !s.pose).length
      out.push(net({ ...versPlaylist(i, false), sorte: nom === null ? ('jellyfin' as const) : undefined, manquants: n || undefined }))
    }
    return out.sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { numeric: true, sensitivity: 'base' }))
  }

  /* ---------- Rebâtir les .m3u8, puis faire relire Jellyfin ---------- */

  const commande = d.rebatir.split(/\s+/).filter(Boolean)
  const aRebatir = new Set<string>()
  let minuterie: NodeJS.Timeout | undefined
  let rebatit: Promise<void> | null = null
  /** Regroupe les modifications qui se suivent ; jamais deux passages à la fois. */
  function rebatir(id: string) {
    if (!commande.length || ferme) return
    aRebatir.add(id)
    clearTimeout(minuterie)
    minuterie = setTimeout(() => {
      if (rebatit) return // la fin du passage en cours repartira
      rebatit = passe().finally(() => {
        rebatit = null
        if (aRebatir.size && !ferme) rebatir([...aRebatir][0])
      })
    }, d.regroupe ?? 1500)
    minuterie.unref()
  }
  async function passe() {
    const ids = [...aRebatir]
    aRebatir.clear()
    try {
      const r = await ctx.run(commande[0], commande.slice(1), { timeout: 180_000, killGroup: true })
      if (r.code !== 0) throw new Error(`code ${r.code}`)
    } catch (e) {
      ctx.log(`playlists non rebâties, le majordome le refera : ${msg(e)}`)
      return
    }
    await retireAnciens()
    try {
      const [ms, l] = [await man.lireTout(), await duJellyfin(true)]
      const neufs: { Path: string; UpdateType: 'Created' }[] = []
      for (const id of ids) {
        const m = ms.find((x) => x.id === id)
        if (!m) continue
        const j = jumeauDe(l, m)
        if (j) await jf.relirePlaylist(j.Id)
        else neufs.push({ Path: `${d.racineJellyfin}/Playlists/${m.nomBrut}.m3u8`, UpdateType: 'Created' })
      }
      if (neufs.length) await jf.fichiersChanges(neufs)
    } catch (e) {
      ctx.log(`Jellyfin n’a pas relu les playlists : ${msg(e)}`)
    }
    dis()
  }

  /** Retire les .m3u8 des noms qui n'existent plus, tant qu'aucun manifeste ne porte ce nom. */
  function retireAnciens(): Promise<void> {
    return verrou('anciens', async () => {
      const e = await etat()
      if (!e.anciens.length) return
      const noms = new Set((await man.lireTout()).flatMap((m) => [m.nom, m.nomBrut]))
      const partis: string[] = []
      for (const { nom } of e.anciens) {
        if (noms.has(nom) || noms.has(nom.normalize('NFC')) || !nomDeFichier(nom)) continue
        try {
          if (await m3u8.retire(nom)) partis.push(nom)
        } catch (err) {
          ctx.log(`ancien .m3u8 non retiré : ${msg(err)}`)
        }
      }
      e.anciens = e.anciens.filter((a) => !noms.has(a.nom) && ctx.now() - a.le < GARDE_ANCIENS)
      await gardeEtat()
      if (partis.length && commande.length) await jf.fichiersChanges(partis.map((n) => ({ Path: `${d.racineJellyfin}/Playlists/${n}.m3u8`, UpdateType: 'Deleted' }))).catch(() => {})
    })
  }
  async function quitte(m: Manifeste, nom: string) {
    const e = await etat()
    const j = (await sansAttendre(duJellyfin(), [])).find((i) => nomM3u8(i) === nom.normalize('NFC'))
    if (j) e.alias[j.Id] = m.id
    e.anciens = [...e.anciens.filter((a) => a.nom !== nom), { nom, le: ctx.now() }]
    await gardeEtat()
  }
  /** Tout ce qui suit l'écriture d'un manifeste. */
  async function suite(c: Change): Promise<{ id: string; version: string }> {
    if (c.change) {
      if (c.ancienNom) {
        await quitte(c.m, c.ancienNom)
        // Le nouveau nom reprend le .m3u8 de l'ancien : les chansons se voient sans attendre le script.
        if (nomDeFichier(c.ancienNom) && nomDeFichier(c.m.nomBrut)) await m3u8.copieSous(c.ancienNom, c.m.nomBrut).catch(() => {})
        await retireAnciens()
      }
      dis()
      rebatir(c.m.id)
    }
    return { id: c.m.id, version: c.m.version }
  }

  /** Refuse un nom déjà porté par une autre playlist, un manifeste ou un .m3u8. */
  async function libre(nom: string, sauf?: string) {
    const k = cleNom(nom)
    const e = await etat()
    const partis = new Set(e.anciens.map((a) => a.nom))
    const pris: string[] = []
    const miens = new Set<string>()
    for (const m of await man.lireTout()) {
      if (m.id === sauf) miens.add(cleNom(m.nom)).add(cleNom(m.fichier))
      else pris.push(m.nom, m.fichier)
    }
    for (const n of await m3u8.noms()) if (!miens.has(cleNom(n)) && !partis.has(n)) pris.push(n)
    for (const i of await sansAttendre(duJellyfin(), [], 4000)) if (i.Id !== sauf && nomM3u8(i) === null) pris.push(i.Name ?? '')
    if (pris.some((n) => cleNom(n) === k)) throw new Refus(`Tu as déjà une playlist « ${nom} ».`)
  }

  /* ---------- Les titres demandés par l'écran ---------- */

  /** `null` : introuvable. Un titre du catalogue déjà dans la bibliothèque devient sa piste. */
  async function lireTitres(x: unknown): Promise<(Voulu | null)[]> {
    if (!Array.isArray(x)) throw new Refus('Aucune chanson à ajouter.')
    if (x.length > MAX_TITRES) throw new Refus(`Pas plus de ${MAX_TITRES} chansons à la fois.`)
    const out: (Voulu | null)[] = []
    for (const [i, t] of (x as Record<string, unknown>[]).entries()) {
      if (i % 25 === 24) await souffle()
      if (t && 'piste' in t) {
        const id = lireId(t.piste)
        if (!id) throw new Refus('Chanson invalide.')
        const item = rep.fiche(id) ? null : await d.itemPiste(id)
        const fiche = rep.fiche(id) ?? (item && ficheDe(item))
        out.push(fiche ? { ...ecrit(fiche), fiche } : null)
      } else if (t && 'cat' in t) {
        const n = nombre(t.cat)
        if (!n) throw new Refus('Chanson invalide.')
        const cat = await importe.pisteCat(n)
        const fiche = cat && rep.trouver(cat.artiste, cat.titre, cat.duree)
        out.push(cat && { artiste: uneLigne(cat.artiste), titre: uneLigne(cat.titre), ...(fiche ? { ...ecrit(fiche), fiche } : {}), cat })
      } else {
        const artiste = uneLigne(typeof t?.artiste === 'string' ? t.artiste : '').slice(0, 300)
        const titre = uneLigne(typeof t?.titre === 'string' ? t.titre : '').slice(0, 300)
        if (!titre) throw new Refus('Chanson invalide.')
        const fiche = trouver(artiste, titre)
        out.push({ artiste, titre, ...(fiche ? { fiche } : {}) })
      }
    }
    return out
  }
  function ecrit(f: Fiche): { artiste: string; titre: string } {
    const prefixe = `${d.racineJellyfin}/`
    return f.chemin.startsWith(prefixe) ? pourMajordome(f, f.chemin.slice(prefixe.length)) : { artiste: uneLigne(f.artiste), titre: uneLigne(f.titre) }
  }
  const clesDe = (x: { artiste: string; titre: string; f?: Fiche; cat?: number }) => [
    cleTitre(x.artiste, x.titre),
    ...(x.f ? [`p:${x.f.id}`, cleTitre(x.f.artiste, x.f.titre)] : []),
    ...(x.cat ? [`c:${x.cat}`] : []),
  ]
  /** Sépare les nouveaux titres de ceux que la playlist a déjà. */
  function sansDoublons(l: Voulu[], vus: Set<string>): { neufs: Voulu[]; deja: number } {
    const neufs: Voulu[] = []
    for (const t of l) {
      const cles = clesDe({ ...t, f: t.fiche, cat: t.cat?.cat })
      if (cles.some((k) => vus.has(k))) continue
      cles.forEach((k) => vus.add(k))
      neufs.push(t)
    }
    return { neufs, deja: l.length - neufs.length }
  }
  const versLigne = (t: Voulu): Ligne => net({ artist: t.artiste, title: t.titre, cat: t.cat?.cat, piste: t.fiche?.id })

  /** Demande ces chansons à l'acquisition (une à la fois, YouTube en dernier : ce sont ses règles). */
  async function demander(l: { artiste: string; titre: string; cat?: number }[]): Promise<{ ajoutees: number; introuvables: number }> {
    if (!acquis) throw new Refus('Les téléchargements ne sont pas prêts.')
    const cats: PisteCat[] = []
    let introuvables = 0
    const aChercher: typeof l = []
    for (const t of l) {
      const p = t.cat ? await importe.pisteCat(t.cat) : null
      if (p) cats.push(p)
      else aChercher.push(t)
    }
    for (const p of await importe.auCatalogue(aChercher)) p ? cats.push(p) : introuvables++
    const r = cats.length ? await acquis.demander(cats) : { ajoutees: 0 }
    return { ajoutees: r.ajoutees, introuvables }
  }
  /** En arrière-plan, après la réponse à l'écran. */
  function demanderDerriere(l: Voulu[]) {
    const absents = l.filter((t) => !t.fiche).map((t) => ({ artiste: t.artiste, titre: t.titre, cat: t.cat?.cat }))
    if (absents.length) void demander(absents).then(() => dis(), (e: unknown) => ctx.log(`téléchargement d’une playlist : ${msg(e)}`))
  }

  /* ---------- Les actions ---------- */

  type Data = Record<string, unknown> | null | undefined
  const versionLue = (x: Data) => {
    if (typeof x?.version !== 'string' || !x.version) throw new Perime()
    return x.version
  }

  async function creer(x: Data) {
    const nom = nomValide(x?.nom)
    const titres = x?.titres === undefined ? [] : await lireTitres(x.titres)
    const { neufs, deja } = sansDoublons(titres.flatMap((t) => t ?? []), new Set())
    const m = await verrou('noms', async () => {
      await libre(nom)
      const prises = new Set((await man.lireTout()).map((y) => y.id))
      for (const f of await readdir(corbeille).catch(() => [] as string[])) prises.add(f.slice(0, -5).split('-')[1])
      const id = prises.has(idDuFichier(nom)) ? `m${randomBytes(12).toString('hex')}` : idDuFichier(nom)
      const source = typeof x?.source === 'string' && uneLigne(x.source) ? uneLigne(x.source).slice(0, 500) : 'Orbite'
      return man.cree(nom, { id, name: nom, title: nom, source, created: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(ctx.now()), tracks: neufs.map(versLigne) })
    })
    if (x?.telecharger === true) demanderDerriere(neufs)
    return { ...(await suite({ m, change: true })), ajoutes: neufs.length, deja, introuvables: titres.filter((t) => !t).length }
  }

  async function renommer(x: Data) {
    const c = await cible(x?.id)
    const nom = nomValide(x?.nom)
    return verrou('noms', async () => {
      await libre(nom, c.id)
      if (c.sorte === 'jellyfin') return modifieNative(c.id, undefined, async (n) => (n.nom === nom ? null : { nom }))
      return suite(
        await man.modifie(c.id, undefined, (json, m) => {
          if (m.nom === nom) return false
          // « BEST HITS 2026 🔥 » garde son décor : seul le nom dedans change.
          const titre = typeof json.title === 'string' ? json.title : ''
          json.title = titre.startsWith(m.nomBrut) ? nom + titre.slice(m.nomBrut.length) : nom
          json.name = nom
          return true
        }),
      )
    })
  }

  async function ajouter(x: Data) {
    const c = await cible(x?.id)
    const lus = await lireTitres(x?.titres)
    let introuvables = lus.filter((t) => !t).length
    let voulus = lus.flatMap((t) => t ?? [])
    let r = { neufs: [] as Voulu[], deja: 0 }
    let fin: { id: string; version: string }
    if (c.sorte === 'manifeste') {
      fin = await suite(
        await man.modifie(c.id, undefined, async (json, m) => {
          r = sansDoublons(voulus, new Set((await resoudre(m)).flatMap(clesDe)))
          if (!r.neufs.length) return false
          json.tracks = [...lignesDe(json), ...r.neufs.map(versLigne)]
          return true
        }),
      )
    } else {
      // Une playlist native ne connaît que des pistes : un titre absent a besoin de son id Deezer pour attendre.
      const sansId = voulus.filter((t) => !t.fiche && !t.cat)
      if (sansId.length) {
        const cats = await importe.auCatalogue(sansId)
        sansId.forEach((t, i) => cats[i] && (t.cat = cats[i]))
        introuvables += voulus.filter((t) => !t.fiche && !t.cat).length
        voulus = voulus.filter((t) => t.fiche || t.cat)
      }
      fin = await modifieNative(c.id, undefined, async (n) => {
        const vus = new Set([
          ...n.items.flatMap((i) => [`p:${i.Id}`, cleTitre(versPiste(i).artiste, versPiste(i).titre)]),
          ...n.attente.flatMap((s) => [`c:${s.cat}`, cleTitre(s.artiste, s.titre)]),
        ])
        r = sansDoublons(voulus, vus)
        if (!r.neufs.length) return null
        const ids = r.neufs.flatMap((t) => (t.fiche ? [t.fiche.id] : []))
        const suivis = r.neufs.flatMap((t): Suivi[] => (t.fiche ? [] : [{ playlist: c.id, cat: t.cat!.cat, artiste: t.artiste, titre: t.titre, duree: t.cat!.duree, le: ctx.now() }]))
        return { ...(ids.length ? { ids: [...n.ids, ...ids] } : {}), ...(suivis.length ? { suivis: [...n.attente, ...suivis] } : {}) }
      })
    }
    if (x?.telecharger === true) demanderDerriere(r.neufs)
    return { ...fin, ajoutes: r.neufs.length, deja: r.deja, introuvables }
  }

  async function retirer(x: Data) {
    const c = await cible(x?.id)
    const version = versionLue(x)
    const cles = new Set(Array.isArray(x?.cles) ? x.cles.filter((k): k is string => typeof k === 'string') : [])
    if (!cles.size) throw new Refus('Aucune chanson choisie.')
    if (c.sorte === 'jellyfin') {
      return modifieNative(c.id, version, async (n) => {
        const ids = n.ids.filter((_, i) => !cles.has(n.cles[i]))
        const suivis = n.attente.filter((s) => !cles.has(`cat-${s.cat}`))
        if (ids.length === n.ids.length && suivis.length === n.attente.length) return null
        return { ...(ids.length < n.ids.length ? { ids } : {}), ...(suivis.length < n.attente.length ? { suivis } : {}) }
      })
    }
    return suite(
      await man.modifie(c.id, version, async (json, m) => {
        const partis = new Set((await resoudre(m)).filter((r) => cles.has(r.cle)).map((r) => r.i))
        if (partis.size) json.tracks = lignesDe(json).filter((_, i) => !partis.has(i))
        return partis.size > 0
      }),
    )
  }

  async function deplacer(x: Data) {
    const c = await cible(x?.id)
    const version = versionLue(x)
    const cle = x?.cle, avant = x?.avant ?? null
    if (typeof cle !== 'string' || (avant !== null && typeof avant !== 'string')) throw new Refus('Déplacement invalide.')
    if (cle === avant) return { id: c.id, version }
    const absente = () => new Refus('Cette chanson n’est plus dans la playlist.')
    if (c.sorte === 'jellyfin') {
      return modifieNative(c.id, version, async (n) => {
        if (cle.startsWith('cat-')) throw new Refus('Cette chanson n’est pas encore arrivée : elle prendra la dernière place.')
        const de = n.cles.indexOf(cle)
        // Les titres qui attendent sont affichés après les autres : « avant l'un d'eux » veut dire à la fin.
        const vers = avant === null || avant.startsWith('cat-') ? n.ids.length : n.cles.indexOf(avant)
        if (de < 0 || vers < 0) throw absente()
        const ids = [...n.ids]
        const [id] = ids.splice(de, 1)
        ids.splice(vers > de ? vers - 1 : vers, 0, id)
        return ids.every((y, i) => y === n.ids[i]) ? null : { ids }
      })
    }
    return suite(
      await man.modifie(c.id, version, async (json, m) => {
        const l = await resoudre(m)
        const de = l.find((r) => r.cle === cle)?.i
        const lignes = lignesDe(json)
        const vers = avant === null ? lignes.length : l.find((r) => r.cle === avant)?.i
        if (de === undefined || vers === undefined) throw absente()
        if (vers === de || vers === de + 1) return false
        const out = [...lignes]
        const [t] = out.splice(de, 1)
        out.splice(vers > de ? vers - 1 : vers, 0, t)
        json.tracks = out
        return true
      }),
    )
  }

  async function telecharger(x: Data) {
    const c = await cible(x?.id)
    if (c.sorte === 'manifeste') {
      const m = await manifesteDe(c.id)
      const r = await demander((await resoudre(m)).filter((y) => !y.f))
      dis() // les ids Deezer trouvés paraissent dans la page
      return { id: c.id, version: m.version, ...r }
    }
    const n = await lireNative(c.id)
    return { id: c.id, version: n.version, ...(await demander(n.attente)) }
  }

  async function annuler(x: Data) {
    const c = await cible(x?.id)
    return verrou('noms', async () => {
      if (c.sorte === 'manifeste') return suite(await man.annule(c.id))
      const der = await copies.derniere(c.id)
      if (!der) throw new Refus('Il n’y a rien à annuler.')
      const r = await modifieNative(c.id, undefined, async (n) => {
        if (der.copie.apres !== '*' && der.copie.apres !== n.version) throw new Perime()
        const a = JSON.parse(der.copie.brut) as { nom: string; ids: string[]; attente: Suivi[] }
        return { nom: a.nom, ids: a.ids, suivis: a.attente }
      }, true)
      await copies.oublie(c.id, der.nom)
      return r
    })
  }

  async function jette(c: Omit<Corbeille, 'le'>): Promise<string> {
    await mkdir(corbeille, { recursive: true })
    const cid = `${ctx.now()}-${c.id}`
    await ecrire(join(corbeille, `${cid}.json`), JSON.stringify({ le: ctx.now(), ...c }))
    return cid
  }
  async function supprimer(x: Data) {
    const c = await cible(x?.id)
    let cid = ''
    if (c.sorte === 'manifeste') {
      const m = await verrou('noms', () =>
        man.retire(c.id, async (y) => {
          cid = await jette({ sorte: 'manifeste', id: y.id, nom: y.nom, fichier: y.fichier, brut: y.brut })
        }),
      )
      await quitte(m, m.nomBrut)
      await retireAnciens()
      // Un passage du majordome déjà en route peut réécrire le .m3u8 : on repasse après lui.
      setTimeout(() => void (ferme || retireAnciens().catch(() => {})), 30_000).unref()
    } else {
      await verrou(c.id, async () => {
        const n = await lireNative(c.id)
        const non = refusDEffacer(n.item, d.racineJellyfin)
        if (non) throw new Refus(non)
        cid = await jette({ sorte: 'jellyfin', id: c.id, nom: n.nom, brut: n.brut })
        await jf.supprimerPlaylist(c.id, d.racineJellyfin)
        const e = await etat()
        e.suivis = e.suivis.filter((s) => s.playlist !== c.id)
        await gardeEtat()
      })
      vues = null
    }
    dis()
    return { corbeille: cid }
  }
  async function restaurer(x: Data) {
    const cid = x?.corbeille
    if (typeof cid !== 'string' || !/^\d{1,15}-(?:m[0-9a-f]{24}|[0-9a-f]{32})$/.test(cid)) throw new Refus('Playlist invalide.')
    const f = join(corbeille, `${cid}.json`)
    return verrou('noms', async () => {
      const c = await lireJson<Corbeille>(f)
      if (!c) throw new Refus('Cette playlist n’est plus dans la corbeille.')
      await libre(c.nom)
      let r: { id: string; version: string }
      if (c.sorte === 'manifeste') {
        const fichier = c.fichier ?? c.nom
        if (!nomDeFichier(fichier)) throw new Refus('Nom de playlist invalide.')
        const pris = (await man.lireTout()).some((m) => m.id === c.id)
        const json = JSON.parse(c.brut) as Record<string, unknown>
        const garde = !pris && (json.id === c.id || idDuFichier(fichier) === c.id)
        const id = pris ? `m${randomBytes(12).toString('hex')}` : c.id
        r = await suite({ m: await man.cree(fichier, {}, garde ? c.brut : JSON.stringify({ ...json, id }, null, 2)), change: true })
      } else {
        const a = JSON.parse(c.brut) as { nom: string; ids: string[]; attente: Suivi[] }
        const id = await jf.creerPlaylist(a.nom, a.ids.slice(0, 100))
        if (a.ids.length > 100) await jf.ajouterAPlaylist(id, a.ids.slice(100))
        const e = await etat()
        e.suivis.push(...a.attente.map((s) => ({ ...s, playlist: id })))
        await gardeEtat()
        dis()
        r = { id, version: (await lireNative(id)).version }
      }
      await rm(f, { force: true }) // elle vit de nouveau à sa place
      return r
    })
  }

  /* ---------- Une chanson demandée est arrivée ---------- */

  /** Fait entrer une piste dans une playlist native, à la place de sa copie YouTube s'il y en a une. */
  async function entre(s: Suivi, piste: string, encore: boolean) {
    await verrou(s.playlist, async () => {
      const e = await etat()
      if (!e.suivis.includes(s)) return // retirée entre-temps
      if (s.pose !== piste) {
        const avant = (await lireNative(s.playlist)).version
        const ids = (await jf.dePlaylist(s.playlist)).Items.map((i) => i.Id)
        const rang = s.pose ? ids.indexOf(s.pose) : -1
        if (s.pose && rang < 0) {
          // L’utilisateur l'a retirée de la playlist : on ne la remet pas.
        } else if (!ids.includes(piste)) await applique(s.playlist, rang < 0 ? [...ids, piste] : ids.map((y, i) => (i === rang ? piste : y)))
        else if (rang >= 0) await applique(s.playlist, ids.filter((_, i) => i !== rang))
        if (encore) s.pose = piste
        else e.suivis = e.suivis.filter((y) => y !== s)
        await gardeEtat()
        // Une chanson qui arrive ne bloque pas « annuler » : la dernière modification de l’utilisateur reste la dernière.
        const der = await copies.derniere(s.playlist)
        if (der?.copie.apres === avant) await copies.marque(s.playlist, der.nom, { apres: (await lireNative(s.playlist)).version })
      } else if (!encore) {
        e.suivis = e.suivis.filter((y) => y !== s)
        await gardeEtat()
      }
    })
    dis()
  }
  async function arrivee(x: Demande) {
    const piste = x.piste
    if (!piste) return
    for (const s of [...(await etat()).suivis]) {
      if (s.cat !== x.cat.cat && !memeChanson(s, x.cat)) continue
      await entre(s, piste.id, !!x.chercheMieux).catch((e: unknown) => ctx.log(`chanson pas encore dans sa playlist : ${msg(e)}`))
    }
    let touchee = false
    for (const m of await man.lireTout()) {
      if (!lignesDe(m.json).some((t) => t && (nombre(t.cat) === x.cat.cat || memeChanson({ artiste: texteDe(t.artist), titre: texteDe(t.title) }, x.cat)))) continue
      touchee = true
      rebatir(m.id)
    }
    if (touchee) dis()
  }

  /* ---------- La ronde ---------- */

  async function ronde() {
    await retireAnciens()
    const e = await etat()
    const n = e.suivis.length
    e.suivis = e.suivis.filter((s) => !s.pose || ctx.now() - s.le < GARDE_SUIVIS)
    if (e.suivis.length !== n) await gardeEtat()
    // Arrivée par un autre chemin (Lidarr, le majordome), ou pendant qu'Orbite était arrêté.
    for (const s of e.suivis.filter((y) => !y.pose)) {
      const f = rep.trouver(s.artiste, s.titre, s.duree || undefined)
      if (f) await entre(s, f.id, f.qualite === 'youtube')
    }
  }
  /** Le majordome a changé quelque chose pendant qu'une page regarde. */
  let empreinte: string | null = null
  async function guette() {
    if (!ctx.hub.watched(SUJET)) return void (empreinte = null)
    const noms = (await readdir(d.manifestes).catch(() => [] as string[])).filter((f) => f.endsWith('.json'))
    const chemins = [...noms.map((f) => join(d.manifestes, f)), ...(await m3u8.noms()).map((x) => join(d.dossier, `${x}.m3u8`))]
    const neuve = (await Promise.all(chemins.map(async (c) => `${c}:${(await stat(c).catch(() => null))?.mtimeMs}`))).join('\n')
    if (empreinte !== null && neuve !== empreinte) dis()
    empreinte = neuve
  }
  const depart = setTimeout(() => void ronde().catch(() => {}), 20_000)
  const tour = setInterval(() => void ronde().catch((e: unknown) => ctx.log(`playlists : ${msg(e)}`)), 10 * MINUTE)
  const guet = setInterval(() => void guette().catch(() => {}), MINUTE)
  for (const t of [depart, tour, guet]) t.unref()
  ctx.app.addHook('onClose', async () => {
    ferme = true
    clearTimeout(minuterie)
    clearTimeout(depart)
    clearInterval(tour)
    clearInterval(guet)
  })

  /** L'erreur à montrer à l’utilisateur. Un message système peut contenir un chemin : il reste dans le journal. */
  function ditErreur(nom: string, e: unknown, phrase: string): Error {
    if (e instanceof Refus || e instanceof ErreurJellyfin || e instanceof CatalogueMuet || e instanceof PasTrouve) return e
    ctx.log(`${nom} : ${msg(e)}`)
    return new Error(phrase)
  }
  const actions: Record<string, (x: Data) => Promise<unknown>> = {
    playlistCreer: creer, playlistRenommer: renommer, playlistAjouter: ajouter, playlistRetirer: retirer, playlistDeplacer: deplacer,
    playlistTelecharger: telecharger, playlistSupprimer: supprimer, playlistRestaurer: restaurer, playlistAnnuler: annuler,
  }
  for (const [nom, fn] of Object.entries(actions)) {
    ctx.hub.onAction('musique', nom, async (x: Data) => {
      try {
        return await fn(x)
      } catch (e) {
        throw ditErreur(nom, e, 'La playlist n’a pas pu être modifiée.')
      }
    })
  }
  ctx.hub.provide(SUJET, () => ({ v }))

  return {
    liste,
    page,
    apercu: importe.apercu,
    /** Pour l'IA : ajouter (et télécharger) par le même chemin que l'écran, et chercher sans rien créer. */
    ajouter: actions.playlistAjouter,
    ici: trouverTous,
    auCatalogue: importe.auCatalogue,
    refus: ditErreur,
    /** Les pistes d'une playlist, pour le shuffle. */
    pistes: async (id: string) => (await page(id)).pistes,
    /** L'id stable d'une playlist : un seul sac de shuffle, quel que soit l'id employé par une vieille file. */
    canon: async (id: string) => (await cible(id)).id,
    brancher: (a: Acquis) => void (acquis = a),
    demandePrete: (x: Demande) => void arrivee(x).catch((e: unknown) => ctx.log(`playlists : ${msg(e)}`)),
    /** Pour les tests. */
    ronde,
  }
}
/** Les actions du lot 3, pour les fermer quand la clé de Jellyfin manque. */
export const ACTIONS = ['playlistCreer', 'playlistRenommer', 'playlistAjouter', 'playlistRetirer', 'playlistDeplacer', 'playlistTelecharger', 'playlistSupprimer', 'playlistRestaurer', 'playlistAnnuler']
