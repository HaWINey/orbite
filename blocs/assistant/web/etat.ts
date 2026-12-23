/** La conversation avec Orbite et ce qu'elle lance. Hors des composants : elle survit au changement de page. */
import { useSyncExternalStore } from 'react'
import { blocsActifs, getLink, navigate, type Champs, type Ordre } from '@orbite/core'
import type { Demande, Reponse } from '../types.ts'
import { annuler, ecouter } from './enregistre.ts'

export type Etape = { id: number; texte: string; etat: 'encours' | 'attend' | 'fait' | 'rate' | 'non'; lancer?: () => void; refuser?: () => void }
export type Tour = { id: number; moi: string; dit?: string; erreur?: string; pense: boolean; etapes: Etape[] }
export type EtatPanneau = { ouvert: boolean; tours: Tour[]; erreur: string | null }

const GARDE = 12
let etat: EtatPanneau = { ouvert: false, tours: [], erreur: null }
const abonnes = new Set<() => void>()
const poser = (p: Partial<EtatPanneau>) => {
  etat = { ...etat, ...p }
  abonnes.forEach((f) => f())
}
const abonner = (f: () => void) => (abonnes.add(f), () => void abonnes.delete(f))
export const lireEtat = () => etat
export const usePanneau = () => useSyncExternalStore(abonner, lireEtat, lireEtat)

let n = 0
const changer = (id: number, f: (t: Tour) => Tour) => poser({ tours: etat.tours.map((t) => (t.id === id ? f(t) : t)) })
const etape = (tour: number, id: number, p: Partial<Etape>) => changer(tour, (t) => ({ ...t, etapes: t.etapes.map((e) => (e.id === id ? { ...e, ...p } : e)) }))

/** Pendant un toucher : le son aura le droit de partir plus tard. */
const geste = () => blocsActifs().forEach((b) => {
  try {
    b.assistant?.geste?.()
  } catch {
    /* un bloc ne bloque pas les autres */
  }
})

export const ouvrir = () => poser({ ouvert: true, erreur: null })
export function fermer(): void {
  annuler()
  poser({ ouvert: false, erreur: null })
}
export const oublier = () => poser({ tours: [], erreur: null })
export function parler(): void {
  geste()
  poser({ ouvert: true, erreur: null })
  void ecouter({ pour: 'assistant', silence: true, onTexte: (t) => void envoyer(t), onErreur: (erreur) => poser({ erreur }) })
}

/** Les ordres de tous les blocs allumés, et « ouvre telle page ». */
export function tousLesOrdres(): Ordre[] {
  const pages = blocsActifs().filter((b) => b.tab)
  return [
    {
      nom: 'orbite_ouvrir',
      quoi: 'Ouvrir une page d’Orbite.',
      champs: { page: `une de : maison, ${pages.map((b) => b.name).join(', ')}` },
      ouvre: true,
      faire: ({ page }) => {
        const b = pages.find((x) => x.name === page)
        if (page !== 'maison' && !b) throw new Error('Je ne connais pas cette page.')
        navigate(b ? `#/t/${b.name}` : '#/')
        return `J’ouvre ${b ? b.title : 'la Maison'}.`
      },
    },
    ...blocsActifs().flatMap((b) => b.assistant?.ordres ?? []),
  ]
}

/** Ce que chaque bloc sait ; un bloc lent ou en panne est laissé de côté. */
async function contexte(): Promise<Record<string, unknown>> {
  const l = await Promise.all(
    blocsActifs().filter((b) => b.assistant?.contexte).map(async (b) => {
      const v = await Promise.race([Promise.resolve().then(() => b.assistant!.contexte!()).catch(() => undefined), new Promise((ok) => setTimeout(ok, 2000))])
      return [b.name, v] as const
    }),
  )
  return { page: decodeURIComponent(location.hash) || '#/', ...Object.fromEntries(l.filter(([, v]) => v !== undefined)) }
}

const mot = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  return m === 'déconnecté' ? 'Pas de lien avec le serveur. Réessaie dans un instant.' : m
}

async function lancer(tour: number, id: number, o: Ordre, c: Champs): Promise<boolean> {
  etape(tour, id, { etat: 'encours', lancer: undefined, refuser: undefined })
  try {
    etape(tour, id, { etat: 'fait', texte: await o.faire(c) })
    return true
  } catch (e) {
    etape(tour, id, { etat: 'rate', texte: mot(e) })
    return false
  }
}

export async function envoyer(texte: string): Promise<void> {
  const moi = texte.trim()
  if (!moi || etat.tours.some((t) => t.pense)) return
  geste()
  const id = ++n
  const avant: Demande['avant'] = etat.tours.slice(-6).map((t) => ({ moi: t.moi, toi: [t.dit, ...t.etapes.map((e) => e.texte)].filter(Boolean).join(' ') }))
  poser({ ouvert: true, erreur: null, tours: [...etat.tours, { id, moi, pense: true, etapes: [] }].slice(-GARDE) })
  const ordres = tousLesOrdres()
  let r: Reponse
  try {
    const d: Demande = { texte: moi, avant, ordres: ordres.map(({ nom, quoi, champs }) => ({ nom, quoi, champs })), contexte: await contexte() }
    r = await getLink().act<Reponse>('assistant', 'demander', d)
  } catch (e) {
    return changer(id, (t) => ({ ...t, pense: false, erreur: mot(e) }))
  }
  const suite = r.ordres.flatMap((x) => {
    const o = ordres.find((y) => y.nom === x.nom)
    return o ? [{ o, c: x.champs, id: ++n }] : []
  })
  changer(id, (t) => ({
    ...t, pense: false, dit: r.dit || undefined,
    etapes: suite.map((s): Etape => {
      const q = s.o.confirmer?.(s.c)
      return q
        ? { id: s.id, texte: q, etat: 'attend', lancer: () => void lancer(id, s.id, s.o, s.c), refuser: () => etape(id, s.id, { etat: 'non', texte: 'Annulé.', lancer: undefined, refuser: undefined }) }
        : { id: s.id, texte: 'Un instant…', etat: 'encours' }
    }),
  }))
  let ouvre = false
  let tout = true
  for (const s of suite) {
    if (s.o.confirmer?.(s.c)) {
      tout = false
      continue
    }
    if (!(await lancer(id, s.id, s.o, s.c))) tout = false
    else if (s.o.ouvre) ouvre = true
  }
  if (ouvre && tout && !r.dit) setTimeout(() => etat.tours.at(-1)?.id === id && fermer(), 900)
}

/** Pour les tests. */
export const recommencer = () => poser({ ouvert: false, tours: [], erreur: null })
