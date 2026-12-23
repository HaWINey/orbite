/**
 * Un double de chaque événement dans Battlefield.
 *  - Orbite est la source : tout changement ici est rendu là-bas, dans l'ordre, et réessayé si le CRM ne répond pas.
 *  - Un événement simple déplacé, renommé ou effacé DANS le CRM revient ici (sauf s'il a aussi changé ici : ici gagne).
 *  - « perso » : PERSONNEL + PRIVE, l'équipe voit « Occupé ». « travail » : REUNION, visible de l'équipe.
 *  - Chaque double porte « [orbite:<id>] » dans ses notes : après une coupure, on le retrouve au lieu d'en créer un deuxième.
 */
import { J, instant, jourDe, mur } from '../temps.ts'
import type { Evenement, Travail } from '../types.ts'
import { Approbation, Refus, occurrence, type Crm, type Lecture } from './crm.ts'
import type { Donnees, Lien } from './magasin.ts'

const FREQ = { jour: 'JOUR', semaine: 'SEMAINE', mois: 'MOIS' } as const
export const marque = (id: string) => `[orbite:${id}]`

/** Le CRM ne connaît pas « chaque année » : un anniversaire reste dans Orbite. */
export const aDouble = (e: Evenement) => e.rec?.freq !== 'annee'

export function versCrm(e: Evenement, moi: string) {
  const r = e.rec
  return {
    titre: e.titre,
    type: e.genre === 'perso' ? 'PERSONNEL' : 'REUNION',
    visibilite: e.genre === 'perso' ? 'PRIVE' : 'EQUIPE',
    debut: e.debut,
    fin: e.fin,
    journeeEntiere: e.journee,
    bloqueDispos: e.bloque,
    participantIds: [moi],
    adresse: e.lieu ?? '',
    notes: [e.notes, marque(e.id)].filter(Boolean).join('\n\n'),
    ...(r && r.freq !== 'annee' ? { recFreq: FREQ[r.freq], ...(r.freq === 'semaine' && r.jours?.length ? { recJours: r.jours } : {}), ...(r.fin ? { recFin: r.fin } : {}) } : {}),
  }
}

const base = (id: string) => id.split('|')[0]
const vu = (t: Travail) => JSON.stringify([t.debut, t.fin, t.titre])

export class Synchro {
  /** Événements que le CRM refuse : on le dit, sans insister tant qu'ils ne changent pas. */
  refus = new Map<string, { copie: string; message: string }>()

  constructor(
    private d: () => Donnees,
    private garder: () => Promise<void>,
    private crm: Pick<Crm, 'action' | 'lire'>,
    private moi: string,
  ) {}

  private copie = (e: Evenement) => JSON.stringify(versCrm(e, this.moi))
  private enRetard(e: Evenement) {
    const l = this.d().liens[e.id]
    if (!aDouble(e)) return !!l?.crm
    const c = this.copie(e)
    if (this.refus.get(e.id)?.copie === c) return false
    return !l?.crm || l.copie !== c || (!!e.rec && e.sauf.some((j) => !l.sauf.includes(j)))
  }
  attente = () => this.d().aEffacer.length + this.d().evenements.filter((e) => this.enRetard(e)).length

  private async effacer(id: string) {
    try {
      await this.crm.action('agenda.supprimerEvenement', { id, portee: 'serie' })
    } catch (e) {
      // Déjà parti, ou demande d'approbation déposée : rien de plus à faire d'ici.
      if (e instanceof Refus || e instanceof Approbation) return
      throw e
    }
  }

  /** Rend au CRM tout ce qui a changé ici. Lance si le CRM ne répond pas (on réessaiera). */
  async pousser() {
    const d = this.d()
    for (const id of [...d.aEffacer]) {
      await this.effacer(id)
      d.aEffacer = d.aEffacer.filter((x) => x !== id)
      await this.garder()
    }
    for (const e of [...d.evenements]) if (this.enRetard(e)) await this.rendre(e)
  }

  private async rendre(e: Evenement) {
    const d = this.d()
    const l: Lien = (d.liens[e.id] ??= { sauf: [] })
    if (!aDouble(e)) {
      if (l.crm) d.aEffacer.push(l.crm)
      delete d.liens[e.id]
      return this.garder()
    }
    const c = this.copie(e)
    const champs = versCrm(e, this.moi)
    try {
      if (!l.crm && l.doute) {
        const de = instant(e.debut.slice(0, 10)) - J
        const la = (await this.crm.lire(de, 3)).travail.find((t) => t.notes?.includes(marque(e.id)))
        if (la) {
          l.crm = base(la.id)
          l.copie = '' // on ne sait pas laquelle : on réécrit
        }
        l.doute = false
      }
      // Une série qui change est refaite : ses jours retirés n'auraient plus de sens dans le CRM.
      const serie = !!e.rec || !!(l.copie && 'recFreq' in JSON.parse(l.copie || '{}'))
      if (l.crm && l.copie !== c && !serie) {
        await this.crm.action('agenda.modifierEvenement', { id: l.crm, ...champs })
        l.copie = c
        l.vu = undefined
      } else if (!l.crm || l.copie !== c) {
        const avant = l.crm
        l.doute = true
        await this.garder()
        const r = await this.crm.action('agenda.creerEvenement', champs)
        if (!r?.id) throw new Error('Battlefield n’a pas donné le numéro de l’événement.')
        Object.assign(l, { crm: r.id, copie: c, vu: undefined, sauf: [], doute: false, absent: 0 })
        if (avant) d.aEffacer.push(avant)
      }
      await this.garder()
      if (e.rec)
        for (const j of e.sauf.filter((x) => !l.sauf.includes(x))) {
          await this.crm.action('agenda.supprimerEvenement', { id: occurrence(l.crm!, e.journee ? j : j + e.debut.slice(10)), portee: 'occurrence' }).catch((x) => {
            if (!(x instanceof Approbation)) throw x
          })
          l.sauf.push(j)
          await this.garder()
        }
      this.refus.delete(e.id)
    } catch (x) {
      if (!(x instanceof Refus)) throw x
      l.doute = false
      this.refus.set(e.id, { copie: c, message: `${e.titre} : ${x.message}` })
      // Effacé là-bas pendant qu'on le changeait ici : on le recrée au prochain passage.
      if (l.crm && /introuvable/i.test(x.message)) {
        delete d.liens[e.id]
        this.refus.delete(e.id)
      }
      await this.garder()
    }
  }

  /** Reprend ce que l’utilisateur a changé dans le CRM ; rend le travail sans nos propres doubles. */
  async reprendre(lu: Lecture): Promise<Travail[]> {
    const d = this.d()
    const parId = new Map<string, Travail[]>()
    for (const t of lu.travail) if (t.type === 'agendaEvent') parId.set(base(t.id), [...(parId.get(base(t.id)) ?? []), t])
    let change = false
    for (const e of [...d.evenements]) {
      const l = d.liens[e.id]
      if (!l?.crm || e.rec || this.enRetard(e)) continue
      const t = parId.get(l.crm)?.[0]
      if (t) {
        l.absent = 0
        const v = vu(t)
        if (l.vu !== undefined && l.vu !== v) {
          e.titre = t.titre
          e.journee = t.journee
          e.debut = t.journee ? jourDe(t.debut) : mur(t.debut)
          e.fin = t.journee ? jourDe(t.fin - 1) : mur(t.fin)
          l.copie = this.copie(e)
          change = true
        }
        if (l.vu !== v) {
          l.vu = v
          change = true
        }
      } else if (l.vu !== undefined) {
        const [debut, fin] = JSON.parse(l.vu) as [number, number]
        // Il devrait être dans la période lue. Deux lectures de suite, par prudence.
        if (debut > lu.de && fin < lu.a && (l.absent = (l.absent ?? 0) + 1) >= 2) {
          d.evenements = d.evenements.filter((x) => x.id !== e.id)
          delete d.liens[e.id]
          change = true
        }
      }
    }
    if (change) await this.garder()
    const nous = new Set([...Object.values(d.liens).flatMap((l) => (l.crm ? [l.crm] : [])), ...d.aEffacer])
    return lu.travail.filter((t) => t.type !== 'agendaEvent' || (!nous.has(base(t.id)) && !d.evenements.some((e) => t.notes?.includes(marque(e.id)))))
  }
}
