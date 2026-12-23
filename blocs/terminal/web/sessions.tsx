import { useState } from 'react'
import {
  Btn, ConfirmButton, EmptyState, NewSession, Row, Tile, formatSpan, navigate, sessionHref, useAct, useTopic,
  type NewKind, type TermSession,
} from '@orbite/core'

export type { TermSession }

export const TOPIC = 'terminal:sessions'
export const openSession = (name: string) => navigate(sessionHref('term', name))

/** /home/alex/x → ~/x */
export const shortPath = (p: string) => p.replace(/^\/home\/[^/]+(?=\/|$)/, '~') || '/'

/** « npm · ~/crm » ou « Prêt · ~/crm » : la commande au premier plan (#{pane_current_command}). */
export function statusLine(s: TermSession): string {
  return `${s.idle ? 'Prêt' : s.command} · ${shortPath(s.path)}`
}

/** Le strict nécessaire de 'claude:sessions' (bloc claude, lecture seule ; absent si le bloc est éteint). */
export type ClaudeSummary = { id: string; cwd?: string; state?: { kind?: string } }

export function useClaudeSessions(): Map<string, ClaudeSummary> {
  const list = useTopic<ClaudeSummary[]>('claude:sessions')
  return new Map((Array.isArray(list) ? list : []).map((c) => [c.id, c]))
}

const waits = (c?: ClaudeSummary) => c?.state?.kind === 'permission'

/** « Attend ta réponse · /docker/crm », « Réfléchit… · … », « Au repos · … ». */
export function claudeLine(c: ClaudeSummary): string {
  const k = c.state?.kind
  const what = k === 'permission' || k === 'menu' ? 'Attend ta réponse' : k === 'working' ? 'Réfléchit…' : k === 'absent' ? 'Session fermée' : 'Au repos'
  return c.cwd ? `${what} · ${shortPath(c.cwd)}` : what
}

/** Demande d'ouvrir le formulaire au prochain affichage (palette ⌘K → onglet Sessions). */
let askNew: NewKind | null = null
export const requestNewSession = (kind: NewKind) => {
  askNew = kind
  navigate('#/t/terminal')
}

/** « Nouveau Claude » (l'option principale) et « Terminal » (un shell, sans Claude). */
function NewButtons({ open, setOpen }: { open: NewKind | null; setOpen: (k: NewKind | null) => void }) {
  if (open) return <NewSession key={open} kind={open} onClose={() => setOpen(null)} />
  return (
    <div className="newbtns">
      <Btn primary icon="spark" onClick={() => setOpen('claude')}>
        Nouveau Claude
      </Btn>
      <Btn ghost icon="term" onClick={() => setOpen('term')}>
        Terminal
      </Btn>
    </div>
  )
}

/** La carte dans « En cours » : une tuile par session tmux, puis « Nouveau Claude » et « Terminal ». */
export function Card() {
  const list = useTopic<TermSession[]>(TOPIC)
  // Les sessions où tourne Claude ont déjà leur tuile (bloc claude) : pas deux fois dans « En cours ».
  const chezClaude = useClaudeSessions()
  const [open, setOpen] = useState<NewKind | null>(null)
  // Le tableau des projets offre déjà « Claude » et « Terminal » ; sans lui (éteint, en erreur), les boutons sont ici.
  const chezProjets = useTopic('projets:etat') !== undefined
  const now = Date.now()
  const shown = (list ?? []).filter((s) => !s.hidden && !chezClaude.has(s.name))
  if (chezProjets && !shown.length) return null
  return (
    <div className="termcard">
      {list === undefined ? (
        <EmptyState icon="clock">Je regarde les sessions tmux…</EmptyState>
      ) : shown.length === 0 ? (
        // Des sessions Claude sont déjà affichées au-dessus : rien à dire de plus.
        !list.some((s) => !s.hidden) && <EmptyState icon="term">Aucune session tmux pour l'instant.</EmptyState>
      ) : (
        <div className="running">
          {shown.map((s) => (
            <Tile key={s.name} title={s.name} icon="term" meta={formatSpan(now - s.createdAt)} status={statusLine(s)} onClick={() => openSession(s.name)}>
              {s.tail.length > 0 && (
                <pre>
                  {s.tail.slice(0, -1).map((l, i) => (
                    <span key={i}>{l}</span>
                  ))}
                  <span className="hi">{s.tail[s.tail.length - 1]}</span>
                </pre>
              )}
            </Tile>
          ))}
        </div>
      )}
      {!chezProjets && (
        <div className="termnew">
          <NewButtons open={open} setOpen={setOpen} />
        </div>
      )}
    </div>
  )
}

/**
 * L'onglet « Sessions » du téléphone : toutes les sessions tmux, et en ouvrir une.
 * Une session où tourne Claude s'ouvre dans sa conversation (bloc claude), pas en terminal brut ;
 * celle qui attend ta réponse passe en premier, en corail.
 */
export function SessionList() {
  const raw = useTopic<TermSession[]>(TOPIC)
  const claude = useClaudeSessions()
  const list = raw && [...raw].sort((a, b) => Number(waits(claude.get(b.name))) - Number(waits(claude.get(a.name))))
  const act = useAct()
  const [open, setOpen] = useState<NewKind | null>(() => {
    const a = askNew
    askNew = null
    return a
  })
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="termlist">
      <div className="pane flush">
        <div className="rows">
          {list === undefined && <EmptyState icon="clock">Je regarde les sessions tmux…</EmptyState>}
          {list?.length === 0 && <EmptyState icon="term">Aucune session tmux pour l'instant.</EmptyState>}
          {list?.map((s) => (
            <div key={s.name} className="termrow">
              {(() => {
                const c = claude.get(s.name)
                if (!c) return <Row title={s.name} sub={statusLine(s)} icon="term" onClick={() => openSession(s.name)} />
                const ask = waits(c)
                return (
                  <Row
                    title={s.name}
                    sub={claudeLine(c)}
                    icon="spark"
                    dot={ask ? 'flag' : undefined}
                    tone={ask ? 'flag' : undefined}
                    onClick={() => navigate(sessionHref('claude', s.name))}
                  />
                )
              })()}
              {s.orbite && (
                <ConfirmButton
                  ghost
                  confirm={`Fermer « ${s.name} » ? Ce qui y tourne s'arrête.`}
                  yes="Fermer"
                  onConfirm={async () => {
                    setError(null)
                    try {
                      await act('terminal', 'kill', { name: s.name })
                    } catch (e) {
                      setError(e instanceof Error ? e.message : String(e))
                    }
                  }}
                >
                  Fermer
                </ConfirmButton>
              )}
            </div>
          ))}
        </div>
      </div>
      {error && (
        <span role="alert" className="acterr">
          {error}
        </span>
      )}
      <NewButtons open={open} setOpen={setOpen} />
    </div>
  )
}
