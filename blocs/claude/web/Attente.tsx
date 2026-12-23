/**
 * Les messages que Claude n'a pas encore lus, juste au-dessus de la boîte d'écriture : ceux qu'il lira à sa prochaine
 * étape (déjà chez lui), et ceux qu'Orbite garde pour quand il aura fini.
 */
import { useState } from 'react'
import { Btn, Icon, useAct } from '@orbite/core'
import type { EnAttente, LiveState } from '../server/types.ts'

export type Quand = 'suite' | 'fini'
const CLE = 'orbite:claude:quand'

/** Le choix de l’utilisateur quand Claude travaille, gardé sur cet appareil. */
export function useQuand(): [Quand, (q: Quand) => void] {
  const [q, setQ] = useState<Quand>(() => {
    try {
      return localStorage.getItem(CLE) === 'fini' ? 'fini' : 'suite'
    } catch {
      return 'suite'
    }
  })
  return [
    q,
    (n) => {
      setQ(n)
      try {
        localStorage.setItem(CLE, n)
      } catch {
        // stockage refusé : le choix vaut pour cette page seulement
      }
    },
  ]
}

export function ChoixQuand({ quand, onQuand }: { quand: Quand; onQuand: (q: Quand) => void }) {
  return (
    <div className="cl-quand" role="group" aria-label="Quand envoyer le message">
      <button type="button" aria-pressed={quand === 'suite'} onClick={() => onQuand('suite')}>
        Tout de suite
      </button>
      <button type="button" aria-pressed={quand === 'fini'} onClick={() => onQuand('fini')}>
        Quand il a fini
      </button>
      <span>{quand === 'suite' ? 'Claude le lit à sa prochaine étape et continue son travail.' : 'Claude finit d’abord, puis ton message part tout seul.'}</span>
    </div>
  )
}

function etat(m: EnAttente, premier: boolean): string {
  if (m.ou === 'file') return 'Envoyé, Claude le lira à sa prochaine étape'
  if (m.bloque === 'rouverte') return 'Pas envoyé : la session a été rouverte entre-temps'
  if (m.bloque === 'saisie') return 'En pause : un texte est déjà commencé dans le terminal de Claude'
  return premier ? 'Partira quand Claude aura fini' : 'Partira après le précédent'
}

export function EnAttenteListe({ session, attente, state, onReprendre }: { session: string; attente: EnAttente[]; state?: LiveState; onReprendre: (text: string) => void }) {
  const act = useAct()
  const [err, setErr] = useState<string | null>(null)
  // Au repos, Claude n'a plus rien en file : une ligne qui traînerait dans le journal ne compte pas.
  const l = attente.filter((m) => m.ou === 'fini' || (state && state.kind !== 'idle' && state.kind !== 'absent'))
  if (!l.length && !err) return null
  const premier = l.find((m) => m.ou === 'fini')?.id
  const faire = (m: EnAttente, quoi: 'maintenant' | 'retirer', apres?: (text: string) => void) =>
    act('claude', 'attente', { session, id: m.id, faire: quoi }).then(() => (setErr(null), apres?.(m.text)), (e: Error) => setErr(e.message))
  return (
    <div className="cl-attente" role="region" aria-label="Messages en attente">
      {l.map((m) => (
        <div key={m.id}>
          <Icon name={m.ou === 'file' ? 'send' : 'clock'} />
          <p>
            <b>{m.text}</b>
            <span>{etat(m, m.id === premier)}</span>
          </p>
          {m.ou === 'fini' && (
            <div className="btns">
              <Btn ghost disabled={state?.kind === 'permission' || state?.kind === 'menu'} onClick={() => void faire(m, 'maintenant')}>
                Envoyer maintenant
              </Btn>
              <Btn ghost icon="pen" aria-label="Modifier ce message" onClick={() => void faire(m, 'retirer', onReprendre)} />
              <Btn ghost icon="x" aria-label="Retirer ce message" onClick={() => void faire(m, 'retirer')} />
            </div>
          )}
        </div>
      ))}
      {err && (
        <span role="alert" className="acterr">
          {err}
        </span>
      )}
    </div>
  )
}
