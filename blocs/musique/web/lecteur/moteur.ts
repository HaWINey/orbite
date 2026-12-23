/**
 * Le moteur du lecteur : l'état et l'élément audio vivent ici, jamais dans un composant (changer de page ne coupe rien).
 *
 * - Pas de WebAudio : sur iPhone, ça coupe le son quand l'écran se verrouille. Le visualiseur lit /onde/:id à la place.
 * - Mac : deux éléments audio, le suivant préchargé, pour enchaîner presque sans coupure.
 * - iPhone : toujours le même élément ; un autre n'aurait pas le droit de partir écran verrouillé.
 *   Les prochaines chansons sont téléchargées au complet d'avance (la réserve) : écran verrouillé, iOS endort la page
 *   dès qu'elle se tait, donc la suite doit partir sans attendre le réseau.
 */
import { useSyncExternalStore } from 'react'
import { getLink } from '@orbite/core'
import type { Demande, Piste, PisteCat, Source } from '../../types.ts'
import { BASE, basculerAime, estAimee, flux, pochette, poster } from '../api.ts'

export type EtatLecteur = {
  piste: Piste | null
  extrait: PisteCat | null
  enLecture: boolean
  /** À la seconde près. Pour une valeur fine (visualiseur) : positionVive(). */
  position: number
  duree: number
  file: Piste[]
  index: number
  source: Source
  melange: boolean
  repete: 'non' | 'tout' | 'une'
  volume: number
  muet: boolean
  /** Le son ou le mélange se charge. */
  charge: boolean
  /** Une phrase pour l’utilisateur, effacée toute seule. */
  erreur: string | null
  /** Pendant un extrait : le téléchargement de la vraie chanson. */
  demande: Demande | null
  /** Vrai : version légère (AAC 256). Faux par défaut : le fichier original. */
  leger: boolean
}

const CLE = 'orbite:musique:lecteur'
const LOT = 50
/** On redemande un lot quand il reste moins de chansons que ça. */
const SEUIL = 10
/** Même chose pour la radio, qui répond par 25. */
const SEUIL_RADIO = 5
/** La radio dit au serveur ce qu'elle a déjà joué ou prévu, sans envoyer une soirée entière. */
const MEMOIRE_RADIO = 300
/** Secondes avant la fin où la suivante commence à se charger. */
const AVANCE = 45
/** Lectures ratées de suite avant d'arrêter. */
const RATES_MAX = 3
/** Pistes gardées en mémoire pour le prochain chargement de la page. */
const GARDE = 300
/** Chansons gardées d'avance au complet sur l'iPhone. */
const RESERVE = 2
/** Plus gros que ça (haute résolution), on garde la version légère, pour ne pas remplir la mémoire du téléphone. */
const RESERVE_MAX = 80e6
/** Secondes jouées avant de remplir la réserve : la chanson en cours passe d'abord. */
const RESERVE_APRES = 5
/** Après un téléchargement raté (tunnel, trou de réseau), on réessaie dans ce délai. */
const RESERVE_REPRISE = 10_000
/** Sans son depuis plus longtemps que ça : la chanson est bloquée. */
const BLOQUEE = 6000

const IOS =
  typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1))
/** L'iPhone règle le volume avec ses boutons seulement. */
export const VOLUME_REGLABLE = !IOS

const depart = (): EtatLecteur => ({
  piste: null, extrait: null, enLecture: false, position: 0, duree: 0, file: [], index: -1, source: { type: 'tout' },
  melange: false, repete: 'non', volume: 1, muet: false, charge: false, erreur: null, demande: null, leger: false,
})

/* ---------- L'état et ses abonnés ---------- */

let etat = depart()
const abonnes = new Set<() => void>()
const abonner = (f: () => void) => (abonnes.add(f), () => void abonnes.delete(f))

function poser(p: Partial<EtatLecteur>) {
  const cles = Object.keys(p) as Array<keyof EtatLecteur>
  if (!cles.some((k) => !Object.is(p[k], etat[k]))) return
  etat = { ...etat, ...p }
  if (cles.some((k) => k === 'file' || k === 'index' || k === 'extrait' || k === 'enLecture' || k === 'duree' || k === 'piste')) mediaSession()
  if (cles.some((k) => k !== 'position' && k !== 'charge' && k !== 'erreur')) garder()
  abonnes.forEach((f) => f())
}

export const lireEtat = () => etat
export const useLecteur = (): EtatLecteur => useSyncExternalStore(abonner, lireEtat, lireEtat)
/** Une seule partie de l'état : le composant ne se redessine que si elle change (rendre une valeur simple ou stable). */
export function useLecteurPart<T>(partie: (e: EtatLecteur) => T): T {
  return useSyncExternalStore(abonner, () => partie(etat), () => partie(etat))
}

/** La même piste peut être deux fois dans la file : chaque place a son propre objet, donc sa propre clé. */
const cles = new WeakMap<Piste, number>()
let nCle = 0
const place = (p: Piste): Piste => {
  const q = { ...p }
  cles.set(q, ++nCle)
  return q
}
export const cleDe = (p: Piste): number => cles.get(p) ?? 0

/* ---------- Les éléments audio ---------- */

let sons: HTMLAudioElement[] = []
let actif = 0
/** Ce que l’utilisateur veut : jouer ou non (les événements du navigateur arrivent en retard). */
let voulu = false
/** Position à reprendre dès que la durée est connue. */
let aPlacer = 0
/** Ce qui est chargé dans l'élément actif : 'p:<id>' ou 'x:<cat>'. */
let chargee = ''
/** Ce qui est préchargé dans l'autre élément. */
let prete = ''
let annoncee = false
let rates = 0
let repriseReseau = false
/** La main de l’utilisateur est sur le disque (main.ts) : l'élément est en pause, mais la chanson joue toujours pour l'écran. */
let tenu = false

const son = () => {
  if (!sons.length) sons = (IOS ? [0] : [0, 1]).map(nouveauSon)
  return sons[actif]
}

function nouveauSon(i: number): HTMLAudioElement {
  const a = new Audio()
  a.preload = 'auto'
  const moi = () => i === actif
  a.addEventListener('timeupdate', () => moi() && tic(a))
  a.addEventListener('durationchange', () => moi() && Number.isFinite(a.duration) && a.duration > 0 && poser({ duree: a.duration }))
  a.addEventListener('loadedmetadata', () => {
    if (moi() && aPlacer > 0) {
      a.currentTime = aPlacer
      aPlacer = 0
    }
  })
  a.addEventListener('waiting', () => {
    if (!moi() || !voulu) return
    poser({ charge: true })
    surveiller()
  })
  a.addEventListener('playing', () => {
    if (!moi()) return
    clearTimeout(garde)
    poser({ enLecture: true, charge: false })
    if (IOS && navigator.mediaSession) brancher(navigator.mediaSession)
    positionSysteme()
    if (!annoncee && etat.piste && !etat.extrait) {
      annoncee = true
      signaler('debut', etat.piste, a.currentTime)
    }
  })
  a.addEventListener('play', () => {
    // Relancé par le système (fin d'un appel, touche média).
    if (moi() && a.src) {
      voulu = true
      poser({ enLecture: true })
    }
  })
  a.addEventListener('pause', () => {
    // « pause » arrive aussi juste avant « ended » : ce n'est pas un arrêt.
    // Tenu par la main, ou déjà reparti quand l'événement arrive : pas un arrêt non plus.
    if (!moi() || a.ended || tenu || !a.paused) return
    voulu = false
    poser({ enLecture: false, charge: false })
    garder(true)
  })
  a.addEventListener('ended', () => moi() && finie())
  a.addEventListener('error', () => moi() && a.getAttribute('src') && ratee(a))
  return a
}

/** Safari n'accepte de jouer plus tard que ce qu'un toucher a débloqué : à appeler pendant le geste. */
let debloque = false
/** Pendant un toucher de l’utilisateur : ce qui jouera plus tard (assistant) en aura le droit. */
export const preparerSon = () => debloquer()

function debloquer() {
  son()
  if (debloque) return
  debloque = true
  for (const a of sons) if (!a.getAttribute('src')) a.load()
}

function regler(a: HTMLAudioElement) {
  a.volume = etat.volume
  a.muted = etat.muet
}

function vide(a: HTMLAudioElement) {
  a.pause()
  a.removeAttribute('src')
  a.load()
}

const adresse = (p: Piste) => flux(p.id, etat.leger)

/** Met `cle` dans l'élément actif (en prenant l'élément préchargé s'il l'a déjà). */
function charger(cle: string, src: string, a0 = 0) {
  const a = son()
  aPlacer = a0
  tenu = false
  if (prete === cle && sons[1] && !sons[1 - actif].error) {
    actif = 1 - actif
    vide(a)
    const d = sons[actif].duration
    if (Number.isFinite(d) && d > 0) poser({ duree: d })
  } else {
    a.src = reserve.get(cle)?.url ?? src
  }
  prete = ''
  chargee = cle
  regler(son())
}

async function lancer() {
  voulu = true
  const a = son()
  const cle = chargee
  poser({ enLecture: true, charge: a.readyState < 3 })
  surveiller()
  try {
    await a.play()
  } catch (e) {
    // Les fichiers illisibles passent par l'événement « error » ; ici, seulement le refus du navigateur.
    if (cle !== chargee || (e as Error)?.name !== 'NotAllowedError') return
    voulu = false
    poser({ enLecture: false, charge: false })
    dire('Le navigateur attend un toucher : appuie sur lecture.')
  }
}

/** Prépare la suivante dans l'autre élément, vers la fin de la chanson. */
function preparer(a: HTMLAudioElement) {
  if (IOS || etat.extrait || !etat.duree || etat.duree - a.currentTime > AVANCE) return
  const p = laSuivante()
  const cle = p ? `p:${p.id}:${etat.leger}` : ''
  if (cle === prete || !sons[1]) return
  const b = sons[1 - actif]
  prete = cle
  if (p) b.src = adresse(p)
  else vide(b)
}

function tic(a: HTMLAudioElement) {
  if (aPlacer || tenu) return
  const s = Math.floor(a.currentTime)
  if (s !== Math.floor(etat.position)) {
    poser({ position: a.currentTime })
    if (s % 5 === 0) garder()
  }
  if (a.currentTime > 1 && !a.paused) {
    rates = 0
    repriseReseau = false
  }
  preparer(a)
  if (!a.paused && a.currentTime > RESERVE_APRES) remplir()
}

/* ---------- La réserve (iPhone) ---------- */

type Garde = { url?: string; arret: AbortController }
const reserve = new Map<string, Garde>()
/** Celles que l'iPhone n'a pas voulu lire depuis la mémoire : elles passent par le réseau. */
const refusees = new Set<string>()
let prochainEssai = 0

function jeter(cle: string) {
  const g = reserve.get(cle)
  if (!g) return
  reserve.delete(cle)
  g.arret.abort()
  if (g.url) URL.revokeObjectURL(g.url)
}

function prochaines(): Piste[] {
  if (etat.repete === 'une') return []
  const l = etat.file.slice(etat.index + 1, etat.index + 1 + RESERVE)
  if (etat.repete === 'tout' && !sansFin() && l.length < RESERVE) l.push(...etat.file.slice(0, Math.min(etat.index, RESERVE - l.length)))
  return l
}

/** Télécharge les prochaines chansons, une à la fois, et jette celles qui ne servent plus. */
function remplir() {
  if (!IOS || etat.extrait) return
  const voulues = new Map(prochaines().map((p) => [`p:${p.id}:${etat.leger}`, p]))
  // Celle qui joue peut venir de la réserve : on n'y touche pas.
  for (const cle of [...reserve.keys()]) if (cle !== chargee && !voulues.has(cle)) jeter(cle)
  if ([...reserve.values()].some((g) => !g.url) || Date.now() < prochainEssai) return
  for (const [cle, p] of voulues) if (!reserve.has(cle) && !refusees.has(cle) && cle !== chargee) return void telecharger(cle, p)
}

async function telecharger(cle: string, p: Piste) {
  const g: Garde = { arret: new AbortController() }
  reserve.set(cle, g)
  const { signal } = g.arret
  try {
    let r = await fetch(adresse(p), { signal })
    if (r.ok && !etat.leger && Number(r.headers.get('content-length')) > RESERVE_MAX) {
      void r.body?.cancel().catch(() => {})
      r = await fetch(flux(p.id, true), { signal })
    }
    if (!r.ok) throw new Error(String(r.status))
    const b = await r.blob()
    if (reserve.get(cle) === g) g.url = URL.createObjectURL(b)
  } catch {
    if (reserve.get(cle) !== g) return
    reserve.delete(cle)
    prochainEssai = Date.now() + RESERVE_REPRISE
  }
}

/* ---------- Une chanson bloquée ---------- */

let garde: ReturnType<typeof setTimeout> | undefined
/** iPhone : le réseau ne suit plus. Si la suivante est déjà dans le téléphone, elle part avant qu'iOS endorme la page. */
function surveiller() {
  clearTimeout(garde)
  if (!IOS) return
  const cle = chargee
  garde = setTimeout(() => {
    if (cle !== chargee || !voulu || tenu || etat.extrait || etat.repete === 'une' || son().readyState >= 3) return
    const p = laSuivante()
    if (!document.hidden || !p || !reserve.get(`p:${p.id}:${etat.leger}`)?.url) return
    quitter()
    avancer(false)
  }, BLOQUEE)
}

/** Relance une chanson qui devrait jouer mais qui est restée prise (page endormie, réseau perdu). */
function debloquerChanson() {
  const a = son()
  if (!voulu || tenu || etat.extrait || !etat.piste || !etat.enLecture) return
  if (!a.paused && a.readyState >= 3) return
  charger(`p:${etat.piste.id}:${etat.leger}`, adresse(etat.piste), etat.position)
  void lancer()
}

/** La position exacte, à lire pendant une animation. */
export const positionVive = (): number => (sons.length && chargee && !aPlacer ? sons[actif].currentTime : etat.position)

/* ---------- Messages ---------- */

let effacer: ReturnType<typeof setTimeout> | undefined
function dire(erreur: string, ms = 7000) {
  clearTimeout(effacer)
  poser({ erreur })
  effacer = setTimeout(() => poser({ erreur: null }), ms)
}

/** Les actions « joue » qui n'ont pas pu partir (iPhone verrouillé, réseau coupé) : renvoyées au retour du lien. */
const enAttente: unknown[] = []
let ecoute = false
function signaler(evenement: 'debut' | 'fin' | 'saut', p: Piste, position: number) {
  const data = { id: p.id, source: etat.source, evenement, position: Math.round(position * 10) / 10 }
  if (enAttente.length) return void garderAction(data)
  void getLink().act('musique', 'joue', data).catch((e: Error) => {
    if (e?.message === 'déconnecté') garderAction(data)
  })
}
function garderAction(data: unknown) {
  enAttente.push(data)
  if (enAttente.length > 100) enAttente.shift()
  if (ecoute) return
  ecoute = true
  const lien = getLink()
  const fin = lien.onStatus((s) => {
    if (s !== 'online') return
    fin()
    ecoute = false
    for (const d of enAttente.splice(0)) void lien.act('musique', 'joue', d).catch(() => {})
  })
}

/** L’utilisateur quitte la piste avant la fin. */
function quitter() {
  if (annoncee && etat.piste && !etat.extrait) signaler('saut', etat.piste, positionVive())
  annoncee = false
}

/* ---------- La file ---------- */

const enRadio = () => etat.source.type === 'radio'
/** La file se remplit toute seule. */
const sansFin = () => etat.melange || enRadio()

const laSuivante = (): Piste | undefined => {
  if (etat.repete === 'une') return etat.piste ?? undefined
  return etat.file[etat.index + 1] ?? (etat.repete === 'tout' && !sansFin() ? etat.file[0] : undefined)
}

/** Place la lecture sur file[index]. */
function mettre(index: number, o: { joue?: boolean; a?: number } = {}) {
  const p = etat.file[index]
  if (!p) return
  annoncee = false
  finExtrait()
  poser({ piste: p, index, position: o.a ?? 0, duree: p.duree, extrait: null, demande: null, charge: false })
  charger(`p:${p.id}:${etat.leger}`, adresse(p), o.a)
  if (o.joue ?? true) void lancer()
  recharger()
}

/** Avance d'une chanson. `seule` : la chanson s'est finie d'elle-même. */
function avancer(seule: boolean) {
  if (seule && etat.repete === 'une') return mettre(etat.index)
  if (etat.index + 1 < etat.file.length) return mettre(etat.index + 1)
  if (sansFin()) {
    poser({ charge: true })
    const ici = etat.index
    void recharger(true)?.then(() => {
      if (etat.index !== ici || etat.extrait) return
      if (etat.file[ici + 1]) mettre(ici + 1)
      else arreter()
    })
    return
  }
  if (etat.repete === 'tout' && etat.file.length) return mettre(0)
  arreter()
}

/** Fin de la file : la dernière chanson reste affichée, prête à repartir du début. */
function arreter() {
  voulu = false
  const a = son()
  a.pause()
  if (chargee.startsWith('p:')) a.currentTime = 0
  annoncee = false
  poser({ enLecture: false, charge: false, position: 0 })
}

function finie() {
  if (etat.extrait) {
    // L'extrait est fini, la vraie n'est pas là : on attend, sans rejouer.
    voulu = true
    return poser({ enLecture: false, charge: false, position: etat.duree })
  }
  if (etat.piste) signaler('fin', etat.piste, etat.duree)
  annoncee = false
  avancer(true)
}

function ratee(a: HTMLAudioElement) {
  if (etat.extrait) {
    poser({ enLecture: false, charge: false })
    return dire('Pas d’extrait pour cette chanson.')
  }
  const p = etat.piste
  if (!p) return
  if (reserve.get(chargee)?.url) {
    // La copie en mémoire ne se lit pas : on la prend du serveur.
    refusees.add(chargee)
    jeter(chargee)
    charger(chargee, adresse(p), etat.position)
    if (voulu) void lancer()
    return
  }
  // Coupure du réseau en pleine chanson : on recharge une fois au même endroit.
  if (a.error?.code === 2 && !repriseReseau) {
    repriseReseau = true
    const ici = etat.position
    charger(chargee, adresse(p), ici)
    if (voulu) void lancer()
    return
  }
  if (!voulu) return poser({ enLecture: false, charge: false })
  rates++
  quitter()
  const suite = etat.file[etat.index + 1] ?? (etat.melange || etat.repete === 'tout' ? etat.file[0] : undefined)
  if (rates >= RATES_MAX || !suite || etat.file.length < 2) {
    voulu = false
    chargee = ''
    poser({ enLecture: false, charge: false })
    return dire(rates > 1 ? 'Plusieurs chansons refusent de jouer. Vérifie le lien avec le serveur, puis réessaie.' : `« ${p.titre} » ne peut pas jouer.`, 15_000)
  }
  dire(`« ${p.titre} » ne peut pas jouer. Je passe à la suivante.`)
  avancer(false)
}

/* ---------- Le vrai shuffle ---------- */

/** L'ordre d'avant le mélange, pour y revenir. */
let ordre: Piste[] | null = null
let demandeLot: Promise<void> | null = null
/** Change quand la file change de nature : une réponse en retard est jetée. */
let tour = 0
/** Dernier index où le serveur n'avait plus rien : on attend d'avancer avant de redemander. */
let sec = -1

type Lot = { pistes: Piste[]; reste: number }
const lot = (source: Source, exclure: string[]) => poster<Lot>('/melange', { source, n: LOT, exclure })

function recharger(force = false): Promise<void> | undefined {
  if (enRadio()) return rechargerRadio(force)
  if (!etat.melange || etat.source.type === 'liste') return force ? Promise.resolve() : undefined
  if (demandeLot) return demandeLot
  if (!force && (etat.file.length - 1 - etat.index >= SEUIL || sec === etat.index)) return
  const t = tour
  // La dernière de `exclure` est la dernière prévue : le serveur évite d'enchaîner le même artiste.
  const exclure = etat.file.slice(Math.max(0, etat.index)).map((p) => p.id)
  const ici = etat.index
  demandeLot = lot(etat.source, exclure)
    .then((l) => {
      if (t !== tour) return
      if (!l.pistes.length) sec = ici
      else poser({ file: [...etat.file, ...l.pistes.map(place)] })
    })
    .catch(() => {
      if (t === tour && force) dire('Le mélange ne répond pas. Réessaie dans un instant.')
    })
    .finally(() => {
      if (t === tour) demandeLot = null
    })
  return demandeLot
}

/** La suite de la radio : des titres proches du premier ; à sec, proches du dernier. */
function rechargerRadio(force: boolean): Promise<void> | undefined {
  const s = etat.source
  if (s.type !== 'radio') return
  if (demandeLot) return demandeLot
  const reste = etat.file.length - 1 - etat.index
  if (!force && (reste >= SEUIL_RADIO || sec === etat.index)) return
  const t = tour
  const ici = etat.index
  // Du plus ancien au dernier prévu, comme pour le mélange.
  const exclure = etat.file.slice(-MEMOIRE_RADIO).map((p) => p.id)
  const dernier = exclure[exclure.length - 1]
  const proches = async (piste: string) => (await poster<{ pistes: Piste[] }>('/radio', { piste, exclure })).pistes
  const seule = () => t === tour && etat.index >= etat.file.length - 1
  demandeLot = (async () => {
    let l = await proches(s.id)
    if (!l.length && dernier && dernier !== s.id && t === tour) l = await proches(dernier)
    if (t !== tour) return
    if (l.length) return poser({ file: [...etat.file, ...l.map(place)] })
    sec = ici
    if (seule()) dire('La radio ne trouve rien d’autre qui ressemble à cette chanson.')
  })()
    // Il reste des titres : la prochaine chanson redemandera. Sinon, il faut le dire.
    .catch((e: Error) => {
      if (seule()) dire(e.message)
    })
    .finally(() => {
      if (t === tour) demandeLot = null
    })
  return demandeLot
}

function nouvelleFile() {
  tour++
  demandeLot = null
  sec = -1
}

/** Mélange local d'une liste que le serveur ne connaît pas : hasard, puis on écarte deux artistes de suite. */
export function brasser(pistes: Piste[], avant?: Piste): Piste[] {
  const l = [...pistes]
  for (let i = l.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[l[i], l[j]] = [l[j], l[i]]
  }
  const r: Piste[] = []
  let dernier = avant
  while (l.length) {
    const i = Math.max(0, l.findIndex((p) => p.artiste !== dernier?.artiste))
    dernier = l.splice(i, 1)[0]
    r.push(dernier)
  }
  return r
}

/* ---------- Les commandes ---------- */

export function jouer(pistes: Piste[], o: { index?: number; source: Source }): void {
  if (!pistes.length) return
  debloquer()
  quitter()
  nouvelleFile()
  ordre = null
  rates = 0
  const index = Math.min(Math.max(0, o.index ?? 0), pistes.length - 1)
  poser({ file: pistes.map(place), source: o.source, melange: false, erreur: null })
  mettre(index)
}

/**
 * La radio : cette chanson, puis des proches, sans fin. Déjà en train de jouer, elle continue sans coupure.
 * `nom` : ce qu'on affiche (« Radio · nom »), le titre si rien n'est dit.
 */
export function radio(p: Piste, nom = p.titre): void {
  const source: Source = { type: 'radio', id: p.id, nom }
  // « Répéter cette chanson » empêcherait la radio d'avancer.
  if (etat.repete === 'une') poser({ repete: 'non' })
  if (etat.extrait || etat.piste?.id !== p.id) return jouer([p], { source })
  nouvelleFile()
  ordre = null
  poser({ file: [etat.piste], index: 0, source, melange: false, erreur: null })
  if (!etat.enLecture) bascule()
  void recharger()
}

export async function melanger(source: Source): Promise<void> {
  debloquer()
  nouvelleFile()
  const t = tour
  poser({ charge: true, erreur: null })
  try {
    const l = await lot(source, [])
    if (t !== tour) return
    if (!l.pistes.length) {
      poser({ charge: false })
      return dire('Il n’y a rien à mélanger ici.')
    }
    quitter()
    ordre = null
    rates = 0
    poser({ file: l.pistes.map(place), source, melange: true })
    mettre(0)
  } catch (e) {
    if (t !== tour) return
    poser({ charge: false })
    dire((e as Error).message)
  }
}

/** Mélange ce qui vient, ou revient à l'ordre d'avant. La chanson en cours continue. */
export async function basculeMelange(): Promise<void> {
  if (!etat.file.length) return
  nouvelleFile()
  const t = tour
  const courante = etat.piste!
  if (etat.melange) {
    const o = ordre
    ordre = null
    const i = o ? o.findIndex((p) => p.id === courante.id) : -1
    if (o && i >= 0) {
      const file = [...o]
      file[i] = courante
      poser({ melange: false, file, index: i })
    } else poser({ melange: false })
    if (enRadio()) void recharger()
    return
  }
  const avant = etat.file
  const passe = avant.slice(0, etat.index + 1)
  if (etat.source.type === 'liste') {
    ordre = avant
    return poser({ melange: true, file: [courante, ...brasser(avant.filter((p) => p !== courante), courante)], index: 0 })
  }
  if (enRadio()) {
    ordre = avant
    poser({ melange: true, file: [...passe, ...brasser(avant.slice(etat.index + 1), courante)] })
    return void recharger()
  }
  poser({ melange: true })
  try {
    const l = await lot(etat.source, [courante.id])
    if (t !== tour) return
    ordre = avant
    poser({ file: [...passe, ...l.pistes.map(place)] })
  } catch (e) {
    if (t !== tour) return
    poser({ melange: false })
    dire((e as Error).message)
  }
}

export function bascule(): void {
  debloquer()
  if (etat.enLecture || (etat.extrait?.extrait && voulu && son().ended)) {
    voulu = false
    son().pause()
    return poser({ enLecture: false, charge: false })
  }
  if (etat.extrait) {
    if (!etat.extrait.extrait) return void (voulu = !voulu)
    if (chargee !== `x:${etat.extrait.cat}`) charger(`x:${etat.extrait.cat}`, adresseExtrait(etat.extrait))
    return void lancer()
  }
  const p = etat.piste
  if (!p) return
  rates = 0
  // Après un rechargement de la page (ou une erreur), rien n'est encore chargé : on reprend où c'était.
  if (!chargee) charger(`p:${p.id}:${etat.leger}`, adresse(p), etat.position)
  void lancer()
}

export function suivant(): void {
  debloquer()
  if (etat.extrait) return void quitterExtrait()
  if (!etat.piste) return
  quitter()
  rates = 0
  avancer(false)
}

export function precedent(): void {
  debloquer()
  if (etat.extrait) return chercherA(0)
  if (!etat.piste) return
  if (positionVive() > 3 || etat.index <= 0) return chercherA(0)
  quitter()
  mettre(etat.index - 1)
}

/** La chanson d'avant, même en plein milieu : le doigt vient de la tirer à l'écran. */
export function avant(): void {
  debloquer()
  if (etat.extrait || !etat.piste || etat.index <= 0) return chercherA(0)
  quitter()
  mettre(etat.index - 1)
}

export function chercherA(s: number): void {
  const cible = Math.max(0, Math.min(s, Math.max(0, (etat.duree || 0) - 0.5)))
  if (chargee && !aPlacer) son().currentTime = cible
  else aPlacer = cible
  poser({ position: cible })
  positionSysteme()
  garder()
}

/* La main sur le disque : tenir() fige le son, glisserA() montre où elle est rendue, relacher() repart de là. */

/** Faux s'il n'y a rien à tenir (extrait, rien ne joue). Une autre chanson qui part enlève la main. */
export function tenir(): boolean {
  if (!etat.piste || etat.extrait || !(etat.duree > 0)) return false
  tenu = true
  if (chargee) son().pause()
  return true
}
export function glisserA(s: number): void {
  if (tenu && Math.floor(s) !== Math.floor(etat.position)) poser({ position: s })
}
/** Vrai si la chanson repart. Mise en pause entre-temps, elle reste en pause, au nouvel endroit. */
export function relacher(s: number): boolean {
  if (!tenu) return false
  tenu = false
  chercherA(s)
  if (!voulu || !etat.enLecture) return false
  void lancer()
  return true
}

export function allerA(index: number): void {
  if (!etat.file[index]) return
  debloquer()
  quitter()
  rates = 0
  mettre(index)
}

export function ajouterSuite(p: Piste): void {
  if (!etat.file.length) return jouer([p], { source: { type: 'liste' } })
  const file = [...etat.file]
  file.splice(etat.index + 1, 0, place(p))
  poser({ file })
}

export function ajouterFin(p: Piste): void {
  if (!etat.file.length) return jouer([p], { source: { type: 'liste' } })
  poser({ file: [...etat.file, place(p)] })
}

/** Déplace une chanson de la file (indices dans `file`). */
export function deplacer(de: number, vers: number): void {
  const file = [...etat.file]
  if (!file[de] || de === vers) return
  const [p] = file.splice(de, 1)
  file.splice(Math.max(0, Math.min(vers, file.length)), 0, p)
  poser({ file, index: etat.piste ? file.indexOf(etat.piste) : etat.index })
}

export function retirer(index: number): void {
  if (index === etat.index || !etat.file[index]) return
  poser({ file: etat.file.filter((_, i) => i !== index), index: index < etat.index ? etat.index - 1 : etat.index })
  recharger()
}

/** Vide ce qui vient ; la chanson en cours finit tranquille. Une radio s'arrête là aussi. */
export function vider(): void {
  nouvelleFile()
  ordre = null
  poser({ file: etat.file.slice(0, etat.index + 1), melange: false, ...(enRadio() ? { source: { type: 'liste' } as Source } : {}) })
}

export function reglerVolume(v: number): void {
  poser({ volume: Math.max(0, Math.min(1, v)), muet: false })
  sons.forEach(regler)
}
export function basculeMuet(): void {
  poser({ muet: !etat.muet })
  sons.forEach(regler)
}
export function basculeRepete(): void {
  poser({ repete: etat.repete === 'non' ? 'tout' : etat.repete === 'tout' ? 'une' : 'non' })
}
/** Version légère (cellulaire) ou fichier original. La chanson en cours reprend au même endroit. */
export function reglerLeger(leger: boolean): void {
  if (leger === etat.leger) return
  const a = positionVive()
  poser({ leger })
  if (!etat.piste || etat.extrait || !chargee) return
  charger(`p:${etat.piste.id}:${leger}`, adresse(etat.piste), a)
  if (etat.enLecture) void lancer()
}

/** Le cœur d'une piste a changé : la file s'en souvient (aussi après un rechargement). */
export function noterAime(id: string, aime: boolean): void {
  if (!etat.file.some((p) => p.id === id && !!p.aime !== aime)) return
  const file = etat.file.map((p) => {
    if (p.id !== id) return p
    const q = { ...p, aime }
    cles.set(q, cleDe(p))
    return q
  })
  poser({ file, piste: file[etat.index] ?? null })
}
/** Bascule le cœur de la chanson en cours. */
export async function aimer(): Promise<void> {
  const p = etat.piste
  if (!p || etat.extrait) return
  const veut = !estAimee(p)
  try {
    await basculerAime(p)
    noterAime(p.id, veut)
  } catch (e) {
    dire((e as Error).message)
  }
}

/* ---------- L'extrait, puis la vraie chanson ---------- */

const adresseExtrait = (p: PisteCat) => `${BASE}/catalogue/extrait/${p.cat}`
let finSuivi: (() => void) | null = null
/** Où en était la chanson interrompue par un extrait : « suivant » la reprend là. */
let interrompue = 0
function finExtrait() {
  finSuivi?.()
  finSuivi = null
}

/**
 * Joue les 30 secondes de `p`, puis la vraie piste dès que sa demande est prête.
 * La file reste dessous : « suivant » y revient. L'action « telecharger » est envoyée par la page qui appelle.
 */
export function jouerExtrait(p: PisteCat): void {
  if (p.locale) return jouer([p.locale], { source: { type: 'liste' } })
  debloquer()
  if (!etat.extrait) interrompue = positionVive()
  quitter()
  finExtrait()
  poser({ extrait: p, demande: null, position: 0, duree: 30, erreur: null })
  if (p.extrait) {
    charger(`x:${p.cat}`, adresseExtrait(p))
    void lancer()
  } else {
    // Pas d'extrait au catalogue : silence, mais la vraie partira toute seule.
    vide(son())
    chargee = ''
    voulu = true
    poser({ enLecture: false, duree: p.duree })
  }
  // L'instantané du sujet peut contenir une vieille demande : la plus récente d'abord, donc la première suffit.
  finSuivi = getLink().subscribe('musique:telechargements', (l: Demande[] | null) => {
    if (etat.extrait?.cat !== p.cat) return
    const d = l?.find((x) => x.cat.cat === p.cat)
    if (!d) return
    if (d.etat !== 'prete' || !d.piste) return poser({ demande: d })
    const joue = voulu
    const vraie = place(d.piste)
    const i = etat.file.length ? etat.index + 1 : 0
    const file = [...etat.file]
    file.splice(i, 0, vraie)
    poser({ file, ...(etat.file.length ? {} : { source: { type: 'liste' } as Source, melange: false }) })
    // Hors de la livraison du message : `finSuivi` est alors posé, et mettre() peut se désabonner.
    queueMicrotask(() => etat.extrait?.cat === p.cat && mettre(etat.file.indexOf(vraie), { joue }))
  })
}

function quitterExtrait() {
  finExtrait()
  const i = etat.index
  if (etat.file[i]) return mettre(i, { a: interrompue })
  vide(son())
  chargee = ''
  voulu = false
  poser({ extrait: null, demande: null, piste: null, enLecture: false, charge: false, position: 0, duree: 0 })
}

/* ---------- Écran verrouillé et touches média ---------- */

let branchee = false
let affichee = ''
/**
 * iPhone : branchées avant que le son parte, les touches semblent oubliées, et l'écran verrouillé montre ses « 10 secondes »
 * au lieu de « prochaine ». On les remet donc à chaque départ (« playing »), et jamais de seekforward ni seekbackward :
 * ils prennent la place de prochaine et précédente.
 */
function brancher(ms: MediaSession) {
  branchee = true
  const h = (a: MediaSessionAction, f: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(a, f)
    } catch {
      /* touche inconnue de ce navigateur */
    }
  }
  h('seekforward', null)
  h('seekbackward', null)
  const touches: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    ['play', () => (etat.enLecture ? debloquerChanson() : bascule())],
    ['pause', () => void (etat.enLecture && bascule())],
    ['nexttrack', suivant],
    ['previoustrack', precedent],
    ['seekto', (d) => void (d.seekTime !== undefined && chercherA(d.seekTime))],
  ]
  for (const [a, f] of touches) {
    if (IOS) h(a, null)
    h(a, f)
  }
}
function mediaSession() {
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined
  if (!ms) return
  if (!branchee) brancher(ms)
  const x = etat.extrait
  const p = etat.piste
  const cle = x ? `x${x.cat}` : p ? p.id : ''
  if (cle !== affichee && typeof MediaMetadata !== 'undefined') {
    affichee = cle
    const image = (src: string, n: number) => ({ src: new URL(src, location.href).href, sizes: `${n}x${n}` })
    ms.metadata = x
      ? new MediaMetadata({ title: `${x.titre} (extrait)`, artist: x.artiste, album: x.album, artwork: x.image ? [image(x.image, 500)] : [] })
      : p
        ? new MediaMetadata({
            title: p.titre, artist: p.artiste, album: p.album ?? '',
            artwork: p.image ? ([96, 300, 800] as const).map((n) => image(pochette(p.image!, n), n)) : [],
          })
        : null
  }
  ms.playbackState = etat.enLecture ? 'playing' : cle ? 'paused' : 'none'
  positionSysteme()
}
function positionSysteme() {
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined
  if (!ms?.setPositionState || !(etat.duree > 0)) return
  try {
    ms.setPositionState({ duration: etat.duree, position: Math.min(etat.position, etat.duree), playbackRate: 1 })
  } catch {
    /* durée pas encore sûre */
  }
}

/* ---------- Reprise après un rechargement ---------- */

let minuterie: ReturnType<typeof setTimeout> | undefined
function garder(vite = false) {
  if (vite) {
    clearTimeout(minuterie)
    minuterie = undefined
    return ecrire()
  }
  minuterie ??= setTimeout(() => {
    minuterie = undefined
    ecrire()
  }, 1000)
}
function ecrire() {
  try {
    const debut = Math.max(0, etat.index - 30)
    const { volume, muet, repete, leger, source, melange } = etat
    const file = etat.file.slice(debut, debut + GARDE)
    localStorage.setItem(CLE, JSON.stringify({
      volume, muet, repete, leger, source, melange, file, index: etat.index - debut,
      position: etat.extrait ? interrompue : positionVive(),
    }))
  } catch {
    /* mémoire pleine ou interdite : on continue sans */
  }
}
function reprendre() {
  try {
    const g = JSON.parse(localStorage.getItem(CLE) ?? 'null')
    if (!g || !Array.isArray(g.file)) return
    const file = (g.file as Piste[]).map(place)
    const piste = file[g.index] ?? null
    etat = {
      ...depart(),
      volume: typeof g.volume === 'number' ? g.volume : 1,
      muet: !!g.muet, repete: g.repete ?? 'non', leger: !!g.leger,
      ...(piste ? { file, index: g.index, piste, source: g.source ?? { type: 'tout' }, melange: !!g.melange, duree: piste.duree, position: Number(g.position) || 0 } : {}),
    }
    if (piste) mediaSession()
  } catch {
    /* mémoire abîmée : on repart à neuf */
  }
}

/* ---------- Clavier ---------- */

const CHAMP = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-keep-esc]'
const ACTIVABLE = 'button, summary, video, audio, [role="button"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"]'
/** Espace, flèches (5 s ; avec Maj : chanson), M (muet), S (mélange), L (cœur). */
export function clavier(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
  if (!etat.piste && !etat.extrait) return
  // En pause sur une autre page (Docker, notes), les touches restent à cette page.
  if (!etat.enLecture && !/^#\/[st]\/musique(\/|$)/.test(location.hash)) return
  const c = e.target instanceof Element ? e.target : null
  if (c?.closest(CHAMP) || document.querySelector('.palette, [role="dialog"], dialog[open]')) return
  const k = e.key.toLowerCase()
  if (k === ' ') {
    if (e.repeat || c?.closest(ACTIVABLE)) return
    bascule()
  } else if (k === 'arrowright' || k === 'arrowleft') {
    const droite = k === 'arrowright'
    if (e.shiftKey) droite ? suivant() : precedent()
    else chercherA(positionVive() + (droite ? 5 : -5))
  } else if (e.repeat || e.shiftKey) return
  else if (k === 'm') basculeMuet()
  else if (k === 's') void basculeMelange()
  else if (k === 'l') void aimer()
  else return
  e.preventDefault()
}

const sauver = () => (etat.piste || etat.volume !== 1) && garder(true)
let installe = false
function installer() {
  if (installe || typeof window === 'undefined') return
  installe = true
  reprendre()
  addEventListener('keydown', clavier)
  addEventListener('pagehide', sauver)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void sauver()
    // Au retour, on laisse une chance au son de repartir de lui-même.
    if (IOS) setTimeout(() => !document.hidden && debloquerChanson(), 1500)
  })
}
installer()

/** Pour les tests : comme si la page venait de se charger. */
export function recommencer(): void {
  clearTimeout(minuterie)
  clearTimeout(effacer)
  minuterie = undefined
  clearTimeout(garde)
  for (const cle of [...reserve.keys()]) jeter(cle)
  refusees.clear()
  prochainEssai = 0
  finExtrait()
  nouvelleFile()
  sons = []
  actif = 0
  tenu = voulu = annoncee = debloque = repriseReseau = branchee = ecoute = false
  aPlacer = rates = interrompue = 0
  chargee = prete = affichee = ''
  ordre = null
  enAttente.length = 0
  etat = depart()
  reprendre()
  abonnes.forEach((f) => f())
}
