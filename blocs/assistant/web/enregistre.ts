/**
 * Le micro : un seul enregistrement à la fois, hors des composants (changer de page ne le coupe pas).
 * Le son part au serveur, qui le lit sur place et l'efface.
 */
import { useSyncExternalStore } from 'react'
import { blocsActifs, getLink, signalerMicro } from '@orbite/core'

export type Prise = {
  phase: 'repos' | 'ouvre' | 'ecoute' | 'lit'
  /** Qui a demandé (le composeur, l'assistant) : lui seul montre l'état. */
  pour: string
  depuis: number
  /** 0 à 1, pour les vagues. */
  niveau: number
}
const REPOS: Prise = { phase: 'repos', pour: '', depuis: 0, niveau: 0 }
/** Trois minutes : au-delà, la lecture serait trop longue. */
const MAX = 180_000
/** Après une phrase, ce silence veut dire « j'ai fini ». */
const SILENCE = 1600
/** Rien entendu du tout. */
const MUET = 8000
const MOTS = 'Orbite, Claude, Docker, playlist, TypeScript'

let prise = REPOS
const abonnes = new Set<() => void>()
const poser = (p: Partial<Prise>) => {
  prise = { ...prise, ...p }
  abonnes.forEach((f) => f())
}
const abonner = (f: () => void) => (abonnes.add(f), () => void abonnes.delete(f))
export const lirePrise = () => prise
export const usePrise = () => useSyncExternalStore(abonner, lirePrise, lirePrise)

type Options = {
  pour: string
  /** S'arrête tout seul après un silence. */
  silence?: boolean
  onTexte: (t: string) => void
  onErreur: (m: string) => void
}
/** Change à chaque prise : ce qui arrive d'une prise annulée est ignoré. */
let tour = 0
let finir: (() => void) | null = null
let couper: (() => void) | null = null

function motDe(e: unknown): string {
  const n = (e as Error)?.name
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Le micro est bloqué. Permets-le à Orbite dans les réglages du navigateur ou de l’iPhone.'
  if (n === 'NotFoundError') return 'Je ne trouve pas de micro sur cet appareil.'
  return 'Le micro ne s’ouvre pas. Une autre application s’en sert peut-être.'
}

/** Les noms que les blocs connaissent (playlists, projets), pour que la dictée les écrive bien. */
async function motsConnus(): Promise<string> {
  const l = await Promise.all(blocsActifs().map((b) => Promise.resolve().then(() => b.assistant?.mots?.() ?? []).catch(() => [])))
  return [MOTS, ...l.flat()].join(', ').slice(0, 600)
}

async function transcrire(son: Blob, mots: Promise<string>): Promise<string> {
  const vite = await Promise.race([mots, new Promise<string>((ok) => setTimeout(() => ok(MOTS), 1000))])
  let r: Response
  try {
    r = await fetch(`/api/b/assistant/ecouter?${new URLSearchParams({ mots: vite })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: son })
  } catch {
    throw new Error('Pas de lien avec le serveur. Réessaie dans un instant.')
  }
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'La dictée n’a pas marché. Réessaie.')
  return d.texte ?? ''
}

/** À appeler pendant un toucher (l'iPhone y tient). */
export async function ecouter(o: Options): Promise<void> {
  if (prise.phase !== 'repos') return
  const moi = ++tour
  const rate = (m: string) => {
    if (moi !== tour) return
    prise = REPOS
    poser({})
    o.onErreur(m)
  }
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return rate('Ce navigateur ne sait pas enregistrer le micro.')
  poser({ phase: 'ouvre', pour: o.pour, niveau: 0 })
  // Tout de suite : le modèle se charge pendant que l’utilisateur parle.
  void getLink().act('assistant', 'chauffer').catch(() => {})
  const mots = motsConnus()
  let ctx: AudioContext | undefined
  try {
    ctx = new AudioContext()
    void ctx.resume().catch(() => {})
  } catch {
    /* sans niveau : l’utilisateur arrête lui-même */
  }
  signalerMicro(true)
  let flux: MediaStream
  try {
    flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (e) {
    void ctx?.close().catch(() => {})
    signalerMicro(false)
    return rate(motDe(e))
  }
  const ferme = () => {
    clearInterval(oreille)
    clearTimeout(limite)
    flux.getTracks().forEach((t) => t.stop())
    void ctx?.close().catch(() => {})
    signalerMicro(false)
    finir = couper = null
  }
  let oreille: ReturnType<typeof setInterval> | undefined
  let limite: ReturnType<typeof setTimeout> | undefined
  // Annulé pendant que le navigateur demandait la permission.
  if (moi !== tour) return ferme()

  let rec: MediaRecorder
  try {
    const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
    rec = new MediaRecorder(flux, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64_000 })
  } catch (e) {
    ferme()
    return rate(motDe(e))
  }
  const bouts: Blob[] = []
  let parle = false
  let mesure = false
  rec.ondataavailable = (e) => e.data.size && bouts.push(e.data)
  rec.onstop = async () => {
    ferme()
    if (moi !== tour) return
    if (mesure && !parle) return rate('Je n’ai rien entendu.')
    poser({ phase: 'lit', niveau: 0 })
    try {
      const t = (await transcrire(new Blob(bouts, { type: rec.mimeType }), mots)).trim()
      if (moi !== tour) return
      if (!t) return rate('Je n’ai rien entendu.')
      prise = REPOS
      poser({})
      o.onTexte(t)
    } catch (e) {
      rate((e as Error).message)
    }
  }
  finir = () => rec.state !== 'inactive' && rec.stop()
  couper = () => {
    if (rec.state !== 'inactive') rec.stop()
    else ferme()
  }
  // L'iPhone coupe le micro quand la page s'en va : on lit ce qui a été dit.
  flux.getAudioTracks().forEach((t) => t.addEventListener('ended', () => finir?.()))
  rec.start()
  const debut = Date.now()
  poser({ phase: 'ecoute', depuis: debut })
  limite = setTimeout(() => finir?.(), MAX)

  if (!ctx) return
  const a = ctx.createAnalyser()
  a.fftSize = 1024
  ctx.createMediaStreamSource(flux).connect(a)
  const son = new Float32Array(a.fftSize)
  let fond = 0.01
  let dernier = debut
  oreille = setInterval(() => {
    if (ctx!.state !== 'running') return
    a.getFloatTimeDomainData(son)
    const rms = Math.sqrt(son.reduce((s, x) => s + x * x, 0) / son.length)
    if (rms > 0) mesure = true
    // Le bruit de fond (chantier, auto) monte lentement et redescend vite.
    fond = rms < fond ? fond * 0.8 + rms * 0.2 : fond * 0.995 + rms * 0.005
    const now = Date.now()
    if (rms > Math.max(0.008, fond * 2.5)) (parle = true), (dernier = now)
    poser({ niveau: Math.min(1, rms * 9) })
    if (o.silence && now - dernier > (parle ? SILENCE : MUET)) finir?.()
  }, 80)
}

/** « J'ai fini » : on lit ce qui a été dit. */
export function arreter(): void {
  if (finir) finir()
  else if (prise.phase === 'ouvre') annuler()
}
/** On oublie tout. */
export function annuler(): void {
  if (prise.phase === 'repos') return
  tour++
  couper?.()
  prise = REPOS
  poser({})
}
