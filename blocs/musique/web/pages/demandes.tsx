/** Les chansons demandées : leur état en direct, et le bouton qui le montre à côté de chaque titre du catalogue. */
import { useCallback, useMemo, useState } from 'react'
import { Icon, useTopic } from '@orbite/core'
import type { Demande, EtatDemande, PisteCat } from '../../types.ts'
import { jouer, jouerExtrait } from '../lecteur/index.ts'
import { agir } from '../api.ts'
import { useMenu } from './menu.tsx'

export const SUJET = 'musique:telechargements'
export const enRoute = (e: EtatDemande) => e === 'attente' || e === 'recherche' || e === 'telecharge' || e === 'range'

/** La dernière demande de chaque chanson, par id du catalogue. */
export function useDemandes(): { liste: Demande[] | undefined; par: Map<number, Demande> } {
  const liste = useTopic<Demande[]>(SUJET)
  const par = useMemo(() => {
    const m = new Map<number, Demande>()
    for (const d of liste ?? []) {
      const x = m.get(d.cat.cat)
      if (!x || d.le > x.le) m.set(d.cat.cat, d)
    }
    return m
  }, [liste])
  return { liste, par }
}

export const ETAPE: Record<EtatDemande, string> = {
  attente: 'En attente', recherche: 'Cherche', telecharge: 'Télécharge', range: 'Range', prete: 'Prête', echec: 'Pas trouvée', annulee: 'Annulée',
}

/** ▶ : la vraie chanson si on l'a, sinon 30 secondes pendant qu'elle se télécharge. */
export function useLireCat() {
  const { dire } = useMenu()
  return useCallback(
    (p: PisteCat, d?: Demande) => {
      const vraie = p.locale ?? (d?.etat === 'prete' ? d.piste : undefined)
      if (vraie) return void jouer([vraie], { source: { type: 'liste', nom: 'Recherche' } })
      // Le son d'abord, dans le geste même : l'iPhone refuse de jouer après une attente.
      jouerExtrait(p)
      if (d && (enRoute(d.etat) || d.etat === 'prete')) return
      agir('telecharger', { type: 'piste', cat: p.cat }).then(
        () => dire(p.extrait ? 'Extrait de 30 s, le temps qu’elle arrive' : 'Pas d’extrait pour elle : elle joue dès qu’elle arrive'),
        (e: Error) => dire(e.message, true),
      )
    },
    [dire],
  )
}

/** Télécharger, puis l'étape en cours, puis « prête ». */
export function BoutonTel({ p, d }: { p: PisteCat; d?: Demande }) {
  const { dire } = useMenu()
  const [envoi, setEnvoi] = useState(false)
  if (p.locale || d?.etat === 'prete')
    return (
      <span className="mu-tel pret" title="Dans ta bibliothèque">
        <Icon name="check" />
        <span>{p.locale ? 'Tu l’as' : 'Prête'}</span>
      </span>
    )
  if (d && enRoute(d.etat)) {
    const pct = d.etat === 'telecharge' && d.progres !== undefined ? Math.round(d.progres * 100) : undefined
    return (
      <span className="mu-tel route" role="status" title={d.detail}>
        <i style={{ width: `${pct ?? (d.etat === 'range' ? 100 : 0)}%` }} />
        <span>{pct !== undefined ? `${pct} %` : ETAPE[d.etat]}</span>
      </span>
    )
  }
  const encore = d?.etat === 'echec' || d?.etat === 'annulee'
  return (
    <button
      type="button"
      className="mu-tel"
      disabled={envoi}
      aria-label={`${encore ? 'Réessayer' : 'Télécharger'} ${p.titre}`}
      title={encore ? d?.detail : undefined}
      onClick={async (e) => {
        e.stopPropagation()
        setEnvoi(true)
        try {
          await (encore ? agir('reessayer', { id: d!.id }) : agir('telecharger', { type: 'piste', cat: p.cat }))
        } catch (x) {
          dire((x as Error).message, true)
        } finally {
          setEnvoi(false)
        }
      }}
    >
      <Icon name={encore ? 'restart' : 'down'} />
      <span>{encore ? 'Réessayer' : 'Télécharger'}</span>
    </button>
  )
}
