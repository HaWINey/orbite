/** L'API de Battlefield (/api/v1) : lire le travail, écrire. */
import { J, instant } from '../temps.ts'
import type { Chantier, TacheCrm, Travail } from '../types.ts'

/** Le CRM a répondu non (inutile de réessayer tel quel). */
export class Refus extends Error {}
/** Le CRM veut l'approbation de l’utilisateur. */
export class Approbation extends Error {}

export type Reglages = { crm: string; cle: string; moi: string; nom: string }
export type Lecture = { travail: Travail[]; chantiers: Chantier[]; de: number; a: number }

const TRANCHE = 14
/** Le CRM coupe chaque liste à 50 : une tranche pleine est relue en deux. */
const PLEIN = 50

export class Crm {
  constructor(
    private r: Reglages,
    private fetch: typeof globalThis.fetch,
  ) {}

  async outil(nom: string, args: unknown): Promise<any> {
    const rep = await this.fetch(`${this.r.crm}/api/v1/outils/${nom}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.r.cle}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(30_000),
    })
    const b: any = await rep.json().catch(() => null)
    const dit = b?.resultat?.error ?? b?.erreur?.message
    if (rep.status === 429 || rep.status >= 500 || !b) throw new Error(dit ?? `Battlefield répond ${rep.status}`)
    if (b.enAttente || rep.status === 202) throw new Approbation('Battlefield attend ton approbation (Approbations IA).')
    if (!rep.ok || b.ok === false || b.resultat?.ok === false) throw new Refus(dit ?? `Battlefield a refusé (${rep.status})`)
    return b.resultat
  }
  action(nom: string, args: unknown) {
    return this.outil('executer_action_crm', { action: nom, arguments: args })
  }

  private travailDe(res: any): Travail[] {
    const mien = (p: string | null) => !p || p === this.r.nom
    return [
      ...(res.evenements ?? []).map(
        (e: any): Travail => ({
          type: e.type, id: e.id, titre: e.libelle ?? 'Rendez-vous', quoi: e.typeRdv ?? 'Rendez-vous', debut: Date.parse(e.debut), fin: Date.parse(e.fin), journee: false,
          adresse: e.enPersonne ? (e.adresse ?? undefined) : undefined, telephone: e.telephone ?? undefined, personne: e.personne ?? undefined, mien: mien(e.personne),
          fiche: e.fiche ?? undefined, modifiable: true,
        }),
      ),
      ...(res.agendaEquipe ?? []).map(
        (e: any): Travail => ({
          type: 'agendaEvent', id: e.id, titre: e.titre, quoi: e.typeEvenement, debut: Date.parse(e.debut), fin: Date.parse(e.fin), journee: !!e.journeeEntiere,
          adresse: e.adresse ?? undefined, notes: e.notes ?? undefined, personne: Array.isArray(e.personnes) ? e.personnes.join(', ') : 'toute l’équipe',
          mien: !Array.isArray(e.personnes) || e.personnes.includes(this.r.nom), modifiable: !!e.modifiable,
        }),
      ),
    ]
  }

  private async tranche(de: number, jours: number): Promise<{ travail: Travail[]; chantiers: Chantier[] }> {
    const r = await this.outil('agenda_a_venir', { du: new Date(de).toISOString(), jours, inclureChantiers: true })
    if (jours > 1 && [r.evenements, r.agendaEquipe, r.chantiers].some((l: unknown[]) => (l?.length ?? 0) >= PLEIN)) {
      const n = Math.floor(jours / 2)
      const a = await this.tranche(de, n)
      const b = await this.tranche(de + n * J, jours - n)
      return { travail: [...a.travail, ...b.travail], chantiers: [...a.chantiers, ...b.chantiers] }
    }
    return {
      travail: this.travailDe(r),
      chantiers: (r.chantiers ?? []).map((c: any): Chantier => ({ id: c.id, nom: c.nom, projet: c.projet, debut: Date.parse(c.debut), fin: Date.parse(c.fin), mien: !c.personne || c.personne === this.r.nom })),
    }
  }

  async lire(de: number, jours: number): Promise<Lecture> {
    const travail = new Map<string, Travail>()
    const chantiers = new Map<string, Chantier>()
    for (let j = 0; j < jours; j += TRANCHE) {
      const t = await this.tranche(de + j * J, Math.min(TRANCHE, jours - j))
      for (const x of t.travail) travail.set(`${x.type}:${x.id}`, x)
      for (const x of t.chantiers) chantiers.set(x.id, x)
    }
    return { travail: [...travail.values()].sort((a, b) => a.debut - b.debut), chantiers: [...chantiers.values()], de, a: de + jours * J }
  }

  async taches(): Promise<TacheCrm[]> {
    const l: any[] = await this.action('taches.lister', { responsableId: this.r.moi, limite: 50 })
    return l.map((t) => ({ id: t.id, titre: t.titre, echeance: t.echeance ? Date.parse(t.echeance) : null, haute: t.priorite === 'HAUTE', pour: t.client?.name ?? t.projet?.name ?? t.lead?.title ?? undefined }))
  }

  async trajets(du: number, jours: number): Promise<Array<{ cle: string; minutes: number; depuis: string }>> {
    const r = await this.action('agenda.trajets', { du: new Date(du).toISOString(), jours, personneId: this.r.moi })
    return (r.trajets ?? []).filter((t: any) => t.versRdv && !t.retourAuBureau).map((t: any) => ({ cle: `${t.versRdv.type}:${t.versRdv.id}`, minutes: t.minutes, depuis: t.depuis }))
  }
}

/** Clé d'un jour d'une série dans le CRM : « id|instant ISO ». */
export const occurrence = (id: string, debut: string) => `${id}|${new Date(instant(debut)).toISOString()}`
