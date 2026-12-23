/** Les tuiles des sessions Claude : dans la carte du bloc claude, et sous chaque projet (bloc projets). */
import { useEffect, useState } from 'react'
import { ActButton, Thinking, Tile, navigate, sessionHref, dur, stateText } from '@orbite/core'
import type { SessionSummary } from '../server/types.ts'
import './claude.css'

export const order = (s: SessionSummary) => (s.state.kind === 'permission' || s.state.kind === 'menu' ? 0 : s.state.kind === 'working' || s.agents ? 1 : 2)
const shortCwd = (cwd: string) => cwd.replace(/^\/home\/[^/]+/, '~')

function useMinuteTick() {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(t)
  }, [])
}

export function Tuiles({ list }: { list: SessionSummary[] }) {
  useMinuteTick()
  const sorted = [...list].sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id))
  return (
    <div className="running cl-running">
      {sorted.map((s) => {
        const ms = s.state.kind === 'working' && s.state.secs !== undefined ? s.state.secs * 1000 : Date.now() - s.state.since
        const needs = s.state.kind === 'permission' || s.state.kind === 'menu'
        return (
          <div key={s.id} className={needs ? 'cl-tile needs' : 'cl-tile'}>
            <Tile
              title={s.id}
              icon="spark"
              meta={`${shortCwd(s.cwd)} · ${dur(ms)}`}
              status={s.update && s.state.kind === 'idle' ? `${stateText(s.state, s.cwd, s.agents)} · mise à jour ${s.update} prête` : stateText(s.state, s.cwd, s.agents)}
              needs={needs}
              onClick={() => navigate(sessionHref('claude', s.id))}
            >
              {(s.state.kind === 'working' || (s.state.kind === 'idle' && !!s.agents)) && <Thinking className="mini" width={56} height={8} />}
              {s.lines.length > 0 && (
                <pre>
                  {s.lines.map((l, i) => (
                    <span key={i} className={i === s.lines.length - 1 ? 'hi' : undefined}>
                      {l}
                      {'\n'}
                    </span>
                  ))}
                </pre>
              )}
            </Tile>
            {/* Dans la fiche, mais à côté de la tuile : un bouton ne peut pas en contenir un autre. */}
            <div className="cl-tdel" role="group" aria-label={`Session ${s.id}`}>
              <ActButton ghost icon="x" topic="projets" action="supprimer" data={{ session: s.id }} confirm={`Fermer « ${s.id} » et mettre la conversation à la corbeille ?`}>
                Supprimer
              </ActButton>
            </div>
          </div>
        )
      })}
    </div>
  )
}
