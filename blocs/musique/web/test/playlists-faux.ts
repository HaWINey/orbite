/** Un faux serveur de playlists en mémoire, fidèle au contrat du lot 3 : pour les tests et la démo. */
import type { PagePlaylist, Piste, Playlist, RangeePlaylist, Titre } from '../../types.ts'

type Fiche = { id: string; nom: string; sorte: 'manifeste' | 'jellyfin'; v: number; rangees: RangeePlaylist[]; image?: string; avant?: { nom: string; rangees: RangeePlaylist[] } }

export class FauxPlaylists {
  fiches: Fiche[] = []
  corbeille = new Map<string, Fiche>()
  v = 1
  private n = 0
  constructor(private piste: (id: string) => Piste | undefined, private publier: (v: number) => void = () => {}, private cat?: (n: number) => { artiste: string; titre: string }) {}
  poser(id: string, nom: string, rangees: RangeePlaylist[], sorte: Fiche['sorte'] = 'manifeste') {
    this.fiches.push({ id, nom, sorte, v: 1, rangees })
  }
  de(id: string): Fiche {
    const f = this.fiches.find((x) => x.id === id)
    if (!f) throw new Error('Cette playlist n’existe plus.')
    return f
  }
  playlist = (f: Fiche): Playlist => {
    const pistes = f.rangees.flatMap((r) => ('piste' in r ? [r.piste] : []))
    return { id: f.id, nom: f.nom, sorte: f.sorte, manifeste: f.sorte === 'manifeste', pistes: pistes.length, manquants: f.rangees.length - pistes.length, duree: pistes.reduce((s, p) => s + p.duree, 0) }
  }
  liste = () => this.fiches.map(this.playlist)
  page(id: string): PagePlaylist | undefined {
    const f = this.fiches.find((x) => x.id === id)
    if (!f) return undefined
    return {
      playlist: this.playlist(f), version: String(f.v), rangees: f.rangees.map((r) => ({ ...r })),
      pistes: f.rangees.flatMap((r) => ('piste' in r ? [r.piste] : [])),
      manquants: f.rangees.flatMap((r, i) => ('manque' in r ? [{ ...r.manque, rang: i + 1 }] : [])),
    }
  }
  /** Une modification faite ailleurs. */
  ailleurs(id: string, rangees: RangeePlaylist[]) {
    const f = this.de(id)
    f.rangees = rangees
    f.v++
  }
  private garder(f: Fiche) {
    f.avant = { nom: f.nom, rangees: f.rangees }
    f.v++
    this.publier(++this.v)
  }
  private rangee(t: Titre): RangeePlaylist {
    const cle = `n${++this.n}`
    if ('piste' in t) return { cle, piste: this.piste(t.piste)! }
    if ('cat' in t) return { cle, manque: { ...(this.cat?.(t.cat) ?? { artiste: 'Givre', titre: `Cat ${t.cat}` }), cat: t.cat } }
    return { cle, manque: t }
  }
  private nomLibre(nom: string, sauf?: string) {
    if (this.fiches.some((x) => x.id !== sauf && x.nom.toLowerCase() === nom.toLowerCase())) throw new Error('Une playlist porte déjà ce nom.')
  }
  agir(action: string, d: any): unknown {
    if (action === 'playlistCreer') {
      this.nomLibre(d.nom)
      const f: Fiche = { id: `m${++this.n}`, nom: d.nom, sorte: 'manifeste', v: 1, rangees: (d.titres ?? []).map((t: Titre) => this.rangee(t)) }
      this.fiches.push(f)
      this.publier(++this.v)
      return { id: f.id, version: '1' }
    }
    if (action === 'playlistRestaurer') {
      const f = this.corbeille.get(d.corbeille)!
      this.fiches.push(f)
      this.publier(++this.v)
      return { id: f.id, version: String(f.v) }
    }
    const f = this.de(d.id)
    if (d.version !== undefined && d.version !== String(f.v)) throw new Error('Cette playlist a changé ailleurs.')
    const rendre = (x: object = {}) => ({ id: f.id, version: String(f.v), ...x })
    switch (action) {
      case 'playlistRenommer':
        this.nomLibre(d.nom, f.id)
        this.garder(f)
        f.nom = d.nom
        return rendre()
      case 'playlistRetirer':
        this.garder(f)
        f.rangees = f.rangees.filter((r) => !d.cles.includes(r.cle))
        return rendre()
      case 'playlistDeplacer': {
        this.garder(f)
        const x = f.rangees.find((r) => r.cle === d.cle)!
        const reste = f.rangees.filter((r) => r !== x)
        reste.splice(d.avant === null ? reste.length : reste.findIndex((r) => r.cle === d.avant), 0, x)
        f.rangees = reste
        return rendre()
      }
      case 'playlistAjouter': {
        const la = new Set(f.rangees.flatMap((r) => ('piste' in r ? [r.piste.id] : [])))
        const neufs = (d.titres as Titre[]).filter((t) => !('piste' in t && la.has(t.piste)))
        if (neufs.length) {
          this.garder(f)
          f.rangees = [...f.rangees, ...neufs.map((t) => this.rangee(t))]
        }
        return rendre({ ajoutes: neufs.length, deja: d.titres.length - neufs.length })
      }
      case 'playlistTelecharger':
        return rendre({ ajoutees: f.rangees.filter((r) => 'manque' in r).length, introuvables: 0 })
      case 'playlistSupprimer':
        this.fiches = this.fiches.filter((x) => x !== f)
        this.corbeille.set(`c${f.id}`, f)
        this.publier(++this.v)
        return { corbeille: `c${f.id}` }
      case 'playlistAnnuler': {
        if (!f.avant) throw new Error('Rien à annuler.')
        const a = f.avant
        this.garder(f)
        Object.assign(f, a, { avant: undefined })
        return rendre()
      }
    }
    throw new Error(`Action inconnue : ${action}`)
  }
}
