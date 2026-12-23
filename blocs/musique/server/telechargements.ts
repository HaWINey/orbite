import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import type { AlbumCat, Demande, Piste, PisteCat, Qualite } from '../types.ts'
import { choisit, clesDe, decoupe, memeChanson, norm, artistePrincipal, requetes, type Candidat, type Cible, type Format, type ReponseSlskd } from './appariement.ts'
import type { Catalogue } from './catalogue.ts'
import type { Outils } from './jellyfin.ts'
import type { Lidarr } from './lidarr.ts'
import { FichierRefuse, type Etiquettes, type Range, type Verifie } from './range.ts'
import { ErreurService, ErreurTransfert, type Soulseek } from './soulseek.ts'
import type { Youtube } from './youtube.ts'

/**
 * La file des chansons demandées. Une seule télécharge à la fois ; la file survit à un redémarrage.
 * Ordre de qualité : FLAC (Soulseek) → Lidarr → MP3 320 (Soulseek) → YouTube en tout dernier. Après une copie YouTube,
 * le FLAC est encore cherché, de plus en plus rarement. Rien n'est jamais effacé de la bibliothèque.
 */

const MIN = 60_000, HEURE = 60 * MIN, JOUR = 24 * HEURE
/** Les reprises après une copie YouTube ; ensuite, une fois par mois. */
export const REPRISES = [HEURE, 6 * HEURE, JOUR, 3 * JOUR, 7 * JOUR, 14 * JOUR]
const GARDE_FINIES = 200
export const MAX_ACTIVES = 2_000
const MONTRE = 200

type Interne = Demande & {
  /** Ordre de passage : une chanson touchée par l’utilisateur passe avant un album, un album avant une discographie. */
  rang: 0 | 1 | 2
  seq: number
  refus: string[]
  refusPistes: string[]
  essais: number
  prochain?: number
  /** Notre transfert en cours dans slskd, à annuler si Orbite redémarre au milieu. */
  transfert?: { u: string; id: string }
  /** Le fichier rangé, que Jellyfin n'a pas encore vu. */
  fichier?: string
  /** Ce qui identifie le fichier choisi (pour « mauvaise version »). */
  choisi?: string[]
}
type Etat = { v: 1; demandes: Interne[]; /** albums d'une discographie pas encore ajoutés */ albums: number[]; /** album Deezer → dernière recherche dans Lidarr */ lidarr: Record<string, number> }

export type Deps = {
  outils: Outils
  catalogue: Pick<Catalogue, 'album' | 'artiste' | 'piste' | 'infosAlbum' | 'pochette'>
  soulseek: Soulseek
  lidarr: Lidarr
  youtube: Youtube
  range: Range
  fichier: string
  now: () => number
  log: (m: string) => void
  publie: (l: Demande[]) => void
  /** Soulseek ne marche pas (null : tout va bien). */
  panne: (message: string | null) => void
  /** Une chanson vient d'arriver, ou une meilleure copie a remplacé la sienne. */
  prete?: (d: Demande) => void
  /** Rythme des annonces à l'écran (ms). */
  rythme?: number
}
export type Ajout = { ids: string[]; ajoutees: number; deja: number }

const FERME = Symbol('fermeture'), PLUS_TARD = Symbol('plus tard'), ANNULE = Symbol('annulation')
const bonne = (q: Qualite) => q === 'flac' || q === '320'
const active = (d: Interne) => d.etat === 'attente' || d.etat === 'recherche' || d.etat === 'telecharge' || d.etat === 'range'
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

function montre(d: Interne): Demande {
  const { rang, seq, refus, refusPistes, essais, prochain, transfert, fichier, choisi, ...reste } = d
  return { ...reste, ...(reste.progres === undefined ? {} : { progres: Math.round(reste.progres * 100) / 100 }) }
}

export function makeTelechargements(d: Deps) {
  let etat: Etat = { v: 1, demandes: [], albums: [], lidarr: {} }
  let seq = 0
  let ferme = false
  let enMarche = false
  let reveil: NodeJS.Timeout | undefined
  let courant: { d: Interne; mieux: boolean; ctl: AbortController } | null = null
  /** Les fichiers rangés qu'on attend de voir dans Jellyfin. */
  const finitions = new Map<string, AbortController>()
  /** Le dernier bon partageur de chaque album : ses autres chansons viennent souvent du même disque. */
  const partageurs = new Map<number, string>()

  /* ---------- Le disque et l'écran ---------- */

  let ecriture: Promise<void> = Promise.resolve()
  let aEcrire: NodeJS.Timeout | undefined
  function ecris(): Promise<void> {
    clearTimeout(aEcrire)
    aEcrire = undefined
    ecriture = ecriture.then(async () => {
      const part = `${d.fichier}.part`
      await mkdir(dirname(d.fichier), { recursive: true })
      await writeFile(part, JSON.stringify(etat, (k, v) => (k === 'progres' ? undefined : v)))
      await rename(part, d.fichier)
    }).catch((e) => d.log(`file des téléchargements non gardée : ${msg(e)}`))
    return ecriture
  }
  const garde = () => void (aEcrire ??= setTimeout(ecris, 250))

  function liste(): Demande[] {
    const l = etat.demandes
    const prises = l.length <= MONTRE ? l : [
      ...l.filter(active).sort((a, b) => Number(a.etat === 'attente') - Number(b.etat === 'attente') || a.rang - b.rang || a.seq - b.seq).slice(0, MONTRE / 2),
      ...l.filter((x) => !active(x)).sort((a, b) => b.le - a.le).slice(0, MONTRE / 2),
    ]
    return [...prises].sort((a, b) => b.le - a.le || a.seq - b.seq).map(montre)
  }
  const rythme = d.rythme ?? 1_000
  let annonce: NodeJS.Timeout | undefined
  let derniere = 0
  /** Au plus une annonce par seconde (moins quand la liste est longue). */
  function dis() {
    if (annonce || ferme) return
    const pas = rythme * (etat.demandes.length > 60 ? 3 : 1)
    annonce = setTimeout(() => {
      annonce = undefined
      derniere = Date.now()
      d.publie(liste())
    }, Math.max(0, derniere + pas - Date.now()))
    annonce.unref()
  }
  function change(x: Interne, p: Partial<Interne>) {
    Object.assign(x, p)
    for (const k of Object.keys(p) as (keyof Interne)[]) if (p[k] === undefined) delete x[k]
    if (Object.keys(p).some((k) => k !== 'progres' && k !== 'detail')) garde()
    dis()
    // Au tour suivant : une copie YouTube reçoit « chercheMieux » juste après « prete ».
    if (x.piste && (p.etat === 'prete' || p.piste)) setImmediate(() => void (!ferme && x.etat === 'prete' && x.piste && d.prete?.(montre(x))))
  }

  /* ---------- Ajouter ---------- */

  const enMieux = (x: Interne) => x.etat === 'prete' && !!x.chercheMieux

  function elague() {
    const finies = etat.demandes.filter((x) => !active(x) && !enMieux(x)).sort((a, b) => b.le - a.le)
    if (finies.length <= GARDE_FINIES) return
    const partent = new Set(finies.slice(GARDE_FINIES))
    etat.demandes = etat.demandes.filter((x) => !partent.has(x))
  }

  const pareille = (c: PisteCat) => etat.demandes.find((x) => x.cat.cat === c.cat) ?? etat.demandes.find((x) => active(x) && memeChanson(x.cat, c))

  function remet(x: Interne, p: Partial<Interne> = {}) {
    change(x, { etat: 'attente', detail: undefined, progres: undefined, source: undefined, qualite: undefined, piste: undefined, chercheMieux: undefined, prochain: undefined, fichier: undefined, choisi: undefined, essais: 0, ...p })
  }

  async function ajouteUne(cat: PisteCat, rang: 0 | 1 | 2, le: number): Promise<{ d: Interne | null; neuve: boolean }> {
    const { locale: _, ...propre } = cat
    const deja = pareille(cat)
    if (deja) {
      if (deja.etat === 'prete' && deja.piste && !(await d.outils.piste(deja.piste.id).catch(() => deja.piste))) remet(deja, { rang, le })
      else if (deja.etat === 'echec' || deja.etat === 'annulee') remet(deja, { rang, le })
      else if (active(deja) && rang < deja.rang) change(deja, { rang })
      return { d: deja, neuve: false }
    }
    const ici = await d.outils.trouver(cat.artiste, cat.titre, cat.duree).catch(() => null)
    if (ici && bonne(ici.qualite) && rang === 2) return { d: null, neuve: false } // déjà là : une discographie n'encombre pas la liste
    const encore = pareille(cat) // une demande identique a pu entrer pendant l'attente
    if (encore) return { d: encore, neuve: false }
    if (etat.demandes.filter((x) => active(x)).length >= MAX_ACTIVES) throw new Error(`Il y a déjà ${MAX_ACTIVES} chansons en attente. Laisse la file avancer un peu.`)
    const x: Interne = { id: randomUUID(), cat: propre, etat: 'attente', le, rang, seq: ++seq, refus: [], refusPistes: [], essais: 0 }
    if (ici) poseLocale(x, ici)
    etat.demandes.push(x)
    return { d: x, neuve: !ici || !bonne(ici.qualite) }
  }
  /** L’utilisateur a déjà la chanson : prête tout de suite, et on cherche mieux si c'est une petite qualité. */
  function poseLocale(x: Interne, p: Piste) {
    Object.assign(x, { etat: 'prete', piste: p, qualite: p.qualite, ...(bonne(p.qualite) ? { detail: 'Déjà dans ta bibliothèque.' } : { chercheMieux: true, prochain: d.now(), detail: 'Déjà là, mais je cherche une meilleure qualité.' }) })
  }

  async function ajoute(pistes: PisteCat[], rang: 0 | 1 | 2): Promise<Ajout> {
    const le = d.now()
    const r: Ajout = { ids: [], ajoutees: 0, deja: 0 }
    try {
      for (const p of pistes) {
        const x = await ajouteUne(p, rang, le)
        if (x.d && !r.ids.includes(x.d.id)) r.ids.push(x.d.id)
        if (x.neuve) r.ajoutees++
        else r.deja++
      }
    } finally {
      elague()
      dis()
      await ecris()
      // Une vraie demande passe avant une reprise de fond.
      if (courant?.mieux && etat.demandes.some((x) => x.etat === 'attente')) courant.ctl.abort(PLUS_TARD)
      void tourne()
    }
    return r
  }

  /** Des chansons déjà choisies au catalogue (une playlist). */
  const demander = (pistes: PisteCat[]) => ajoute(pistes, pistes.length === 1 ? 0 : 1)

  let ajouteAlbums = false
  /** Une discographie entre album par album, sans retenir l'écran. Ce qui reste survit à un redémarrage. */
  async function videAlbums() {
    if (ajouteAlbums) return
    ajouteAlbums = true
    try {
      for (let n = 0; etat.albums.length && !ferme; ) {
        const cat = etat.albums[0]
        try {
          await ajoute((await d.catalogue.album(cat, true)).pistes, 2)
          n = 0
        } catch (e) {
          d.log(`album ${cat} de la discographie : ${msg(e)}`)
          if (++n >= 5) break // Deezer est en panne : la suite attend le prochain démarrage ou une nouvelle demande
          if (etat.albums.length > 1) etat.albums.push(cat)
        }
        etat.albums.shift()
        garde()
      }
    } finally {
      ajouteAlbums = false
    }
  }

  async function telecharger(type: unknown, cat: unknown): Promise<Ajout> {
    const n = Number(cat)
    if (!Number.isSafeInteger(n) || n <= 0) throw new Error('Je ne reconnais pas cette chanson.')
    if (type === 'piste') return ajoute([(await d.catalogue.piste(n)).piste], 0)
    if (type === 'album') {
      const { pistes } = await d.catalogue.album(n, true)
      if (!pistes.length) throw new Error('Deezer ne donne aucune chanson pour cet album.')
      return ajoute(pistes, 1)
    }
    if (type !== 'artiste') throw new Error('Demande inconnue.')
    const { albums } = await d.catalogue.artiste(n, true)
    // Les vrais albums d'abord : un single qui y figure déjà ne sera pas repris.
    const poids = (a: AlbumCat) => (a.genre === 'album' ? 0 : a.genre === 'ep' ? 1 : 2)
    const l = albums.filter((a) => a.genre !== 'compile').sort((a, b) => poids(a) - poids(b) || (a.annee ?? 0) - (b.annee ?? 0)).map((a) => a.cat)
    if (!l.length) throw new Error('Deezer ne donne aucun album pour cet artiste.')
    etat.albums = [...new Set([...etat.albums, ...l])]
    await ecris()
    void videAlbums()
    return { ids: [], ajoutees: 0, deja: 0 }
  }

  /* ---------- Les boutons ---------- */

  const trouve = (id: unknown) => {
    const x = etat.demandes.find((y) => y.id === id)
    if (!x) throw new Error('Cette demande n’existe plus.')
    return x
  }

  function annuler(id: unknown) {
    const x = trouve(id)
    if (active(x)) change(x, { etat: 'annulee', progres: undefined, detail: x.fichier ? 'Annulée. Le fichier déjà rangé reste dans ta bibliothèque.' : 'Annulée.' })
    else if (enMieux(x)) change(x, { chercheMieux: undefined, prochain: undefined, detail: 'Je garde cette copie.' })
    else return montre(x)
    if (courant?.d === x) courant.ctl.abort(ANNULE)
    finitions.get(x.id)?.abort(ANNULE)
    return montre(x)
  }
  function reessayer(id: unknown) {
    const x = trouve(id)
    if (x.etat === 'echec' || x.etat === 'annulee') remet(x, { rang: 0 })
    else if (x.etat === 'prete' && x.qualite && !bonne(x.qualite)) change(x, { chercheMieux: true, prochain: d.now(), detail: 'Je cherche une meilleure qualité…' })
    void tourne()
    return montre(x)
  }
  /** « Mauvaise version » : ce fichier-là ne sera plus choisi. Il reste sur le disque. */
  function mauvaise(id: unknown) {
    const x = trouve(id)
    if (x.etat !== 'prete') throw new Error('Cette chanson n’est pas encore prête.')
    if (courant?.d === x) courant.ctl.abort(ANNULE)
    finitions.get(x.id)?.abort(ANNULE)
    remet(x, {
      rang: 0,
      refus: [...new Set([...x.refus, ...(x.choisi ?? []), ...(x.fichier ? [`fichier:${x.fichier}`] : [])])],
      refusPistes: [...new Set([...x.refusPistes, ...(x.piste ? [x.piste.id] : [])])],
      detail: 'Je cherche une autre version.',
    })
    void tourne()
    return montre(x)
  }

  /* ---------- Une chanson ---------- */

  async function traite(x: Interne, mieux: boolean, signal: AbortSignal) {
    /** Pendant une reprise, la chanson reste « prête » : seul le détail change. */
    const dit = (p: Partial<Interne>) => {
      if (signal.aborted) return
      change(x, mieux ? { detail: p.detail ?? x.detail } : p)
    }
    dit({ etat: 'recherche', source: undefined, progres: undefined, detail: mieux ? 'Je cherche le FLAC…' : 'Je cherche la chanson…' })
    if (x.transfert) {
      await d.soulseek.annule(x.transfert.u, x.transfert.id) // resté d'avant un redémarrage
      change(x, { transfert: undefined })
    }

    if (mieux && x.fichier && !x.fichier.includes('/Singles (YouTube)/')) return attendsJellyfin(x, x.fichier, /\.flac$/i.test(x.fichier) ? 'flac' : '320', true, x.choisi ?? [])

    // Entre-temps, Lidarr ou soularr l'ont peut-être apportée.
    const ici = await d.outils.trouver(x.cat.artiste, x.cat.titre, x.cat.duree).catch(() => null)
    signal.throwIfAborted()
    if (ici && !x.refusPistes.includes(ici.id)) {
      if (bonne(ici.qualite)) return change(x, { etat: 'prete', piste: ici, qualite: ici.qualite, source: undefined, progres: undefined, chercheMieux: undefined, prochain: undefined, detail: 'Dans ta bibliothèque.' })
      if (!mieux) return change(x, { etat: 'prete', piste: ici, qualite: ici.qualite, chercheMieux: true, prochain: d.now(), detail: 'Déjà là, mais je cherche une meilleure qualité.' })
    }

    let artistes = [x.cat.artiste]
    try {
      const f = await d.catalogue.piste(x.cat.cat)
      artistes = f.artistes
      const { extrait: _, ...plus } = f.piste
      Object.assign(x.cat, plus)
    } catch {
      /* on garde ce que la recherche avait donné */
    }
    signal.throwIfAborted()
    const cible: Cible = { titre: x.cat.titre, artiste: x.cat.artiste, artistes, album: x.cat.album, duree: x.cat.duree }

    let ennui = null as string | null
    let reponses = null as ReponseSlskd[] | null
    let mort = false
    /** Cherche sur Soulseek ; les réponses resservent pour le MP3. */
    const cherche = async () => {
      if (reponses) return reponses
      reponses = []
      await d.soulseek.verifie(signal)
      for (const q of requetes(cible)) {
        try {
          reponses.push(...(await d.soulseek.cherche(q, signal)))
        } catch (e) {
          if (!reponses.length || !(e instanceof ErreurService)) throw e
          break // les premières réponses suffisent
        }
        if (choisit(cible, reponses, 'flac', { refus: x.refus }).length >= 3) break
      }
      d.panne(null)
      return reponses
    }

    const surSoulseek = async (format: Format): Promise<boolean> => {
      let l: Candidat[]
      try {
        l = choisit(cible, await cherche(), format, { refus: x.refus, prefere: partageurs.get(x.cat.albumCat) })
      } catch (e) {
        signal.throwIfAborted()
        if (!(e instanceof ErreurService)) throw e
        ennui = e.message
        d.panne(e.message)
        return false
      }
      const mot = format === 'flac' ? 'FLAC' : 'MP3 320'
      const enFile: Candidat[] = []
      const essaie = async (c: Candidat, patience: number): Promise<boolean> => {
        dit({ etat: 'telecharge', source: 'soulseek', qualite: format === 'flac' ? 'flac' : '320', progres: 0, detail: `${mot} trouvé sur Soulseek, je le demande…` })
        try {
          const f = await d.soulseek.telecharge(c, {
            signal, patience,
            commence: (id) => change(x, { transfert: { u: c.utilisateur, id } }),
            avance: (a) => dit({ progres: a.progres, detail: a.enFile ? `En file chez un partageur${a.place ? ` (place ${a.place})` : ''}…` : `${mot} en route…` }),
          })
          change(x, { transfert: undefined })
          dit({ etat: 'range', progres: undefined, detail: 'Je vérifie le fichier…' })
          const v = await d.range.verifie(f, cible, format)
          signal.throwIfAborted()
          await pose(x, f, v, clesDe(c), mieux, signal)
          partageurs.set(x.cat.albumCat, c.utilisateur)
          return true
        } catch (e) {
          signal.throwIfAborted()
          change(x, { transfert: undefined })
          if (e instanceof FichierRefuse) {
            d.log(`fichier refusé (${e.message}) : ${c.fichier}`)
            change(x, { refus: [...x.refus, ...clesDe(c)].slice(-200) })
          } else if (e instanceof ErreurTransfert) {
            if (e.file) enFile.push(c)
          } else if (e instanceof ErreurService) {
            mort = true
            ennui = e.message
            d.panne(e.message)
          } else throw e
          return false
        }
      }
      for (const c of l) {
        if (await essaie(c, c.libre ? 60_000 : 120_000)) return true
        if (mort) return false
      }
      // Tous occupés : on patiente chez le meilleur avant de baisser la qualité.
      return !!enFile[0] && (await essaie(enFile[0], 8 * MIN))
    }

    if (await surSoulseek('flac')) return
    signal.throwIfAborted()

    dit({ etat: 'recherche', source: 'lidarr', qualite: undefined, progres: undefined, detail: 'Pas de FLAC sur Soulseek, je demande à Lidarr…' })
    try {
      const cle = String(x.cat.albumCat)
      const deja = d.now() - (etat.lidarr[cle] ?? -Infinity) < JOUR
      const f = await d.lidarr(cible, { signal, deja, dit: (detail, progres) => dit(progres === undefined ? { detail } : { etat: 'telecharge', progres, detail }) })
      if (!deja) {
        etat.lidarr[cle] = d.now()
        for (const [k, a] of Object.entries(etat.lidarr)) if (d.now() - a > JOUR) delete etat.lidarr[k]
        garde()
      }
      if (f && !x.refus.includes(`fichier:${f}`)) {
        const format = /\.(flac|mp3)$/i.exec(f)?.[1].toLowerCase() as Format | undefined
        if (format) {
          const v = await d.range.verifie(f, cible, format)
          signal.throwIfAborted()
          return attendsJellyfin(x, f, v.qualite, mieux, [])
        }
      }
    } catch (e) {
      signal.throwIfAborted()
      if (e instanceof ErreurService) ennui ??= e.message
      d.log(`Lidarr : ${msg(e)}`)
    }
    signal.throwIfAborted()

    if (await surSoulseek('mp3')) return
    signal.throwIfAborted()

    if (mieux) return remetPlusTard(x)

    dit({ etat: 'telecharge', source: 'youtube', qualite: 'youtube', progres: undefined, detail: 'Rien ailleurs : je prends une copie sur YouTube en attendant.' })
    const y = await d.youtube(cible, { nom: x.id, refus: x.refus.filter((r) => r.startsWith('yt:')).map((r) => r.slice(3)), signal })
    if (y) {
      try {
        dit({ etat: 'range', progres: undefined, detail: 'Je vérifie le fichier…' })
        const v = await d.range.verifie(y.chemin, cible, 'youtube')
        signal.throwIfAborted()
        return await pose(x, y.chemin, v, [`yt:${y.id}`], false, signal)
      } catch (e) {
        signal.throwIfAborted()
        if (!(e instanceof FichierRefuse)) throw e
        change(x, { refus: [...x.refus, `yt:${y.id}`] })
      }
    }
    change(x, { etat: 'echec', source: undefined, qualite: undefined, progres: undefined, detail: ennui ? `Introuvable. ${ennui}` : 'Introuvable partout pour le moment.' })
  }

  /** Range un fichier vérifié dans la bibliothèque. */
  async function pose(x: Interne, src: string, v: Verifie, choisi: string[], mieux: boolean, signal: AbortSignal) {
    const infos = x.cat.albumCat ? await d.catalogue.infosAlbum(x.cat.albumCat).catch(() => null) : null
    const e: Etiquettes = {
      titre: x.cat.titre, artiste: x.cat.artiste, album: x.cat.album || x.cat.titre, artisteAlbum: infos?.album.artiste || x.cat.artiste,
      annee: infos?.album.annee ?? x.cat.annee, no: x.cat.no, pistes: infos?.album.pistes, disque: x.cat.disque, isrc: x.cat.isrc, genre: infos?.genre,
    }
    const pochette = await d.catalogue.pochette(x.cat).catch(() => null)
    signal.throwIfAborted()
    const f = await d.range.range(src, e, v, { youtube: v.qualite === 'youtube', pochette, signal })
    signal.throwIfAborted()
    attendsJellyfin(x, f, v.qualite, mieux, choisi)
  }

  function remetPlusTard(x: Interne) {
    const n = x.essais
    change(x, { essais: n + 1, prochain: d.now() + (REPRISES[n] ?? 30 * JOUR), detail: x.qualite === 'youtube' ? 'Copie YouTube. Je continue de chercher le FLAC.' : 'Je continue de chercher une meilleure qualité.' })
  }

  /** Attend que Jellyfin voie le fichier, sans bloquer la chanson suivante. */
  function attendsJellyfin(x: Interne, f: string, q: Qualite, mieux: boolean, choisi: string[]) {
    change(x, mieux ? { fichier: f, choisi, detail: 'Mieux trouvé, Jellyfin l’ajoute…' } : { etat: 'range', fichier: f, choisi, qualite: q, progres: undefined, detail: 'Rangée, Jellyfin l’ajoute…' })
    const ctl = new AbortController()
    finitions.set(x.id, ctl)
    void (async () => {
      let p: Piste | null = null
      for (let essai = 0; essai < 3 && !p && !ctl.signal.aborted; essai++) {
        try {
          await d.outils.signalerFichier(f)
          p = await d.outils.attendreFichier(f, ctl.signal)
        } catch (e) {
          if (ctl.signal.aborted) return
          d.log(`Jellyfin : ${msg(e)}`)
          await new Promise<void>((ok) => {
            const t = setTimeout(ok, 30_000)
            t.unref()
            ctl.signal.addEventListener('abort', () => (clearTimeout(t), ok()), { once: true })
          })
        }
      }
      if (ctl.signal.aborted) return
      if (mieux && !p) return remetPlusTard(x) // la prochaine reprise attendra ce même fichier, sans le retélécharger
      const piste = p ?? x.piste
      change(x, { etat: 'prete', qualite: q, progres: undefined, ...(piste ? { piste } : {}), chercheMieux: undefined, prochain: undefined, detail: p ? undefined : 'Rangée. Jellyfin ne l’a pas encore vue.' })
      if (q === 'youtube') {
        change(x, { chercheMieux: true })
        remetPlusTard(x)
        void tourne()
      }
    })().finally(() => {
      if (finitions.get(x.id) === ctl) finitions.delete(x.id)
    })
  }

  /* ---------- La boucle ---------- */

  function prochaine(): { x: Interne; mieux: boolean } | null {
    const l = etat.demandes.filter((x) => x.etat === 'attente').sort((a, b) => a.rang - b.rang || a.seq - b.seq)
    if (l[0]) return { x: l[0], mieux: false }
    const m = etat.demandes.filter((x) => enMieux(x) && !finitions.has(x.id) && (x.prochain ?? 0) <= d.now()).sort((a, b) => (a.prochain ?? 0) - (b.prochain ?? 0))
    return m[0] ? { x: m[0], mieux: true } : null
  }

  async function tourne() {
    if (enMarche || ferme) return
    enMarche = true
    clearTimeout(reveil)
    try {
      for (let p = prochaine(); p && !ferme; p = prochaine()) {
        const { x, mieux } = p
        const ctl = new AbortController()
        courant = { d: x, mieux, ctl }
        try {
          await traite(x, mieux, ctl.signal)
        } catch (e) {
          if (ctl.signal.reason === PLUS_TARD) change(x, { prochain: d.now() + 10 * MIN, detail: 'Je reprends la recherche du FLAC un peu plus tard.' })
          else if (!ctl.signal.aborted) {
            d.log(`demande ${x.id} : ${msg(e)}`)
            if (mieux) remetPlusTard(x)
            else change(x, { etat: 'echec', progres: undefined, detail: msg(e) })
          }
        } finally {
          courant = null
        }
      }
    } finally {
      enMarche = false
    }
    if (ferme) return
    elague()
    if (etat.albums.length) void videAlbums()
    const dates = etat.demandes.filter((x) => enMieux(x) && !finitions.has(x.id)).map((x) => x.prochain ?? 0)
    if (!dates.length) return
    reveil = setTimeout(() => void tourne(), Math.min(6 * HEURE, Math.max(1_000, Math.min(...dates) - d.now())))
    reveil.unref()
  }

  /** Relit la file et reprend là où Orbite s'était arrêté. Sans demande, rien ne démarre. */
  async function demarre() {
    let brut: string
    try {
      brut = await readFile(d.fichier, 'utf8')
    } catch {
      return
    }
    try {
      const lu = JSON.parse(brut) as Etat
      if (lu.v !== 1 || !Array.isArray(lu.demandes)) throw new Error('format inconnu')
      const neuves = etat.demandes
      etat = { v: 1, demandes: [...lu.demandes, ...neuves], albums: [...(lu.albums ?? []), ...etat.albums], lidarr: lu.lidarr ?? {} }
    } catch (e) {
      d.log(`file des téléchargements illisible, mise de côté : ${msg(e)}`)
      await rename(d.fichier, `${d.fichier}.abime`).catch(() => {})
      return
    }
    seq = Math.max(0, ...etat.demandes.map((x) => x.seq))
    for (const x of etat.demandes) {
      if (x.etat === 'range' && x.fichier) attendsJellyfin(x, x.fichier, x.qualite ?? 'flac', false, x.choisi ?? [])
      else if (active(x)) Object.assign(x, { etat: 'attente' })
    }
    dis()
    void tourne()
    if (etat.albums.length) void videAlbums()
  }

  async function arrete() {
    ferme = true
    clearTimeout(reveil)
    clearTimeout(annonce)
    courant?.ctl.abort(FERME)
    for (const c of finitions.values()) c.abort(FERME)
    if (aEcrire) await ecris()
    await ecriture
  }

  return { demarre, arrete, liste, telecharger, demander, annuler, reessayer, mauvaise }
}
export type Telechargements = ReturnType<typeof makeTelechargements>
