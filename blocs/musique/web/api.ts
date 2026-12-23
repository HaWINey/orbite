/** Ce que l'écran du bloc Musique demande au serveur, avec un petit cache pour revenir en arrière sans attendre. */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { getLink, sessionHref, useTopic } from '@orbite/core'
import type { Piste } from '../types.ts'

export const BASE = '/api/b/musique'
export const vers = (id: string) => sessionHref('musique', id)

/** L'image d'une piste, d'un album, d'un artiste ou d'une playlist (`image` des types). */
export const pochette = (id: string, taille: 96 | 300 | 800 = 300) => `${BASE}/pochette/${encodeURIComponent(id)}?t=${taille}`
/** Le son d'une piste : l'original, ou la version légère (AAC) si l’utilisateur l'a activée. */
export const flux = (id: string, leger = false) => `${BASE}/flux/${encodeURIComponent(id)}${leger ? '?q=leger' : ''}`

/** 65 → « 1:05 », 3725 → « 1:02:05 ». */
export function mmss(s: number): string {
  const t = Number.isFinite(s) && s > 0 ? Math.floor(s) : 0
  const [h, m, r] = [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60]
  const deux = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${deux(m)}:${deux(r)}` : `${m}:${deux(r)}`
}

const PAS_DE_LIEN = 'Pas de lien avec le serveur. Réessaie dans un instant.'

async function demander<T>(chemin: string, init?: RequestInit): Promise<T> {
  let r: Response
  try {
    r = await fetch(`${BASE}/${chemin.replace(/^\//, '')}`, init)
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new Error(PAS_DE_LIEN)
  }
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((d as { error?: string }).error || 'Ça n’a pas marché. Réessaie.')
  return d as T
}

/** GET /api/b/musique/<chemin>. Rejette avec une phrase lisible. */
export const lire = <T>(chemin: string, signal?: AbortSignal) => demander<T>(chemin, signal ? { signal } : undefined)
/** POST /api/b/musique/<chemin> avec un corps JSON. */
export const poster = <T>(chemin: string, corps: unknown) =>
  demander<T>(chemin, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) })
/** Une action du bloc (hub, topic « musique »). */
export async function agir<T = unknown>(action: string, data?: unknown): Promise<T> {
  try {
    const r = await getLink().act<T>('musique', action, data)
    // Un cœur touché ailleurs (le lecteur) se voit aussi dans les listes.
    if (action === 'aimer') noterCoeur(data as { id: string; aime: boolean })
    return r
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    throw new Error(m === 'déconnecté' ? PAS_DE_LIEN : m)
  }
}

/* ---------- Petit cache de lectures ---------- */

const MAX = 120
const FRAIS = 60_000
type Entree = { v: unknown; le: number }
const cache = new Map<string, Entree>()
const enCours = new Map<string, Promise<unknown>>()

export const enCache = <T>(chemin: string): T | undefined => cache.get(chemin)?.v as T | undefined
export function viderCache(debut = ''): void {
  for (const k of [...cache.keys()]) if (k.startsWith(debut)) cache.delete(k)
  // Une réponse déjà en route date d'avant : elle ne doit pas revenir dans le cache.
  for (const k of [...enCours.keys()]) if (k.startsWith(debut)) enCours.delete(k)
}
/** Lit en passant par le cache ; deux demandes en même temps n'en font qu'une. */
export function lireCache<T>(chemin: string, force = false): Promise<T> {
  const c = cache.get(chemin)
  if (c && !force && Date.now() - c.le < FRAIS) return Promise.resolve(c.v as T)
  const deja = enCours.get(chemin)
  if (deja) return deja as Promise<T>
  const p: Promise<T> = lire<T>(chemin).then(
    (v) => {
      if (enCours.get(chemin) !== p) return v
      enCours.delete(chemin)
      cache.delete(chemin)
      cache.set(chemin, { v, le: Date.now() })
      if (cache.size > MAX) cache.delete(cache.keys().next().value!)
      return v
    },
    (e) => {
      if (enCours.get(chemin) === p) enCours.delete(chemin)
      throw e
    },
  )
  enCours.set(chemin, p)
  return p
}

export type Lu<T> = { data?: T; erreur?: string; relire: () => void }
/** Une lecture affichée tout de suite si on l'a déjà, puis rafraîchie si elle a plus d'une minute, ou quand `suivi` change. */
export function useLire<T>(chemin: string | null, suivi?: number): Lu<T> {
  const [s, setS] = useState<{ pour: string | null; data?: T; erreur?: string }>(() => ({ pour: chemin, data: chemin ? enCache<T>(chemin) : undefined }))
  const [tour, setTour] = useState(0)
  useEffect(() => {
    if (!chemin) return
    let vivant = true
    lireCache<T>(chemin, tour > 0).then(
      (data) => vivant && setS({ pour: chemin, data }),
      (e: Error) => vivant && setS({ pour: chemin, data: enCache<T>(chemin), erreur: e.message }),
    )
    return () => void (vivant = false)
  }, [chemin, tour, suivi])
  const relire = useCallback(() => {
    setS((x) => ({ ...x, erreur: undefined }))
    setTour((n) => n + 1)
  }, [])
  if (s.pour !== chemin) return { data: chemin ? enCache<T>(chemin) : undefined, relire }
  return { data: s.data, erreur: s.erreur, relire }
}

/* ---------- Les playlists : un seul signal « ça a changé » pour le menu, les grilles et la page ---------- */

let tourPl = 0
let versionPl: number | undefined
const abonnesPl = new Set<() => void>()
const abonnerPl = (f: () => void) => (abonnesPl.add(f), () => void abonnesPl.delete(f))
/** Une playlist a changé (ici ou ailleurs) : ce qu'on a lu n'est plus bon, et ce qui est à l'écran se relit. */
export function playlistsOntChange(): void {
  tourPl++
  viderCache('playlist')
  viderCache('accueil')
  abonnesPl.forEach((f) => f())
}
/** Change à chaque modification d'une playlist : à donner à useLire. */
export function useTourPlaylists(): number {
  const s = useTopic<{ v: number }>('musique:playlists')
  useEffect(() => {
    if (!s || s.v === versionPl) return
    const premiere = versionPl === undefined
    versionPl = s.v
    if (!premiere) playlistsOntChange()
  }, [s])
  return useSyncExternalStore(abonnerPl, () => tourPl, () => 0)
}

/* ---------- Les cœurs : un seul état pour toutes les listes et le lecteur ---------- */

const coeurs = new Map<string, boolean>()
const abonnes = new Set<() => void>()
const dire = () => abonnes.forEach((f) => f())
const abonner = (f: () => void) => (abonnes.add(f), () => void abonnes.delete(f))

function noterCoeur({ id, aime }: { id: string; aime: boolean }) {
  coeurs.set(id, aime)
  viderCache('aimes')
  viderCache('accueil')
  dire()
}
export const estAimee = (p: Piste) => coeurs.get(p.id) ?? !!p.aime
/** Le cœur d'une piste, à jour partout dès qu'on le touche. */
export const useAime = (p: Piste | null | undefined): boolean => useSyncExternalStore(abonner, () => (p ? estAimee(p) : false), () => false)
/** Aime ou n'aime plus : l'écran change tout de suite, et revient en arrière si le serveur refuse. */
export async function basculerAime(p: Piste): Promise<void> {
  const avant = estAimee(p)
  coeurs.set(p.id, !avant)
  dire()
  try {
    await agir('aimer', { id: p.id, aime: !avant })
  } catch (e) {
    coeurs.set(p.id, avant)
    dire()
    throw e
  }
}
/** Pour les tests. */
export function oublierTout(): void {
  cache.clear()
  enCours.clear()
  coeurs.clear()
  versionPl = undefined
}
