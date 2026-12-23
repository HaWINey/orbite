/**
 * Une playlist qu'on modifie : l'écran change tout de suite, le serveur suit, une modification à la fois
 * (chacune a besoin de la version que la précédente a donnée). Un refus ramène l'écran à ce que le serveur a.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { PagePlaylist, RangeePlaylist } from '../../types.ts'
import { agir, lire, playlistsOntChange, useTourPlaylists } from '../api.ts'

type Reponse = { version?: string } | null | undefined
type Op = { appliquer: (p: PagePlaylist) => PagePlaylist; envoyer: (p: PagePlaylist) => Promise<Reponse>; ok: () => void; non: (e: Error) => void }

const FRAIS = 60_000

/** La même playlist avec d'autres rangées : les pistes, les manquants et les chiffres suivent. */
export function avecRangees(p: PagePlaylist, rangees: RangeePlaylist[]): PagePlaylist {
  const pistes = rangees.flatMap((r) => ('piste' in r ? [r.piste] : []))
  const manquants = rangees.flatMap((r, i) => ('manque' in r ? [{ artiste: r.manque.artiste, titre: r.manque.titre, rang: i + 1 }] : []))
  return { ...p, rangees, pistes, manquants, playlist: { ...p.playlist, pistes: pistes.length, manquants: manquants.length, duree: pistes.reduce((s, x) => s + x.duree, 0) } }
}

/** Met `cle` juste avant `avant` (null : à la fin). Une clé disparue entre-temps ne change rien. */
export function placerAvant(l: RangeePlaylist[], cle: string, avant: string | null): RangeePlaylist[] {
  const x = l.find((r) => r.cle === cle)
  if (!x || cle === avant) return l
  const reste = l.filter((r) => r !== x)
  const i = avant === null ? reste.length : reste.findIndex((r) => r.cle === avant)
  if (i < 0) return l
  reste.splice(i, 0, x)
  return reste
}

export class PlaylistSuivie {
  /** Ce qu'on montre : la dernière réponse du serveur, plus les modifications en route. */
  vue: PagePlaylist | undefined
  erreur: string | undefined
  private base: PagePlaylist | undefined
  private ops: Op[] = []
  private occupe = false
  private aRelire = false
  private lecture = 0
  private lu = { tour: -1, le: 0 }
  private abonnes = new Set<() => void>()
  private etat = 0
  constructor(readonly id: string) {}

  abonner = (f: () => void) => (this.abonnes.add(f), () => void this.abonnes.delete(f))
  lireEtat = () => this.etat
  get tranquille() {
    return !this.ops.length && !this.occupe && !this.abonnes.size
  }
  private dire() {
    this.vue = this.base && this.ops.reduce((p, o) => o.appliquer(p), this.base)
    this.etat++
    this.abonnes.forEach((f) => f())
  }

  /** Lit si c'est nécessaire : jamais lue, modifiée depuis (`tour`), ou vieille d'une minute. */
  assurer(tour: number) {
    if (this.base && this.lu.tour === tour && Date.now() - this.lu.le < FRAIS) return
    this.lu = { tour, le: Date.now() }
    void this.relire()
  }
  relire = async (): Promise<void> => {
    // Pendant une modification, une lecture montrerait l'état d'avant : on attend la fin.
    if (this.occupe) return void (this.aRelire = true)
    const n = ++this.lecture
    try {
      const d = await lire<PagePlaylist>(`playlist/${encodeURIComponent(this.id)}`)
      if (n !== this.lecture) return
      this.base = d
      this.erreur = undefined
    } catch (e) {
      if (n !== this.lecture) return
      this.erreur = (e as Error).message
    }
    this.dire()
  }

  private modifier(appliquer: Op['appliquer'], envoyer: Op['envoyer']): Promise<void> {
    return new Promise((ok, non) => {
      this.ops.push({ appliquer, envoyer, ok, non })
      this.lecture++ // une lecture partie avant ne compte plus
      this.aRelire = true
      this.dire()
      void this.vider()
    })
  }
  private async vider() {
    if (this.occupe) return
    this.occupe = true
    while (this.ops.length) {
      const op = this.ops[0]
      try {
        const r = await op.envoyer(this.base!)
        const p = op.appliquer(this.base!)
        this.base = { ...p, version: r?.version ?? p.version }
        this.ops.shift()
        op.ok()
      } catch (e) {
        const m = (e as Error).message
        const err = new Error(/changé ailleurs/.test(m) ? 'Cette playlist a changé ailleurs. La voici à jour : refais ta modification.' : m)
        // Celles qui suivaient comptaient sur celle-ci.
        for (const o of this.ops.splice(0)) o.non(err)
      }
      this.dire()
    }
    this.occupe = false
    if (this.aRelire) {
      this.aRelire = false
      // Page ouverte : elle se relit par ce signal ; sinon, à sa prochaine ouverture.
      playlistsOntChange()
    }
  }

  /** L'id donné par le serveur : une vieille adresse peut porter l'id Jellyfin. */
  get vraiId() {
    return this.base?.playlist.id ?? this.id
  }
  rang = (cle: string) => this.vue?.rangees.findIndex((r) => r.cle === cle) ?? -1
  /** Déplace une ligne au rang voulu (à partir de 0). Rend faux si elle y est déjà. */
  placer(cle: string, rang: number): Promise<void> | false {
    const l = this.vue?.rangees ?? []
    const de = this.rang(cle)
    const vers = Math.max(0, Math.min(l.length - 1, rang))
    if (de < 0 || de === vers) return false
    const avant = l.filter((r) => r.cle !== cle)[vers]?.cle ?? null
    return this.modifier(
      (p) => avecRangees(p, placerAvant(p.rangees, cle, avant)),
      (p) => agir('playlistDeplacer', { id: this.vraiId, version: p.version, cle, avant }),
    )
  }
  retirer(cles: string[]): Promise<void> {
    return this.modifier(
      (p) => avecRangees(p, p.rangees.filter((r) => !cles.includes(r.cle))),
      (p) => agir('playlistRetirer', { id: this.vraiId, version: p.version, cles }),
    )
  }
  renommer(nom: string): Promise<void> {
    return this.modifier(
      (p) => ({ ...p, playlist: { ...p.playlist, nom } }),
      () => agir('playlistRenommer', { id: this.vraiId, nom }),
    )
  }
  /** Revient à la version d'avant ; ce qu'elle contenait, c'est le serveur qui le sait. */
  annuler(): Promise<void> {
    return this.modifier((p) => p, () => agir('playlistAnnuler', { id: this.vraiId }))
  }
}

const suivies = new Map<string, PlaylistSuivie>()
export const oublierPlaylists = () => suivies.clear()
export const oublierPlaylist = (id: string) => void suivies.delete(id)
export function playlistDe(id: string): PlaylistSuivie {
  let s = suivies.get(id)
  if (s) return s
  if (suivies.size > 12) for (const [k, x] of suivies) if (x.tranquille) { suivies.delete(k); break }
  suivies.set(id, (s = new PlaylistSuivie(id)))
  return s
}

export function usePlaylist(id: string): PlaylistSuivie {
  const s = playlistDe(id)
  const tour = useTourPlaylists()
  useSyncExternalStore(s.abonner, s.lireEtat, s.lireEtat)
  useEffect(() => s.assurer(tour), [s, tour])
  return s
}
