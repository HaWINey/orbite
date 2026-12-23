/**
 * Bloc Claude, partie écran : une tuile par session dans « En cours », et la session en pleine page
 * (#/s/claude/<session tmux>). Contrat : docs/BLOCS.md.
 */
import { EmptyState, defineBloc, getLink, navigate, sessionHref, useTopic, stateText } from '@orbite/core'
import type { SessionSummary } from '../server/types.ts'
import './claude.css'
import { Full } from './Full.tsx'
import { assistant } from './ordres.ts'
import { order, Tuiles } from './Tuiles.tsx'

function Card() {
  const list = useTopic<SessionSummary[]>('claude:sessions')
  // Le bloc projets montre déjà toutes les sessions, rangées par projet ; sans lui (éteint, en erreur), on les montre ici.
  const chezProjets = useTopic('projets:etat') !== undefined
  if (!list || chezProjets) return null
  if (!list.length) return <EmptyState icon="spark">Aucune session Claude en cours.</EmptyState>
  return <Tuiles list={list} />
}

function sessions(): SessionSummary[] {
  return (getLink().peek('claude:sessions') as SessionSummary[] | undefined) ?? []
}

/** ⌘K : « Ouvrir <session> » pour chaque session Claude, celle qui attend ta réponse en premier. */
export function sessionCommands() {
  return [...sessions()]
    .sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id))
    .map((s) => ({ label: `Ouvrir ${s.id}`, hint: `Claude · ${stateText(s.state, s.cwd, s.agents).toLowerCase()}`, run: () => navigate(sessionHref('claude', s.id)) }))
}

export default defineBloc({
  name: 'claude',
  title: 'Claude',
  icon: 'spark',
  place: 'encours',
  order: 10,
  Card,
  Full,
  sessionKind: 'claude',
  assistant,
  dynamicCommands: sessionCommands,
  commandTopics: ['claude:sessions'],
  commands: [
    {
      label: 'Claude : ouvrir la session qui t’attend',
      hint: 'bloc claude',
      run: () => {
        const list = sessions()
        const s = list.find((x) => x.state.kind === 'permission' || x.state.kind === 'menu') ?? list.find((x) => x.state.kind === 'working') ?? list[0]
        if (!s) return 'Aucune session Claude en cours.'
        navigate(sessionHref('claude', s.id))
      },
    },
    {
      label: 'Claude : état des sessions',
      hint: 'bloc claude',
      run: () => {
        const list = sessions()
        return list.length ? list.map((s) => `${s.id} : ${stateText(s.state, s.cwd, s.agents).toLowerCase()}`).join(' · ') : 'Aucune session Claude en cours.'
      },
    },
  ],
})
