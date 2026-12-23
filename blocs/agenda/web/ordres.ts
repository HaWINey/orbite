/** Ce que l'assistant peut faire avec l'agenda. */
import { getLink, lireSujet, trouver, type Assistant } from '@orbite/core'
import { J, estJour, estMur, instant, jourDe, plusMin } from '../temps.ts'
import type { Etat } from '../types.ts'
import { heure, items, nomJour, nouvel } from './outils.ts'

const etat = async () => {
  const e = await lireSujet<Etat>('agenda:etat')
  if (!e) throw new Error('L’agenda ne répond pas.')
  return e
}
const nombre = (s: string | undefined, def: number) => (s && /^\d{1,5}$/.test(s) ? Number(s) : def)

export const assistant: Assistant = {
  contexte: async () => {
    const e = await etat()
    const de = instant(jourDe(Date.now()))
    return {
      prochains_jours: items(e, de, de + 14 * J).slice(0, 80).map((i) => ({
        titre: i.titre, ...(i.sous ? { detail: i.sous } : {}), jour: jourDe(i.debut), ...(i.journee ? {} : { de: heure(i.debut), a: heure(i.fin) }), sorte: i.sorte,
      })),
      taches: e.taches.filter((t) => !t.fait).slice(0, 40).map((t) => ({ titre: t.titre, echeance: t.echeance })),
    }
  },
  ordres: [
    {
      nom: 'agenda_evenement',
      quoi: 'Ajouter un événement personnel (privé) à l’agenda, ou un rappel à une heure précise. Pas pour un rendez-vous avec un client : ceux-là se prennent dans Battlefield.',
      champs: { titre: 'court', debut: 'AAAA-MM-JJTHH:MM, ou AAAA-MM-JJ pour toute la journée', minutes: 'la durée en minutes (60 si rien n’est dit, 15 pour un simple rappel)', lieu: 'si dit', rappel: 'minutes avant (30 si rien n’est dit, 0 pour « rappelle-moi à… »)' },
      faire: async (c) => {
        const titre = c.titre
        const journee = estJour(c.debut)
        if (!titre || (!journee && !estMur(c.debut))) throw new Error('Il me manque le titre ou le moment.')
        const fin = journee ? c.debut : plusMin(c.debut, Math.max(5, nombre(c.minutes, 60)))
        await getLink().act('agenda', 'enregistrer', {
          evenement: { ...nouvel({ titre, journee, debut: c.debut, fin, rappels: journee ? [] : [nombre(c.rappel, 30)], ...(c.lieu ? { lieu: c.lieu } : {}) }), id: undefined },
        })
        return `Ajouté : ${titre}, ${nomJour(c.debut.slice(0, 10), Date.now())}${journee ? '' : ` à ${heure(instant(c.debut))}`}.`
      },
    },
    {
      nom: 'agenda_tache',
      quoi: 'Ajouter une chose à faire sans heure précise.',
      champs: { titre: 'court', echeance: 'AAAA-MM-JJ, si dite', minutes: 'la durée estimée, si dite' },
      faire: async (c) => {
        if (!c.titre) throw new Error('Dis-moi la tâche.')
        const echeance = estJour(c.echeance) ? c.echeance : undefined
        await getLink().act('agenda', 'tache', { tache: { titre: c.titre, duree: nombre(c.minutes, 30), echeance } })
        return `Tâche ajoutée : ${c.titre}${echeance ? `, pour ${nomJour(echeance, Date.now())}` : ''}.`
      },
    },
    {
      nom: 'agenda_tache_faite',
      quoi: 'Cocher une tâche de la liste.',
      champs: { titre: 'le titre exact de la tâche' },
      faire: async (c) => {
        const t = trouver((await etat()).taches.filter((x) => !x.fait), (x) => x.titre, c.titre ?? '')
        if (!t) throw new Error(`Je ne trouve pas la tâche « ${c.titre ?? ''} ».`)
        await getLink().act('agenda', 'tacheFaite', { id: t.id, fait: true })
        return `C’est coché : ${t.titre}.`
      },
    },
  ],
}
