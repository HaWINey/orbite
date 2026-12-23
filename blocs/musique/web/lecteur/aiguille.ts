/**
 * Le son du scratch. À part du lecteur : le vrai son ne passe jamais par WebAudio (il doit survivre à l'écran verrouillé).
 * Le contexte audio n'existe que pendant qu'on touche au disque, puis il s'endort.
 */
import { flux } from '../api.ts'
import { CODE } from './aiguille.worklet.ts'
import { lireEtat } from './moteur.ts'

/** Assez pour un scratch, et une chanson de 4 minutes tient dans 30 Mo. */
const TAUX = 32_000
/** Au-delà (mix, livre audio), seulement le frottement. */
const DUREE_MAX = 12 * 60
const SOMMEIL_MS = 3000

let ctx: AudioContext | null = null
let gain: GainNode | null = null
let noeud: AudioWorkletNode | null = null
let monte: Promise<void> | null = null
let dodo: ReturnType<typeof setTimeout> | undefined

let id = ''
let chanson: Float32Array | null = null
let arret: AbortController | null = null

const dire = (m: unknown) => noeud?.port.postMessage(m)

/** Décode la chanson d'avance, une seule à la fois. Sans elle, le disque frotte seulement. */
export async function preparer(piste: string, duree: number): Promise<void> {
  if (piste === id || typeof OfflineAudioContext === 'undefined') return
  id = piste
  arret?.abort()
  chanson = null
  dire({ vide: true })
  if (!(duree > 0) || duree > DUREE_MAX) return
  const c = (arret = new AbortController())
  try {
    const r = await fetch(flux(piste, lireEtat().leger), { signal: c.signal })
    if (!r.ok) throw new Error(String(r.status))
    const b = await new OfflineAudioContext(1, 1, TAUX).decodeAudioData(await r.arrayBuffer())
    if (id !== piste) return
    const m = new Float32Array(b.length)
    for (let k = 0; k < b.numberOfChannels; k++) {
      const x = b.getChannelData(k)
      for (let i = 0; i < m.length; i++) m[i] += x[i] / b.numberOfChannels
    }
    chanson = m
    dire({ son: m, taux: TAUX })
  } catch {
    // Coupure ou format inconnu : on réessaiera au prochain toucher.
    if (id === piste) id = ''
  }
}

export const chansonPrete = () => !!chanson

/** À appeler pendant un geste : c'est lui qui donne le droit au son. */
export function reveiller(): void {
  clearTimeout(dodo)
  if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') return
  if (!ctx) {
    // iPhone : sans ça, le bouton « silencieux » couperait le scratch mais pas la musique.
    const session = (navigator as { audioSession?: { type: string } }).audioSession
    if (session) session.type = 'playback'
    const c = (ctx = new AudioContext({ latencyHint: 'interactive' }))
    gain = c.createGain()
    gain.connect(c.destination)
    const url = URL.createObjectURL(new Blob([CODE], { type: 'text/javascript' }))
    monte = c.audioWorklet
      .addModule(url)
      .then(() => {
        noeud = new AudioWorkletNode(c, 'aiguille', { numberOfInputs: 0, outputChannelCount: [1] })
        noeud.connect(gain!)
        if (chanson) dire({ son: chanson, taux: TAUX })
      })
      .catch(() => {})
      .finally(() => URL.revokeObjectURL(url))
  }
  const { muet, volume } = lireEtat()
  gain!.gain.value = muet ? 0 : volume
  void ctx.resume().catch(() => {})
}

let coup = 0
/** L'aiguille se pose à `s` secondes. */
export function poser(s: number): void {
  const n = ++coup
  if (noeud) return dire({ pose: s })
  void monte?.then(() => n === coup && dire({ pose: s }))
}
export const suivre = (s: number) => dire({ cible: s })
export const lacher = () => dire({ libre: 1 })
export const begayer = (s: number) => dire({ begaie: s })

/** Le vrai lecteur a repris à `s` : on se cale dessus et on s'efface. Sans `s` : on se tait. */
export function effacer(s?: number): void {
  coup++
  dire(s === undefined ? { stop: true } : { cale: s })
  clearTimeout(dodo)
  dodo = setTimeout(() => void ctx?.suspend().catch(() => {}), SOMMEIL_MS)
}
