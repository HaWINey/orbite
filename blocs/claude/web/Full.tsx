/**
 * La session Claude en pleine page : Conversation / Terminal brut / Fichiers, une colonne fine d'infos,
 * et le panneau d'aperçu (images, PDF, HTML) qui s'ouvre quand Claude crée ou modifie un tel fichier.
 */
import { useEffect, useRef, useState } from 'react'
import { ActButton, Btn, EmptyState, Icon, Row, SessionStatus, formatHour, useAct, useTopic, stateText, outil } from '@orbite/core'
import type { DocFile, FileChange, LiveState } from '../server/types.ts'
import { previewOf } from '../server/types.ts'
import { AskBox, Composer, Diff, LiveText, ThinkBox, Turns } from './Conversation.tsx'
import { DocStrip, downloadUrl, size, useDocs } from './Docs.tsx'
import { MenuBox } from './MenuBox.tsx'
import { useLive, type LiveView } from './live.ts'
import { AgentsBox, AgentsInfo, PanneauAgent, travaillent } from './Agents.tsx'
import { base, rel, useStickToBottom } from './util.ts'

type Tab = 'convo' | 'term' | 'files'

export function fileUrl(session: string, path: string, v?: number) {
  return `/api/b/claude/file?session=${encodeURIComponent(session)}&path=${encodeURIComponent(path)}${v ? `&v=${Math.round(v)}` : ''}`
}

function Pill({ state, agents }: { state?: LiveState; agents: number }) {
  if (!state) return null
  const needs = state.kind === 'permission' || state.kind === 'menu'
  return (
    <span className={needs ? 'pill' : 'pill calm'}>
      {needs && <span className="dot flag cl-pdot" />}
      {needs ? 'attend ta réponse' : stateText(state, undefined, agents).toLowerCase()}
    </span>
  )
}

/** Une version plus récente de Claude Code est installée : la session doit redémarrer pour voir les nouveaux modèles. */
function UpdateBar({ id, live }: { id: string; live: LiveView }) {
  const to = live.meta?.update
  if (!to || live.status === 'absent') return null
  return (
    <div className="cl-update" role="status">
      <span>
        Claude Code {to} est prêt (ici : {live.meta?.version}). La conversation reprendra où elle est.
      </span>
      {live.state?.kind === 'idle' && (
        <ActButton primary topic="claude" action="restart" data={{ session: id }}>
          Redémarrer
        </ActButton>
      )}
    </div>
  )
}

type Choix = { agent: string | null; onAgent: (id: string) => void }

function Conversation({ id, live, docs, onPreview, agent, onAgent }: { id: string; live: LiveView; docs: DocFile[]; onPreview: (p: string) => void } & Choix) {
  const st = live.state
  const ref = useStickToBottom([live.items, st, live.agents])
  const cwd = live.meta?.cwd
  const ctx = { cwd, onPreview, working: st?.kind === 'working', agents: live.agents, onAgent }
  return (
    <div className="convo-wrap">
      <div className="convo" ref={ref}>
        {live.status === 'absent' && <EmptyState icon="alert">Cette session Claude n'est pas ouverte en ce moment.</EmptyState>}
        {live.status !== 'absent' && !live.items.length && live.meta && (
          <EmptyState icon="spark">{live.meta.journal ? 'Pas encore de conversation dans cette session.' : 'Aucune conversation trouvée pour cette session.'}</EmptyState>
        )}
        {live.status === 'connecting' && !live.meta && <EmptyState icon="clock">Connexion à la session…</EmptyState>}
        <Turns items={live.items} ctx={ctx} />
        {st?.kind === 'menu' && <MenuBox session={id} state={st} />}
        {st?.kind === 'idle' && <DocStrip session={id} docs={docs} projet={cwd} />}
        {st?.kind === 'permission' && (
          <div className="turn">
            <div className="who" aria-hidden="true">
              <Icon name="spark" />
            </div>
            <div className="body">
              <AskBox session={id} state={st} cwd={cwd} />
            </div>
          </div>
        )}
        {st?.kind === 'working' && (
          <div className="turn">
            <div className="who" aria-hidden="true">
              <Icon name="spark" />
            </div>
            <div className="body">
              <ThinkBox session={id} state={st} />
              <LiveText lines={st.live} />
              <p className="cl-hint">Tu peux fermer la page : la session continue sur le serveur. Orbite t'avertira si Claude a besoin de toi.</p>
            </div>
          </div>
        )}
        {live.status !== 'absent' && <AgentsBox agents={live.agents} repos={st?.kind === 'idle'} ouvert={agent} onAgent={onAgent} />}
      </div>
      <UpdateBar id={id} live={live} />
      <Composer session={id} state={st} mode={live.meta?.mode} attente={live.attente} agents={travaillent(live.agents).length} />
    </div>
  )
}

const KEYS: Array<[string, string, string]> = [
  ['Escape', 'Échap', 'Échap'],
  ['Up', '↑', 'Flèche du haut'],
  ['Down', '↓', 'Flèche du bas'],
  ['Tab', 'Tab', 'Tabulation'],
  ['BTab', '⇧Tab', 'Maj+Tab (change de mode)'],
  ['Enter', '↵', 'Entrée'],
]

function Terminal({ id, live }: { id: string; live: LiveView }) {
  const act = useAct()
  const ref = useStickToBottom(live.screen)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="convo-wrap">
      <div className="cl-termwrap" ref={ref}>
        <pre className="cl-term" data-keep-esc aria-label="Écran de la session" tabIndex={0}>
          {live.screen ?? 'Lecture de l’écran…'}
        </pre>
      </div>
      <div className="cl-keys" role="toolbar" aria-label="Touches">
        {KEYS.map(([k, label, aria]) => (
          <button
            key={k}
            type="button"
            aria-label={aria}
            onClick={() => act('claude', 'keys', { session: id, keys: [k] }).then(() => setErr(null), (e: Error) => setErr(e.message))}
          >
            {label}
          </button>
        ))}
        {err && (
          <span role="alert" className="acterr">
            {err}
          </span>
        )}
      </div>
      {live.state?.kind === 'menu' && <MenuBox session={id} state={live.state} />}
      {live.state?.kind === 'permission' && <AskBox session={id} state={live.state} cwd={live.meta?.cwd} />}
      <UpdateBar id={id} live={live} />
      <Composer session={id} state={live.state} mode={live.meta?.mode} attente={live.attente} agents={travaillent(live.agents).length} />
    </div>
  )
}

function fileSub(f: FileChange) {
  return `${f.created ? 'créé' : 'modifié'} · +${f.added}${f.removed ? ` −${f.removed}` : ''} · ${formatHour(f.ts)}`
}

function Files({ id, live, docs, onPreview }: { id: string; live: LiveView; docs: DocFile[]; onPreview: (p: string) => void }) {
  const cwd = live.meta?.cwd
  const Ranger = outil('RangerDocument')
  const [compare, setCompare] = useState<string | null>(null)
  const changed = new Map(live.files.map((f) => [f.path, f]))
  if (!docs.length) {
    return (
      <div className="cl-files">
        <EmptyState icon="file">Claude n'a encore fait aucun fichier dans cette conversation.</EmptyState>
      </div>
    )
  }
  return (
    <div className="cl-files rows">
      {docs.map((d) => {
        const f = changed.get(d.path)
        const diffs = f ? live.items.flatMap((i) => (i.kind === 'tool' && i.file === d.path && i.patch?.length ? [i] : [])) : []
        return (
          <div key={d.path} className="cl-frow">
            <Row
              icon="file"
              title={rel(d.path, cwd)}
              sub={`${d.size ? size(d.size) + ' · ' : ''}${f ? fileSub(f) : formatHour(d.mtime)}`}
              onClick={previewOf(d.path) && (!cwd || d.path.startsWith(cwd + '/')) ? () => onPreview(d.path) : undefined}
            />
            {diffs.length > 0 && (
              <Btn ghost aria-expanded={compare === d.path} onClick={() => setCompare(compare === d.path ? null : d.path)}>
                Avant / après
              </Btn>
            )}
            {Ranger && <Ranger session={id} path={d.path} projet={cwd} />}
            <a className="btn ghost" href={downloadUrl(id, d.path)} download={d.name} aria-label={`Télécharger ${d.name}`}>
              Télécharger
            </a>
            {compare === d.path && (
              <div className="cl-compare">
                {diffs.map((t) => (
                  <Diff key={t.id} tool={t} ctx={{ cwd, onPreview, working: false }} />
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Info({ live, onPreview, onAgent }: { live: LiveView; onPreview: (p: string) => void; onAgent: (id: string) => void }) {
  const m = live.meta
  const cwd = m?.cwd
  return (
    <aside className="sinfo">
      <div>
        <h4>Session</h4>
        <div className="kv">
          <span>Dossier</span>
          <span>{cwd ?? '…'}</span>
          {m?.branch && (
            <>
              <span>Branche</span>
              <span>{m.branch}</span>
            </>
          )}
          {m?.startedAt && (
            <>
              <span>Ouverte</span>
              <span>{formatHour(m.startedAt)}</span>
            </>
          )}
          <span>Modèle</span>
          <span>{m?.model ? m.model.replace(/^claude-/, '') : 'Claude Code'}</span>
          {m?.version && (
            <>
              <span>Version</span>
              <span>{m.version}</span>
            </>
          )}
          {m?.mode && (
            <>
              <span>Mode</span>
              <span>{m.mode}</span>
            </>
          )}
        </div>
      </div>
      {m?.title && (
        <div>
          <h4>Sujet</h4>
          <p className="cl-topic">{m.title}</p>
        </div>
      )}
      <AgentsInfo agents={live.agents} onAgent={onAgent} />
      <div>
        <h4>Fichiers modifiés</h4>
        {live.files.length ? (
          <ul className="files">
            {live.files.slice(0, 12).map((f) => (
              <li key={f.path}>
                {previewOf(f.path) ? (
                  <button type="button" className="cl-link" title={f.path} onClick={() => onPreview(f.path)}>
                    {rel(f.path, cwd)}
                  </button>
                ) : (
                  <span title={f.path}>{rel(f.path, cwd)}</span>
                )}
                <span className="pl">
                  +{f.added}
                  {f.removed ? ` −${f.removed}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="cl-dim">Aucun pour l'instant.</p>
        )}
      </div>
    </aside>
  )
}

function TextPreview({ src }: { src: string }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let off = false
    fetch(src)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => !off && setText(t), () => !off && setText('Impossible de lire ce fichier.'))
    return () => {
      off = true
    }
  }, [src])
  return <pre className="cl-ptext">{text ?? '…'}</pre>
}

export function Preview({ session, path, v, onClose }: { session: string; path: string; v?: number; onClose: () => void }) {
  const kind = previewOf(path)?.kind
  const src = fileUrl(session, path, v)
  return (
    <aside className="cl-preview" aria-label={`Aperçu de ${base(path)}`}>
      <header>
        <Icon name="file" />
        <b title={path}>{base(path)}</b>
        <a href={src} target="_blank" rel="noopener noreferrer">
          ouvrir
        </a>
        <Btn ghost icon="x" aria-label="Fermer l’aperçu" onClick={onClose} />
      </header>
      <div className="cl-pbody">
        {kind === 'image' && <img src={src} alt={base(path)} />}
        {kind === 'pdf' && <iframe src={src} title={base(path)} />}
        {kind === 'html' && <iframe src={src} title={base(path)} sandbox="allow-scripts" referrerPolicy="no-referrer" />}
        {kind === 'text' && <TextPreview src={src} />}
      </div>
    </aside>
  )
}

/** Échap pendant que Claude travaille : Interrompre (avant le retour à la Maison du cœur). */
function useEscInterrupt(id: string, state?: LiveState) {
  const act = useAct()
  const working = state?.kind === 'working'
  useEffect(() => {
    if (!working) return
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('[data-keep-esc]') || t?.closest?.('.palette')) return
      e.preventDefault()
      void act('claude', 'interrupt', { session: id }).catch(() => {})
    }
    document.addEventListener('keydown', f, true)
    return () => document.removeEventListener('keydown', f, true)
  }, [working, id, act])
}

/** La colonne « Session » : montrée ou cachée, au choix de l’utilisateur, gardé sur cet appareil. */
const CLE_INFOS = 'orbite:claude:infos'
function useInfos(): [boolean, () => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(CLE_INFOS) !== 'non'
    } catch {
      return true
    }
  })
  const flip = () => {
    setOn(!on)
    try {
      localStorage.setItem(CLE_INFOS, on ? 'non' : 'oui')
    } catch {
      // stockage refusé : le choix vaut pour cette page seulement
    }
  }
  return [on, flip]
}

/** Les notes de l’utilisateur à côté de la conversation. */
function PanneauNotes({ id, onClose }: { id: string; onClose: () => void }) {
  const Notes = outil('NotesProjet')
  if (!Notes) return null
  return (
    <aside className="cl-preview" aria-label="Notes">
      <header>
        <Icon name="note" />
        <b>Notes</b>
        <Btn ghost icon="x" aria-label="Fermer les notes" onClick={onClose} />
      </header>
      <Notes key={id} session={id} />
    </aside>
  )
}

export function Full({ id }: { id: string }) {
  // Le bouton n'existe que si le bloc notes est là et allumé.
  const avecNotes = useTopic('notes:liste') !== undefined && !!outil('NotesProjet')
  const [veutNotes, setNotes] = useState(false)
  const notes = avecNotes && veutNotes
  const [infos, flipInfos] = useInfos()
  const [tab, setTab] = useState<Tab>('convo')
  const [agent, setAgent] = useState<string | null>(null)
  const live = useLive(id, tab === 'term', agent)
  const [preview, setPreview] = useState<{ path: string; v?: number } | null>(null)
  useEscInterrupt(id, live.state)
  // Relue quand un fichier change et quand Claude s'arrête (pas à chaque mot).
  const found = useDocs(id, `${live.status}·${live.files[0]?.ts ?? 0}·${live.state?.kind === 'idle' ? live.items.length : 'x'}`)
  const docs = found.length ? found : live.files.map((f) => ({ path: f.path, name: base(f.path), size: 0, mtime: f.ts }))

  // Quand Claude crée ou modifie une image, un PDF ou une page HTML, l'aperçu s'ouvre de lui-même.
  const seen = useRef<number | null>(null)
  const occupe = useRef(false)
  occupe.current = notes || !!agent
  useEffect(() => {
    if (live.status !== 'online') return
    const newest = live.files[0]
    if (seen.current === null) {
      seen.current = newest?.ts ?? 0
      return
    }
    if (newest && newest.ts > seen.current) {
      seen.current = newest.ts
      const k = previewOf(newest.path)?.kind
      // Jamais par-dessus une note ouverte (l’utilisateur est peut-être en train d'écrire) ni un agent qu'il regarde.
      if (!occupe.current && (k === 'image' || k === 'pdf' || k === 'html')) setPreview({ path: newest.path, v: newest.ts })
    }
  }, [live.files, live.status])
  useEffect(() => {
    seen.current = null
    setPreview(null)
    setAgent(null)
  }, [id])

  const voirAgent = (a: string) => {
    setPreview(null)
    setAgent(a === agent && !preview ? null : a)
  }
  const open = (path: string) => setPreview({ path, v: live.files.find((f) => f.path === path)?.ts })
  return (
    <div className={`cl-full${preview || agent || notes ? ' with-preview' : infos ? '' : ' sans-infos'}`}>
      <div className="tabs cl-tabs" role="tablist" aria-label="Vues de la session">
        <button type="button" className="tab" role="tab" aria-selected={tab === 'convo'} onClick={() => setTab('convo')}>
          <Icon name="spark" />
          Conversation
        </button>
        <button type="button" className="tab" role="tab" aria-selected={tab === 'term'} onClick={() => setTab('term')}>
          <Icon name="term" />
          Terminal
        </button>
        <button type="button" className="tab" role="tab" aria-selected={tab === 'files'} onClick={() => setTab('files')}>
          <Icon name="file" />
          Fichiers {docs.length > 0 && <span className="ct">{docs.length}</span>}
        </button>
        {avecNotes && (
          <button
            type="button"
            className="tab"
            aria-expanded={notes && !preview && !agent}
            onClick={() => {
              setNotes(preview || agent ? true : !notes)
              setPreview(null)
              setAgent(null)
            }}
          >
            <Icon name="note" />
            Notes
          </button>
        )}
        {live.status === 'reconnecting' && <span className="cl-pill cl-dim">reconnexion…</span>}
        {!preview && !agent && !notes && (
          <button type="button" className="cl-infos" aria-expanded={infos} onClick={flipInfos}>
            {infos ? 'Cacher les infos' : 'Voir les infos'}
          </button>
        )}
        {/* La pastille d'état va dans la barre de session du cœur (maquette lagon.html?v=session). */}
        <SessionStatus>
          <Pill state={live.state} agents={travaillent(live.agents).length} />
        </SessionStatus>
      </div>
      <div className="sbody cl-body">
        {tab === 'convo' && <Conversation id={id} live={live} docs={docs} onPreview={open} agent={agent} onAgent={voirAgent} />}
        {tab === 'term' && <Terminal id={id} live={live} />}
        {tab === 'files' && <Files id={id} live={live} docs={docs} onPreview={open} />}
        {preview ? <Preview session={id} path={preview.path} v={preview.v} onClose={() => setPreview(null)} /> : agent ? (
          <PanneauAgent
            key={agent}
            agent={live.agents.find((a) => a.id === agent)}
            items={live.agent?.id === agent ? live.agent.items : undefined}
            ctx={{ cwd: live.meta?.cwd, onPreview: open, working: false, agents: live.agents, onAgent: voirAgent }}
            onClose={() => setAgent(null)}
          />
        ) : notes ? <PanneauNotes id={id} onClose={() => setNotes(false)} /> : infos && <Info live={live} onPreview={open} onAgent={voirAgent} />}
      </div>
    </div>
  )
}
