import { defineBloc, getLink, type BlocCommand } from '@orbite/core'
import { Card, openSession, requestNewSession, SessionList, statusLine, TOPIC, type TermSession } from './sessions.tsx'
import { TerminalView } from './TerminalView.tsx'
import './terminal.css'

/** #/s/term/<nom> : le terminal en plein écran · #/t/terminal (onglet Sessions) : la liste. */
function Full({ id }: { id: string }) {
  if (!id) return <SessionList />
  return <TerminalView key={id} name={id} />
}

/** ⌘K : « Ouvrir <nom> » pour chaque session tmux (celles de Claude, le bloc claude les offre déjà). */
export function sessionCommands(): BlocCommand[] {
  const link = getLink()
  const list = link.peek(TOPIC) as TermSession[] | undefined
  const claude = link.peek('claude:sessions') as Array<{ id: string }> | undefined
  const chezClaude = new Set((Array.isArray(claude) ? claude : []).map((c) => c.id))
  return (Array.isArray(list) ? list : [])
    .filter((s) => !chezClaude.has(s.name))
    .map((s) => ({ label: `Ouvrir ${s.name}`, hint: `terminal · ${statusLine(s)}`, run: () => openSession(s.name) }))
}

export default defineBloc({
  name: 'terminal',
  title: 'Terminal',
  icon: 'term',
  place: 'encours',
  order: 10,
  Card,
  Full,
  sessionKind: 'term',
  immersive: true, // téléphone : le terminal prend tout l'écran, sans onglets (place au clavier)
  tab: { label: 'Sessions', icon: 'term' },
  commands: [
    { label: 'Nouveau Claude', hint: 'Claude Code dans un dossier', run: () => requestNewSession('claude') },
    { label: 'Nouveau terminal', hint: 'sans Claude', run: () => requestNewSession('term') },
  ],
  dynamicCommands: sessionCommands,
  commandTopics: [TOPIC, 'claude:sessions'],
})
