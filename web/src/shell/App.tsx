import { useCallback, useEffect, useMemo, useState } from 'react'
import { poserBlocs } from '../core/assistant.ts'
import { blocCommands, type BlocCommand, type WebBloc } from '../core/blocs.ts'
import { setFrozenPhase, usePhase } from '../core/phase.ts'
import { navigate, useRoute } from '../core/route.ts'
import { useSessionTitleValue } from '../core/session.ts'
import { PHASES } from '../core/time.ts'
import { useBlocs, webBlocs } from '../registry.ts'
import { useAtoi } from './AToi.tsx'
import { BlocBoundary } from './ErrorBoundary.tsx'
import { Maison } from './Maison.tsx'
import { Palette } from './Palette.tsx'
import { Session, useEdgeSwipeHome, useEscapeHome } from './Session.tsx'
import { TabBar } from './TabBar.tsx'
import { MaisonBar, SessionBar } from './TopBar.tsx'
import { useTrackpad } from './trackpad.ts'

/** Sur Mac, la palette ne répond qu'à ⌘K ; ailleurs, Ctrl+K aussi (hors terminal). */
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const coreCommands: BlocCommand[] = [
  { label: 'Maison', hint: 'accueil', run: () => navigate('#/') },
  { label: 'Moment : suivre l’heure du Québec', hint: 'thème, phase', run: () => setFrozenPhase(null) },
  ...PHASES.map((p) => ({ label: `Moment : figer ${p.label.toLowerCase()}`, hint: 'thème, phase', run: () => setFrozenPhase(p.key) })),
]

export function App({ all = webBlocs }: { all?: WebBloc[] }) {
  usePhase()
  useTrackpad()
  const route = useRoute()
  const { blocs, errors, loaded } = useBlocs(all)
  const barTitle = useSessionTitleValue()
  const atoi = useAtoi()
  const [palette, setPalette] = useState(false)
  const [ranger, setRanger] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey)) return
      // Ctrl+K appartient au terminal (readline : effacer jusqu'à la fin de la ligne) et, sur Mac, aux champs texte.
      if (!e.metaKey && (IS_MAC || (e.target as HTMLElement | null)?.closest?.('[data-keep-esc]'))) return
      e.preventDefault()
      setPalette((p) => !p)
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])
  useEffect(() => {
    if (route.view !== 'maison') setRanger(false)
  }, [route.view])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), 5000)
    return () => clearTimeout(t)
  }, [message])

  // Relues à l'ouverture de la palette et à chaque nouvelle valeur de leurs sujets (« Ouvrir crm-dev » suit les sessions).
  const commands = useCallback(() => [...coreCommands, { label: 'Maison : réarranger les blocs', hint: 'déplacer, cacher, montrer', run: () => (navigate('#/'), setRanger(true)) }, ...blocs.flatMap(blocCommands)], [blocs])
  const commandTopics = useMemo(() => [...new Set(blocs.flatMap((b) => b.commandTopics ?? []))], [blocs])
  const openSearch = () => setPalette(true)

  useEffect(() => poserBlocs(blocs), [blocs])
  const haut = blocs.map((b) => {
    const Haut = b.Haut
    return Haut ? <BlocBoundary key={b.name} name={b.title}><Haut /></BlocBoundary> : null
  })

  let body
  let immersive = false
  if (route.view === 'session') {
    const bloc = blocs.find((b) => b.sessionKind === route.kind)
    immersive = !!bloc?.immersive
    const title = barTitle || bloc?.sessionTitle?.(route.id) || route.id || bloc?.title || 'Session'
    body = (
      <>
        <SessionBar title={title} icon={bloc?.icon} where={bloc?.title} onSearch={openSearch} haut={haut} />
        <Barres blocs={blocs} />
        <Session bloc={bloc} id={route.id} loaded={loaded} />
      </>
    )
  } else if (route.view === 'tab') {
    const bloc = blocs.find((b) => b.name === route.name)
    body = (
      <>
        <SessionBar title={barTitle || bloc?.tab?.label || bloc?.title || 'Orbite'} icon={bloc?.icon} onSearch={openSearch} haut={haut} />
        <Barres blocs={blocs} />
        <TabView bloc={bloc} loaded={loaded} />
      </>
    )
  } else {
    body = (
      <>
        <MaisonBar onSearch={openSearch} ranger={ranger} onRanger={() => setRanger((r) => !r)} haut={haut} />
        <Barres blocs={blocs} />
        <Maison blocs={blocs} errors={errors} ranger={ranger} />
      </>
    )
  }

  return (
    <div className={immersive ? 'app immersive' : route.view === 'maison' ? 'app' : 'app full'}>
      {body}
      <Pieds blocs={blocs} />
      <TabBar blocs={blocs} route={route} atoi={atoi.length} onSearch={openSearch} />
      {palette && <Palette commands={commands} topics={commandTopics} onClose={() => setPalette(false)} onMessage={setMessage} />}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}

/** Les bandes des blocs, sous la barre du haut. */
function Barres({ blocs }: { blocs: WebBloc[] }) {
  return (
    <>
      {blocs.map((b) => {
        const Barre = b.Barre
        return Barre ? (
          <BlocBoundary key={b.name} name={b.title}>
            <Barre />
          </BlocBoundary>
        ) : null
      })}
    </>
  )
}

/** Les bandes du bas des blocs (ex. le mini-lecteur de musique). */
function Pieds({ blocs }: { blocs: WebBloc[] }) {
  const avec = blocs.filter((b) => b.Pied)
  if (!avec.length) return null
  return (
    <div className="pieds">
      {avec.map((b) => {
        const Pied = b.Pied!
        return (
          <BlocBoundary key={b.name} name={b.title}>
            <Pied />
          </BlocBoundary>
        )
      })}
    </div>
  )
}

function TabView({ bloc, loaded }: { bloc: WebBloc | undefined; loaded: boolean }) {
  useEscapeHome(true)
  // Session (ci-dessous, quand le bloc a un Full) pose déjà le geste : pas deux fois.
  useEdgeSwipeHome(!!bloc && !bloc.Full)
  if (!bloc) return <Session bloc={undefined} id="" loaded={loaded} />
  if (bloc.Full) return <Session bloc={bloc} id="" />
  const Card = bloc.Card
  return <main className="home">{Card && <div className="sec"><BlocBoundary name={bloc.title}><Card /></BlocBoundary></div>}</main>
}
