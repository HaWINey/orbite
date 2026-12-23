/** Ce que les pages de l'IA partagent : l'état gardé hors des composants, l'attente, et une ligne proposée. */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Icon, quebecNow, TZ, usePhase } from '@orbite/core'
import type { Mix, Piste, PlaylistProposee, Propose, Suggestions, Titre } from '../../types.ts'
import { bascule, jouer, jouerExtrait, useLecteurPart } from '../lecteur/index.ts'
import { agir, lire, playlistsOntChange, useLire, type Lu } from '../api.ts'
import { Barres, Icone, Lire } from './icones.tsx'
import { Pixels, Pochette } from './Pochette.tsx'
import './ia.css'

/* ---------- Un état qui survit aux changements de page ---------- */

class Etat<T extends object> {
  private abonnes = new Set<() => void>()
  constructor(public v: T, private apres?: (v: T) => void) {}
  abonner = (f: () => void) => (this.abonnes.add(f), () => void this.abonnes.delete(f))
  lire = () => this.v
  poser(p: Partial<T>) {
    this.v = { ...this.v, ...p }
    this.apres?.(this.v)
    this.abonnes.forEach((f) => f())
  }
}
const useEtat = <T extends object>(e: Etat<T>): T => useSyncExternalStore(e.abonner, e.lire, e.lire)

/* ---------- Les suggestions d'une playlist ---------- */

type Suggere = {
  data?: Suggestions
  /** La demande à Claude a raté. */
  erreur?: string
  /** Les suggestions gardées n'ont pas pu être relues. */
  illisible?: string
  /** Une demande est en route depuis cette heure. */
  depuis?: number
  /** Les titres déjà jugés : la ligne part tout de suite, et revient si le serveur refuse. */
  partis: ReadonlyMap<string, 'garde' | 'passe'>
}
const suggestions = new Map<string, Etat<Suggere>>()
function suggereDe(id: string): Etat<Suggere> {
  let e = suggestions.get(id)
  if (!e) suggestions.set(id, (e = new Etat<Suggere>({ partis: new Map() })))
  return e
}
/** Relit les dernières suggestions gardées par le serveur. N'appelle jamais Claude. */
export async function relireSuggestions(id: string): Promise<void> {
  const e = suggereDe(id)
  if (e.v.depuis) return
  try {
    const data = await lire<Suggestions>(`ia/suggestions/${encodeURIComponent(id)}`)
    if (e.v.depuis || !Array.isArray(data?.titres)) return
    // Une demande coupée en route a pu aboutir quand même : ses titres remplacent l'erreur.
    e.poser({ data, illisible: undefined, erreur: e.v.data && e.v.data.le === data.le ? e.v.erreur : undefined })
  } catch (x) {
    if (!e.v.depuis && !e.v.data) e.poser({ illisible: (x as Error).message })
  }
}
export function useSuggestions(id: string): Suggere {
  const e = suggereDe(id)
  useEffect(() => void relireSuggestions(id), [id])
  return useEtat(e)
}
/** Demande 10 titres neufs à Claude : seulement sur un geste. */
export async function suggerer(id: string): Promise<void> {
  const e = suggereDe(id)
  if (e.v.depuis) return
  e.poser({ depuis: Date.now(), erreur: undefined, illisible: undefined })
  try {
    e.poser({ data: await agir<Suggestions>('iaSuggerer', { id }), depuis: undefined, partis: new Map() })
  } catch (x) {
    e.poser({ depuis: undefined, erreur: (x as Error).message })
  }
}
export async function juger(id: string, p: Propose, garde: boolean): Promise<void> {
  const e = suggereDe(id)
  if (e.v.partis.has(p.cle)) return
  e.poser({ partis: new Map(e.v.partis).set(p.cle, garde ? 'garde' : 'passe') })
  try {
    await agir('iaJuger', { id, cle: p.cle, garde })
    if (garde) playlistsOntChange()
  } catch (x) {
    const partis = new Map(e.v.partis)
    partis.delete(p.cle)
    e.poser({ partis })
    throw x
  }
}

/* ---------- « Fais-moi une playlist » ---------- */

export type Resultat = PlaylistProposee & { demande: string; le: number }
type Demandee = { texte: string; depuis?: number; erreur?: string; resultat?: Resultat; /** Le résultat est à l'écran (sinon, le champ). */ montre: boolean }
const CLE = 'orbite:musique:demande'
const JOUR = 86_400_000

function demandeGardee(): Demandee {
  try {
    const g = JSON.parse(localStorage.getItem(CLE) ?? 'null') as { texte?: string; resultat?: Resultat; montre?: boolean } | null
    const r = g?.resultat && Array.isArray(g.resultat.titres) && Date.now() - g.resultat.le < JOUR ? g.resultat : undefined
    return { texte: typeof g?.texte === 'string' ? g.texte : '', resultat: r, montre: !!r && !!g?.montre }
  } catch {
    return { texte: '', montre: false }
  }
}
/** Gardé aussi sur l'appareil : l'iPhone ferme l'app sans prévenir. */
function garderDemande({ texte, resultat, montre }: Demandee) {
  try {
    localStorage.setItem(CLE, JSON.stringify({ texte, resultat, montre }))
  } catch {
    /* mémoire pleine ou interdite : le résultat reste jusqu'à la fermeture */
  }
}
let demande: Etat<Demandee> | undefined
const laDemande = () => (demande ??= new Etat<Demandee>(demandeGardee(), garderDemande))
export const useDemande = () => useEtat(laDemande())
export const poserDemande = (p: Partial<Pick<Demandee, 'texte' | 'montre' | 'resultat'>>) => laDemande().poser(p)
export function changerResultat(f: (r: Resultat) => Resultat): void {
  const { resultat } = laDemande().v
  if (resultat) laDemande().poser({ resultat: f(resultat) })
}
export async function demanderPlaylist(): Promise<void> {
  const e = laDemande()
  const texte = e.v.texte.trim()
  if (e.v.depuis || !texte) return
  e.poser({ depuis: Date.now(), erreur: undefined })
  try {
    const r = await agir<PlaylistProposee>('iaPlaylist', { demande: texte })
    if (!r?.titres?.length) throw new Error('Je n’ai rien trouvé pour ça. Essaie de le dire autrement.')
    e.poser({ depuis: undefined, montre: true, resultat: { ...r, demande: texte, le: Date.now() } })
  } catch (x) {
    e.poser({ depuis: undefined, montre: false, erreur: (x as Error).message })
  }
}

/** Pour les tests : comme si la page venait de se charger. */
export function oublierIA(): void {
  suggestions.clear()
  demande = undefined
}

/* ---------- Le Mix du matin ---------- */

export const SOURCE_MIX = { type: 'liste', nom: 'Mix du matin' } as const
export const jouerMix = (m: Mix, index = 0) => jouer(m.pistes, { index, source: SOURCE_MIX })

const jourFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
/** Change à minuit et à 5 h, l'heure du nouveau Mix : l'app restée ouverte la nuit le relit au réveil. */
const cran = () => Number(jourFmt.format(new Date()).replace(/\D/g, '')) * 2 + (quebecNow().h >= 5 ? 1 : 0)

export function useMix(): Lu<Mix | null> & { matin: boolean } {
  const phase = usePhase()
  const [n, setN] = useState(cran)
  useEffect(() => {
    const f = () => document.hidden || setN(cran())
    const t = setInterval(f, 60_000)
    document.addEventListener('visibilitychange', f)
    return () => (clearInterval(t), document.removeEventListener('visibilitychange', f))
  }, [])
  return { ...useLire<Mix | null>('mix', n), matin: phase === 'aube' || phase === 'matin' }
}
/** « 2026-12-22 » → « mardi 22 décembre ». Midi UTC tombe le même jour à Québec. */
export const jourDuMix = (m: Mix) => quebecNow(new Date(`${m.jour}T12:00:00Z`)).dateLabel

/* ---------- L'attente ---------- */

/** Une demande prend environ 15 secondes. */
const HABITUEL = 15
/**
 * Des pochettes qui se dessinent une à une, au rythme d'une demande habituelle, et une phrase qui avance.
 * Tout part de `depuis` : quitter la page et revenir reprend au bon endroit.
 */
export function Attente({ depuis, graine, mots, n = 10, pied }: { depuis: number; graine: string; /** Une phrase par tranche de temps. */ mots: string[]; n?: number; pied?: ReactNode }) {
  const [t, setT] = useState(() => Date.now() - depuis)
  useEffect(() => {
    const f = () => setT(Date.now() - depuis)
    f()
    const h = setInterval(f, 500)
    return () => clearInterval(h)
  }, [depuis])
  const s = Math.max(0, t / 1000)
  // La dernière reste en chantier tant que la réponse n'est pas là.
  const faites = Math.min(n - 1, Math.floor((s / HABITUEL) * n))
  const phrase = s > 45 ? 'Encore un peu de patience' : s > 22 ? 'C’est plus long que d’habitude' : mots[Math.min(mots.length - 1, Math.floor((s / HABITUEL) * mots.length))]
  return (
    <div className="ia-attente" aria-busy="true">
      <div className="ia-tuiles" aria-hidden="true">
        {Array.from({ length: n }, (_, i) => (
          <span key={i} className={i < faites ? 'mu-pochette faite' : i === faites ? 'mu-pochette encours' : 'mu-pochette'}>{i <= faites && <Pixels nom={`${graine} ${i}`} />}</span>
        ))}
      </div>
      <p role="status">{phrase}…</p>
      <small>
        <span aria-hidden="true">{Math.floor(s)} s, environ {HABITUEL} s d’habitude</span>
        {pied && <span>{pied}</span>}
      </small>
    </div>
  )
}

/* ---------- Un titre proposé ---------- */

/** La vraie piste, si elle est dans la bibliothèque. */
export const pisteDe = (p: Propose): Piste | undefined => p.ici ?? p.cat?.locale
export const enTitre = (p: Propose): Titre => {
  const ici = pisteDe(p)
  return ici ? { piste: ici.id } : p.cat ? { cat: p.cat.cat } : { artiste: p.artiste, titre: p.titre }
}
export const pistesDe = (l: Propose[]): Piste[] => l.flatMap((p) => pisteDe(p) ?? [])

/** La pochette, qui fait entendre le titre : la vraie chanson, ou 30 secondes. Écouter ne télécharge rien. */
function Ecouter({ p, lire }: { p: Propose; lire: (ici: Piste) => void }) {
  const ici = pisteDe(p)
  const cat = p.cat
  const moi = useLecteurPart((e) => (ici ? !e.extrait && e.piste?.id === ici.id : !!cat && e.extrait?.cat === cat.cat))
  const enLecture = useLecteurPart((e) => e.enLecture)
  const fini = useLecteurPart((e) => !!e.extrait && e.position >= e.duree)
  const image = <Pochette nom={ici?.album ?? cat?.album ?? p.titre} image={ici?.image} url={ici ? undefined : cat?.image} taille={96} />
  if (!ici && !cat?.extrait) return <span className="ia-ecouter" title="Pas d’extrait pour elle">{image}</span>
  const joue = moi && enLecture
  return (
    <button
      type="button" className="ia-ecouter" title={ici ? 'Écouter' : 'Écouter 30 secondes'}
      aria-label={joue ? `Pause, ${p.titre}` : ici ? `Écouter ${p.titre}` : `Écouter un extrait de ${p.titre}`}
      onClick={() => (moi && !fini ? bascule() : ici ? lire(ici) : jouerExtrait(cat!))}
    >
      {image}
      {joue ? <Icone nom="pause" /> : <Lire />}
    </button>
  )
}

export function LignePropose({ p, lire, children }: { p: Propose; lire: (ici: Piste) => void; children: ReactNode }) {
  const ici = pisteDe(p)
  const joue = useLecteurPart((e) => (ici ? !e.extrait && e.piste?.id === ici.id : !!p.cat && e.extrait?.cat === p.cat.cat))
  const enLecture = useLecteurPart((e) => e.enLecture)
  return (
    <div className={joue ? 'ia-ligne joue' : 'ia-ligne'}>
      <Ecouter p={p} lire={lire} />
      <span className="ia-tx">
        <b>{p.titre}</b>
        <span>
          {joue && <Barres joue={enLecture} />}
          <span>{p.artiste}</span>
        </span>
      </span>
      {p.raison && <p className="ia-raison">{p.raison}</p>}
      <em className={ici ? 'ia-ou' : 'ia-ou cat'}>
        <Icon name={ici ? 'check' : 'down'} />
        {ici ? 'Déjà là' : 'À télécharger'}
      </em>
      <span className="ia-gestes">{children}</span>
    </div>
  )
}
