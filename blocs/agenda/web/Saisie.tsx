/** « dentiste mardi 14h » : on écrit, on voit ce qui sera enregistré, Entrée. */
import { useMemo, useRef, useState } from 'react'
import { Btn, capitalize, useAct } from '@orbite/core'
import { bornes, lire } from '../phrase.ts'
import { instant } from '../temps.ts'
import type { Evenement, Tache } from '../types.ts'
import { erreurDe, heure, nomJour, nouvel } from './outils.ts'

const FREQ = { jour: 'chaque jour', semaine: 'chaque semaine', mois: 'chaque mois', annee: 'chaque année' }
export const rappelDit = (r: number) => (r === 0 ? 'à l’heure même' : r % 1440 === 0 ? `${r / 1440} j avant` : r % 60 === 0 ? `${r / 60} h avant` : `${r} min avant`)

/** La phrase → ce qu'on enregistre, et comment on le dit. */
export function comprendre(phrase: string, now: number): { evenement?: Evenement; tache?: Partial<Tache>; dit: string } | null {
  const lu = lire(phrase, now)
  if (!lu.titre) return null
  lu.titre = capitalize(lu.titre)
  if (lu.sorte === 'tache') {
    const tache: Partial<Tache> = { titre: lu.titre, duree: lu.duree ?? 30, echeance: lu.jour, ...(lu.heure && lu.jour ? { place: `${lu.jour}T${lu.heure}`, echeance: undefined } : {}) }
    return { tache, dit: ['Tâche', `${tache.duree} min`, tache.place ? `${nomJour(lu.jour!, now)} à ${heure(instant(tache.place))}` : tache.echeance ? `avant la fin de ${nomJour(tache.echeance, now)}` : 'Orbite trouve le moment'].join(' · ') }
  }
  const b = bornes(lu, now)
  const evenement = nouvel({ ...b, titre: lu.titre, genre: lu.genre, rappels: lu.rappels.length ? lu.rappels : b.journee ? [] : [30], ...(lu.lieu ? { lieu: lu.lieu } : {}), ...(lu.rec ? { rec: lu.rec } : {}) })
  const quand = b.journee
    ? b.fin === b.debut ? `${nomJour(b.debut, now)}, toute la journée` : `${nomJour(b.debut, now)} → ${nomJour(b.fin, now)}`
    : `${nomJour(b.debut.slice(0, 10), now)}, ${heure(instant(b.debut))} à ${heure(instant(b.fin))}`
  return { evenement, dit: [quand, lu.rec && FREQ[lu.rec.freq], lu.lieu, evenement.rappels.length && `rappel ${evenement.rappels.map(rappelDit).join(', ')}`, lu.genre === 'travail' ? 'l’équipe le voit' : 'privé'].filter(Boolean).join(' · ') }
}

export function Saisie({ now, details }: { now: number; details?: (e: Evenement) => void }) {
  const act = useAct()
  const [s, setS] = useState('')
  const [erreur, setErreur] = useState<string | null>(null)
  const [occupe, setOccupe] = useState(false)
  const champ = useRef<HTMLInputElement>(null)
  const lu = useMemo(() => (s.trim() ? comprendre(s, now) : null), [s, now])
  const ajouter = async () => {
    if (!lu || occupe) return
    setOccupe(true)
    setErreur(null)
    try {
      await (lu.tache ? act('agenda', 'tache', { tache: lu.tache }) : act('agenda', 'enregistrer', { evenement: { ...lu.evenement, id: undefined } }))
      setS('')
      champ.current?.focus()
    } catch (e) {
      setErreur(erreurDe(e))
    } finally {
      setOccupe(false)
    }
  }
  return (
    <form className="agenda-saisie" onSubmit={(e) => (e.preventDefault(), void ajouter())}>
      <div className="rang">
        <input ref={champ} value={s} onChange={(e) => setS(e.target.value)} placeholder="dentiste mardi 14h, rappelle-moi 1h avant" aria-label="Ajouter à l’agenda" enterKeyHint="done" autoComplete="off" />
        <Btn type="submit" icon="plus" disabled={!lu || occupe}>Ajouter</Btn>
      </div>
      {lu && (
        <div className="agenda-lu" aria-live="polite">
          <span><b>{lu.evenement?.titre ?? lu.tache?.titre}</b> · {lu.dit}</span>
          {lu.evenement && details && <button type="button" className="agenda-lien" onClick={() => (details(lu.evenement!), setS(''))}>détails</button>}
        </div>
      )}
      {erreur && <span role="alert" className="acterr">{erreur}</span>}
    </form>
  )
}
