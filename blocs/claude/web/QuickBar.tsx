/** Réglages rapides et commandes « / » en boutons, pour ne jamais avoir à quitter la conversation. */
import { useEffect, useState } from 'react'
import { Btn, useAct } from '@orbite/core'
import type { LiveState, SlashCommand } from '../server/types.ts'

const cache = new Map<string, SlashCommand[]>()
export function useCommands(session: string, want: boolean): SlashCommand[] {
  const [list, setList] = useState<SlashCommand[]>(cache.get(session) ?? [])
  useEffect(() => {
    if (!want || cache.has(session)) return
    let off = false
    fetch(`/api/b/claude/commandes?session=${encodeURIComponent(session)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((l: SlashCommand[]) => {
        if (l.length) cache.set(session, l)
        if (!off) setList(l)
      }, () => {})
    return () => {
      off = true
    }
  }, [session, want])
  return list
}

export function matchCommands(list: SlashCommand[], text: string, max = 8): SlashCommand[] {
  const m = /^\/([\w:.-]*)$/.exec(text)
  if (!m) return []
  const q = m[1].toLowerCase()
  const rank = (c: SlashCommand) => {
    const n = c.name.toLowerCase()
    return n.startsWith(q) ? 0 : n.split(':').at(-1)!.startsWith(q) ? 1 : n.includes(q) ? 2 : 9
  }
  return list.map((c) => [rank(c), c] as const).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).slice(0, max).map(([, c]) => c)
}

const MODE: Record<string, string> = { auto: 'auto', default: 'manuel', acceptEdits: 'modifs acceptées', plan: 'plan', bypassPermissions: 'sans permission' }

export function QuickBar({ session, state, mode, onInsert }: { session: string; state?: LiveState; mode?: string; onInsert: (t: string) => void }) {
  const act = useAct()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const list = useCommands(session, open)
  const idle = state?.kind === 'idle'
  const send = (text: string) =>
    act('claude', 'send', { session, text }).then(() => (setErr(null), setOpen(false)), (e: Error) => setErr(e.message))
  const shown = q.trim() ? matchCommands(list, '/' + q.trim().replace(/^\//, ''), 40) : list.filter((c) => c.builtin)
  return (
    <div className="cl-quick">
      <div className="cl-qrow" role="toolbar" aria-label="Réglages rapides">
        <button type="button" disabled={!idle} onClick={() => void send('/model')}>
          Modèle
        </button>
        <button type="button" disabled={!idle} onClick={() => void send('/effort')}>
          Effort
        </button>
        <button
          type="button"
          disabled={!state || state.kind === 'absent' || state.kind === 'menu' || state.kind === 'permission'}
          title="Passe au mode suivant (Maj+Tab)"
          onClick={() => act('claude', 'keys', { session, keys: ['BTab'] }).then(() => setErr(null), (e: Error) => setErr(e.message))}
        >
          Mode{mode ? ` : ${MODE[mode] ?? mode}` : ''}
        </button>
        <button type="button" disabled={!idle} onClick={() => void send('/compact')}>
          Compacter
        </button>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          / Commandes
        </button>
      </div>
      {open && (
        <div className="cl-cmds">
          <input aria-label="Chercher une commande" placeholder="Chercher une commande ou un skill…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="cl-cmdlist">
            {shown.map((c) => (
              <span key={c.name}>
                <button type="button" disabled={!idle && c.builtin} onClick={() => (c.builtin && c.name !== 'clear' ? void send('/' + c.name) : (onInsert(`/${c.name} `), setOpen(false)))}>
                  <b>/{c.name}</b>
                  <span>{c.desc}</span>
                </button>
              </span>
            ))}
            {!shown.length && <p className="cl-dim">{list.length ? 'Aucune commande de ce nom.' : 'Chargement…'}</p>}
          </div>
          <Btn ghost onClick={() => setOpen(false)}>
            Fermer
          </Btn>
        </div>
      )}
      {err && (
        <span role="alert" className="acterr">
          {err}
        </span>
      )}
    </div>
  )
}
