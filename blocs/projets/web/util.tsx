import { useCallback, useState } from 'react'
import { navigate, sessionHref, useAct, type SessionSummary } from '@orbite/core'
import type { Ouverte } from '../server/types.ts'
import type { Lune } from './Planete.tsx'

export const TOPIC = 'projets:etat'
export const href = (id: string) => sessionHref('projets', id)
export const quand = (t: number) => new Date(t).toLocaleString('fr-CA', { timeZone: 'America/Toronto', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
/** « 18 h 40 » aujourd'hui, sinon « 30 nov. ». */
export const jour = (t: number) => {
  const j = (x: number) => new Date(x).toLocaleDateString('fr-CA', { timeZone: 'America/Toronto', day: 'numeric', month: 'short' })
  return j(t) === j(Date.now()) ? new Date(t).toLocaleTimeString('fr-CA', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit' }) : j(t)
}
export const pl = (n: number, s: string) => `${n} ${s}${n > 1 ? 's' : ''}`

export const attend = (s: SessionSummary) => s.state.kind === 'permission' || s.state.kind === 'menu'
/** Claude travaille, ou ses sous-agents pendant qu'il attend. */
export const actif = (s: SessionSummary) => s.state.kind === 'working' || (s.state.kind === 'idle' && !!s.agents)
export const rangEtat = (s: SessionSummary) => (attend(s) ? 0 : actif(s) ? 1 : 2)
export const lune = (s: SessionSummary): Lune => (attend(s) ? 'attend' : actif(s) ? 'travaille' : 'repos')
/** Le sujet de la conversation ; à défaut, le nom de la session. */
export const titreDe = (session: string, o?: Ouverte) => (o?.title && o.title !== 'Conversation vide' ? o.title : session)

export function useGo() {
  const act = useAct()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = useCallback(
    async <T,>(action: string, data: object): Promise<T | undefined> => {
      setBusy(true)
      setErr(null)
      try {
        return await act<T>('projets', action, data)
      } catch (e) {
        setErr((e as Error).message)
      } finally {
        setBusy(false)
      }
    },
    [act],
  )
  const ouvrir = async (action: 'ouvrir' | 'reprendre', data: object) => {
    const r = await go<{ session: string }>(action, data)
    if (r) navigate(sessionHref('claude', r.session))
  }
  return { go, ouvrir, busy, alert: err && <span role="alert" className="acterr">{err}</span> }
}
