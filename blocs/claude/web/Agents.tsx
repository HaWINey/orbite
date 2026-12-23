/**
 * Les sous-agents de Claude : qui travaille en ce moment et à quoi (sous la conversation, même quand Claude est au
 * repos), et la conversation d'un agent en direct dans le panneau de côté.
 */
import { useEffect, useState } from 'react'
import { Btn, EmptyState, Icon, Thinking, dur, formatHour } from '@orbite/core'
import type { AgentInfo, Item } from '../server/types.ts'
import { Turns, type Ctx } from './Conversation.tsx'
import { useStickToBottom } from './util.ts'

export const travaillent = (agents: AgentInfo[]) => agents.filter((a) => a.state === 'working')

/** L'heure qui avance chaque seconde, tant qu'un agent travaille. */
function useNow(on: boolean): number {
  const [now, set] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    set(Date.now())
    const t = setInterval(() => set(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}

const temps = (a: AgentInfo, now: number) => dur((a.state === 'working' ? now : a.at) - a.startedAt)
const etat = (a: AgentInfo, now: number) => (a.state === 'working' ? temps(a, now) : `${a.state === 'done' ? 'fini' : 'arrêté'} en ${temps(a, now)}`)

function Ligne({ a, now, ouvert, onAgent }: { a: AgentInfo; now: number; ouvert: boolean; onAgent: (id: string) => void }) {
  return (
    <li>
      <button type="button" className={`cl-agent ${a.state}`} aria-pressed={ouvert} onClick={() => onAgent(a.id)}>
        {a.state === 'working' ? <i className="cl-vif" /> : <Icon name={a.state === 'done' ? 'check' : 'x'} />}
        <b>{a.desc}</b>
        <time>{etat(a, now)}</time>
        {a.state === 'working' && <span>{a.doing ?? 'démarre…'}</span>}
      </button>
    </li>
  )
}

/** L'encadré : les agents au travail, avec ceux du même lot déjà finis. Rien si aucun ne travaille. */
export function AgentsBox({ agents, repos, ouvert, onAgent }: { agents: AgentInfo[]; repos: boolean; ouvert?: string | null; onAgent: (id: string) => void }) {
  const vifs = travaillent(agents)
  const now = useNow(vifs.length > 0)
  if (!vifs.length) return null
  const debut = Math.min(...vifs.map((a) => a.startedAt))
  const lot = [...vifs, ...agents.filter((a) => a.state !== 'working' && a.at >= debut)]
  const n = vifs.length
  return (
    <section className="cl-agents" aria-label="Sous-agents au travail">
      <header>
        <Thinking className="mini" width={56} height={8} />
        <b>
          {n} sous-agent{n > 1 ? 's' : ''} au travail
        </b>
        {repos && <span>Claude reprendra quand {n > 1 ? 'ils auront' : 'il aura'} fini.</span>}
      </header>
      <ul>
        {lot.map((a) => (
          <Ligne key={a.id} a={a} now={now} ouvert={a.id === ouvert} onAgent={onAgent} />
        ))}
      </ul>
    </section>
  )
}

/** Colonne « Session » : tous les agents de la conversation, pour rouvrir ceux qui ont fini. */
export function AgentsInfo({ agents, onAgent }: { agents: AgentInfo[]; onAgent: (id: string) => void }) {
  const now = useNow(travaillent(agents).length > 0)
  if (!agents.length) return null
  return (
    <div>
      <h4>Sous-agents</h4>
      <ul className="files">
        {agents.slice(0, 12).map((a) => (
          <li key={a.id}>
            <button type="button" className="cl-link" title={a.desc} onClick={() => onAgent(a.id)}>
              {a.desc}
            </button>
            <span className={a.state === 'working' ? 'pl' : 'cl-dim'}>{a.state === 'stopped' ? 'arrêté' : temps(a, now)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Un agent en direct, dans le panneau de côté : sa consigne (repliée), puis tout ce qu'il fait. */
export function PanneauAgent({ agent, items, ctx, onClose }: { agent?: AgentInfo; items?: Item[]; ctx: Ctx; onClose: () => void }) {
  const working = agent?.state === 'working'
  const now = useNow(working)
  const ref = useStickToBottom(items)
  const consigne = items?.[0]?.kind === 'user' ? items[0] : undefined
  const suite = consigne ? items!.slice(1) : (items ?? [])
  return (
    <aside className="cl-preview" aria-label={`Sous-agent : ${agent?.desc ?? ''}`}>
      <header>
        <Icon name="spark" />
        <b title={agent?.desc}>{agent?.desc ?? 'Sous-agent'}</b>
        <Btn ghost icon="x" aria-label="Fermer le sous-agent" onClick={onClose} />
      </header>
      <div className="cl-afil" ref={ref}>
        {agent && (
          <p className="cl-dim">
            Parti à {formatHour(agent.startedAt)} · {working ? `au travail depuis ${temps(agent, now)}` : etat(agent, now)}
          </p>
        )}
        {consigne && (
          <details className="cl-out">
            <summary>Ce que Claude lui a demandé</summary>
            <pre>{consigne.text}</pre>
          </details>
        )}
        {!items && <EmptyState icon="clock">Lecture de son travail…</EmptyState>}
        {items && !suite.length && <EmptyState icon="clock">Rien encore.</EmptyState>}
        <Turns items={suite} ctx={{ ...ctx, working }} />
        {working && (
          <div className="step">
            <Thinking className="mini" width={56} height={8} />
            <span className="cl-steptx">Au travail…</span>
          </div>
        )}
      </div>
    </aside>
  )
}
