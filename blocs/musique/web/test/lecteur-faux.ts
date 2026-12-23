/** Faux élément audio et faux serveur pour les tests du lecteur. */
import { vi } from 'vitest'
import type { Demande, Piste, PisteCat } from '../../types.ts'

export class FauxAudio extends EventTarget {
  static tous: FauxAudio[] = []
  /** Adresses qui échouent. */
  static casse: (src: string) => boolean = () => false
  /** Nom de l'erreur que play() renvoie. */
  static refus: string | null = null
  preload = ''
  volume = 1
  muted = false
  paused = true
  ended = false
  duration = NaN
  error: { code: number } | null = null
  readyState = 0
  charges = 0
  private _src = ''
  private _t = 0
  constructor() {
    super()
    FauxAudio.tous.push(this)
  }
  get src() { return this._src }
  set src(v: string) {
    this._src = v
    this._t = 0
    this.ended = false
    this.error = null
    this.paused = true
    this.duration = NaN
    this.readyState = 0
    queueMicrotask(() => {
      if (this._src !== v) return
      if (FauxAudio.casse(v)) {
        this.error = { code: 4 }
        return void this.dispatchEvent(new Event('error'))
      }
      this.duration = 200
      this.readyState = 4
      this.dispatchEvent(new Event('loadedmetadata'))
      this.dispatchEvent(new Event('durationchange'))
    })
  }
  get currentTime() { return this._t }
  set currentTime(v: number) { this._t = v; this.ended = false }
  getAttribute(n: string) { return n === 'src' ? this._src || null : null }
  removeAttribute() { this._src = ''; this.duration = NaN }
  load() { this.charges++ }
  async play() {
    if (FauxAudio.refus) throw Object.assign(new Error('non'), { name: FauxAudio.refus })
    this.paused = false
    this.ended = false
    this.dispatchEvent(new Event('play'))
    await Promise.resolve()
    if (!this.error && this._src && !this.paused) this.dispatchEvent(new Event('playing'))
  }
  pause() {
    if (this.paused) return
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }
  /** Le temps passe jusqu'à t. */
  avance(t: number) { this._t = t; this.dispatchEvent(new Event('timeupdate')) }
  finit() {
    this._t = this.duration
    this.ended = true
    this.paused = true
    this.dispatchEvent(new Event('pause'))
    this.dispatchEvent(new Event('ended'))
  }
}
/** L'élément qui joue. */
export const actif = () => FauxAudio.tous.find((a) => !a.paused)!

export const piste = (n: number, p: Partial<Piste> = {}): Piste => ({
  id: `p${n}`, titre: `Titre ${n}`, artiste: `Artiste ${n % 4}`, artisteId: `a${n % 4}`, album: `Album ${n % 3}`, albumId: `b${n % 3}`, duree: 200, qualite: 'flac', ...p,
})
export const pistes = (n: number, de = 0) => Array.from({ length: n }, (_, i) => piste(de + i))
export const cat = (p: Partial<PisteCat> = {}): PisteCat => ({
  cat: 77, titre: 'Phare', artiste: 'Marée', artisteCat: 5, album: 'Large', albumCat: 6, duree: 210, extrait: true, ...p,
})
export const demande = (p: Partial<Demande> = {}): Demande => ({ id: 'd1', cat: cat(), etat: 'recherche', le: 1, ...p })

export type Appel = { chemin: string; corps: any }
/** Répond à fetch ; `rep` rend le JSON d'un chemin, ou lance pour échouer. */
export function fauxFetch(rep: (chemin: string, corps: any) => unknown): Appel[] {
  const appels: Appel[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const chemin = String(url).replace('/api/b/musique', '')
    const corps = init?.body ? JSON.parse(String(init.body)) : undefined
    appels.push({ chemin, corps })
    const v = await rep(chemin, corps)
    return { ok: true, status: 200, json: async () => v } as Response
  }))
  return appels
}
export const souffle = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve() }
