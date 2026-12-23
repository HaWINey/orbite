/**
 * La conversation mise en page (maquettes/lagon.html?v=session, phone.html?v=session|reflexion) :
 * tours de l’utilisateur et de Claude, étapes, diffs, demande de permission (corail) et « Claude réfléchit » (bateau, calme).
 */
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent, type ReactNode, useRef } from 'react'
import { ActButton, Btn, Dot, Icon, Thinking, formatHour, useAct, askWords, dur, outil } from '@orbite/core'
import { MoreChoices } from './MenuBox.tsx'
import { ChoixQuand, EnAttenteListe, useQuand } from './Attente.tsx'
import { matchCommands, QuickBar, useCommands } from './QuickBar.tsx'
import { usePieces, withPieces } from './attach.ts'
import type { AgentInfo, EnAttente, Hunk, Item, LiveState } from '../server/types.ts'
import { previewOf } from '../server/types.ts'
import { Markdown } from '@orbite/core/Markdown.tsx'
import { alwaysLabel, base, rel } from './util.ts'

type Tool = Extract<Item, { kind: 'tool' }>
export type Ctx = { cwd?: string; onPreview: (path: string) => void; working: boolean; agents?: AgentInfo[]; onAgent?: (id: string) => void }

const QUIET = new Set(['Read', 'Grep', 'Glob', 'LS'])

/** Regroupe les éléments en tours : un tour de l’utilisateur, puis tout ce que Claude fait jusqu'au prochain message. */
export function turns(items: Item[]): Array<{ me: boolean; items: Item[] }> {
  const out: Array<{ me: boolean; items: Item[] }> = []
  for (const it of items) {
    const me = it.kind === 'user'
    const last = out.at(-1)
    if (me || !last || last.me) out.push({ me, items: [it] })
    else last.items.push(it)
  }
  return out
}

export function Diff({ tool, ctx }: { tool: Tool; ctx: Ctx }) {
  const [all, setAll] = useState(false)
  const lines: Array<{ c: string; t: string }> = []
  ;(tool.patch ?? []).forEach((h: Hunk, i: number) => {
    if (i > 0) lines.push({ c: 'h', t: `⋯ ligne ${h.newStart}` })
    for (const l of h.lines) lines.push({ c: l.startsWith('+') ? 'a' : l.startsWith('-') ? 'r' : 'c', t: l })
  })
  const shown = all ? lines : lines.slice(0, 40)
  const file = tool.file ?? ''
  return (
    <div className="diff">
      <header>
        <Icon name="file" />
        <span className="file" title={file}>
          {rel(file, ctx.cwd)}
        </span>
        {tool.created && <span className="cl-tag">nouveau</span>}
        <span className="pl">+{tool.added ?? 0}</span>
        {!!tool.removed && <span className="mi">−{tool.removed}</span>}
        {previewOf(file) && (
          <button type="button" className="cl-link" onClick={() => ctx.onPreview(file)}>
            aperçu
          </button>
        )}
      </header>
      {shown.length > 0 && (
        <pre>
          {shown.map((l, i) => (
            <span key={i} className={l.c}>
              {l.t || ' '}
            </span>
          ))}
        </pre>
      )}
      {lines.length > shown.length && (
        <button type="button" className="cl-more" onClick={() => setAll(true)}>
          voir les {lines.length} lignes
        </button>
      )}
    </div>
  )
}

function Mark({ tool, ctx }: { tool: Tool; ctx: Ctx }) {
  if (tool.status === 'ok') return <Icon name="check" />
  if (tool.status === 'denied') return <Icon name="x" className="i cl-bad" />
  if (tool.status === 'error') return <Icon name="alert" className="i cl-bad" />
  return ctx.working ? <Icon name="clock" className="i cl-wait" /> : <Icon name="clock" className="i cl-idle" />
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function Step({ tool, ctx, children }: { tool: Tool; ctx: Ctx; children: ReactNode }) {
  return (
    <div className={`step${tool.status === 'denied' || tool.status === 'error' ? ' bad' : ''}`}>
      <Mark tool={tool} ctx={ctx} />
      <span className="cl-steptx">{children}</span>
      {tool.status === 'denied' && <span className="cl-tag">refusé{tool.byUser ? ' par toi' : ''}</span>}
      {tool.byUser && tool.status === 'ok' && <span className="cl-tag">approuvé par toi</span>}
    </div>
  )
}

function Output({ text }: { text: string }) {
  const n = text.split('\n').length
  return (
    <details className="cl-out">
      <summary>sortie · {n} ligne{n > 1 ? 's' : ''}</summary>
      <pre>{text}</pre>
    </details>
  )
}

export function ToolView({ tool, ctx }: { tool: Tool; ctx: Ctx }) {
  const i = tool.input
  if (tool.patch && tool.file) {
    return (
      <>
        <Diff tool={tool} ctx={ctx} />
        {tool.byUser && <Step tool={tool} ctx={ctx}>{tool.created ? 'Créé' : 'Modifié'} {base(tool.file)}</Step>}
      </>
    )
  }
  if (tool.name === 'Bash') {
    return (
      <>
        <Step tool={tool} ctx={ctx}>
          <code>$ {str(i.command).split('\n')[0]}</code>
          {str(i.description) && <span className="cl-dim"> · {str(i.description)}</span>}
        </Step>
        {tool.output && <Output text={tool.output} />}
      </>
    )
  }
  if (tool.name === 'TodoWrite' && Array.isArray(i.todos)) {
    return (
      <ul className="cl-todo" aria-label="Liste de tâches de Claude">
        {(i.todos as Array<{ content: string; status: string }>).map((t, k) => (
          <li key={k} className={t.status}>
            <span aria-hidden="true">{t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '→' : '○'}</span>
            {t.content}
          </li>
        ))}
      </ul>
    )
  }
  // En arrière-plan, l'outil répond « lancé » tout de suite : la marque suit l'agent, pas l'outil.
  const agent = ctx.agents?.find((a) => a.tool === tool.id)
  if (agent) {
    const vif = agent.state === 'working'
    return (
      <Step tool={{ ...tool, status: vif ? 'pending' : agent.state === 'done' ? 'ok' : 'error' }} ctx={{ ...ctx, working: vif }}>
        Sous-agent :{' '}
        <button type="button" className="cl-link" onClick={() => ctx.onAgent?.(agent.id)}>
          {agent.desc}
        </button>
        {vif && agent.doing && <span className="cl-dim"> · {agent.doing}</span>}
        {agent.state === 'stopped' && <span className="cl-dim"> · arrêté</span>}
      </Step>
    )
  }
  let label: ReactNode
  if (tool.name === 'Agent' || tool.name === 'Task') label = <>Sous-agent : {str(i.description) || str(i.subagent_type)}</>
  else if (tool.name === 'WebFetch') label = <>Lu {str(i.url)}</>
  else if (tool.name === 'WebSearch') label = <>Cherché sur le Web « {str(i.query)} »</>
  else {
    const what = str(i.file_path) || str(i.pattern) || str(i.path) || str(i.url) || str(i.query) || str(i.description)
    label = (
      <>
        {tool.name}
        {what && <span className="cl-dim"> {rel(what, ctx.cwd)}</span>}
      </>
    )
  }
  return (
    <>
      <Step tool={tool} ctx={ctx}>{label}</Step>
      {tool.output && tool.status !== 'ok' && <Output text={tool.output} />}
    </>
  )
}

/** Lectures et recherches d'affilée : une seule ligne « Lu a.ts, b.ts · Cherché « x » ». */
function QuietSteps({ tools, ctx }: { tools: Tool[]; ctx: Ctx }) {
  const read = tools.filter((t) => t.name === 'Read').map((t) => rel(str(t.input.file_path), ctx.cwd))
  const found = tools.filter((t) => t.name !== 'Read').map((t) => `« ${str(t.input.pattern) || str(t.input.path)} »`)
  const pending = tools.some((t) => t.status === 'pending')
  return (
    <div className="step">
      {pending ? <Icon name="clock" className={`i ${ctx.working ? 'cl-wait' : 'cl-idle'}`} /> : <Icon name="check" />}
      <span className="cl-steptx">
        {[read.length ? `Lu ${read.join(', ')}` : '', found.length ? `Cherché ${found.join(', ')}` : ''].filter(Boolean).join(' · ')}
      </span>
    </div>
  )
}

/** Le travail technique d'affilée, replié sur une ligne : la conversation se lit sans lui. Ouvert seulement pendant qu'il se fait. */
function Steps({ tools, open, children }: { tools: Tool[]; open: boolean; children: ReactNode }) {
  if (tools.length < 2 && !tools[0]?.patch) return <>{children}</>
  const files = new Set(tools.filter((t) => t.patch && t.file).map((t) => t.file)).size
  const bad = tools.filter((t) => t.status === 'error' || t.status === 'denied').length
  return (
    <details className="cl-steps" open={open}>
      <summary>
        {tools.length} étape{tools.length > 1 ? 's' : ''}
        {files > 0 && ` · ${files} fichier${files > 1 ? 's' : ''} modifié${files > 1 ? 's' : ''}`}
        {bad > 0 && <span className="cl-nbad"> · {bad} en échec</span>}
      </summary>
      <div className="cl-stepsin">{children}</div>
    </details>
  )
}

/** `live` : Claude travaille encore à ce tour. Sinon, son dernier texte est la réponse, mise en évidence. */
function ClaudeItems({ items, ctx, live }: { items: Item[]; ctx: Ctx; live: boolean }) {
  const out: ReactNode[] = []
  let tools: Tool[] = []
  let steps: ReactNode[] = []
  const flush = (open = false) => {
    if (!steps.length) return
    out.push(
      <Steps key={`e-${tools[0].id}`} tools={tools} open={open}>
        {steps}
      </Steps>,
    )
    tools = []
    steps = []
  }
  const lastTool = items.findLastIndex((x) => x.kind === 'tool')
  const lastText = items.findLastIndex((x) => x.kind === 'text')
  const answer = !live && lastText > lastTool ? lastText : -1
  for (let k = 0; k < items.length; k++) {
    const it = items[k]
    if (it.kind === 'tool' && QUIET.has(it.name) && it.status !== 'error' && it.status !== 'denied') {
      const group: Tool[] = [it]
      while (k + 1 < items.length) {
        const nx = items[k + 1]
        if (nx.kind !== 'tool' || !QUIET.has(nx.name) || nx.status === 'error' || nx.status === 'denied') break
        group.push(nx)
        k++
      }
      tools.push(...group)
      steps.push(<QuietSteps key={it.id} tools={group} ctx={ctx} />)
      continue
    }
    if (it.kind === 'tool') {
      tools.push(it)
      steps.push(<ToolView key={it.id} tool={it} ctx={ctx} />)
      continue
    }
    flush()
    if (it.kind === 'text') {
      out.push(
        <div key={it.id} className={k === answer ? 'cl-answer' : 'cl-say'}>
          <Markdown text={it.text} />
        </div>,
      )
    } else if (it.kind === 'end') {
      out.push(
        <div key={it.id} className="step cl-end">
          <Dot tone="ok" />
          <span className="cl-steptx">Fini en {dur(it.ms)}</span>
        </div>,
      )
    } else if (it.kind === 'event') {
      out.push(
        <div key={it.id} className="step">
          <Dot tone={it.tone === 'bad' ? 'bad' : 'idle'} />
          <span className="cl-steptx">{it.text}</span>
        </div>,
      )
    }
  }
  flush(live)
  return <>{out}</>
}

function Who() {
  return (
    <div className="who" aria-hidden="true">
      <Icon name="spark" />
    </div>
  )
}

export function Turns({ items, ctx }: { items: Item[]; ctx: Ctx }) {
  return (
    <>
      {turns(items).map((t, i, all) => (
        <div key={t.items[0].id} className={t.me ? 'turn me' : 'turn'}>
          {!t.me && <Who />}
          <div className="body">
            {t.me ? (
              <>
                <p>{(t.items[0] as Extract<Item, { kind: 'user' }>).text}</p>
                <time>{formatHour(t.items[0].ts)}</time>
              </>
            ) : (
              <ClaudeItems items={t.items} ctx={ctx} live={ctx.working && i === all.length - 1} />
            )}
          </div>
        </div>
      ))}
    </>
  )
}

/** La demande de permission : le seul endroit corail de la conversation. */
export function AskBox({ session, state, cwd }: { session: string; state: LiveState; cwd?: string }) {
  const p = state.prompt
  if (!p) return null
  const a = askWords(state, cwd)
  const always = alwaysLabel(p)
  const data = (choice: string) => ({ session, choice, key: p.key })
  const extra = p.body.slice(a.what === p.body[0] ? 1 : 0, 4)
  return (
    <div className="ask" role="group" aria-label="Claude attend ta permission">
      <div className="q">
        <b>{a.title}</b>
        <span>
          {a.verb && a.what ? (
            <>
              Claude veut {a.verb} <code>{a.what}</code>
              {a.where ? ` dans ${a.where}` : ''}.
            </>
          ) : (
            p.question
          )}
          {extra.map((l, i) => (
            <span key={i} className="cl-askl">
              {l}
            </span>
          ))}
        </span>
      </div>
      <div className="btns">
        <ActButton primary icon="check" topic="claude" action="answer" data={data('yes')}>
          Approuver
        </ActButton>
        {always && (
          <ActButton ghost topic="claude" action="answer" data={data('always')}>
            {always}
          </ActButton>
        )}
        <MoreChoices session={session} state={state} />
        <ActButton ghost topic="claude" action="answer" data={data('no')}>
          Refuser
        </ActButton>
      </div>
    </div>
  )
}

/** Secondes écoulées dans l'état courant, qui avancent toutes seules entre deux messages. */
export function useElapsed(state: LiveState | undefined): number {
  const got = useMemo(() => ({ at: Date.now(), secs: state?.secs ?? Math.max(0, Math.round((Date.now() - (state?.since ?? Date.now())) / 1000)) }), [state])
  const [, tick] = useState(0)
  useEffect(() => {
    if (state?.kind !== 'working') return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [state?.kind])
  return got.secs + Math.floor((Date.now() - got.at) / 1000)
}

/** « Claude réfléchit » : le bateau, la durée, l'étape, Interrompre (Échap). Jamais corail. */
export function ThinkBox({ session, state }: { session: string; state: LiveState }) {
  const act = useAct()
  const secs = useElapsed(state)
  const [err, setErr] = useState<string | null>(null)
  const step = [state.verb, state.tool ? `${state.tool.name === 'Bash' ? '' : state.tool.name + ' '}${state.tool.summary}`.trim() : ''].filter(Boolean).join(' · ')
  return (
    <>
      <div className="think" role="status">
        <Thinking />
        <div className="tx">
          <b>
            Claude réfléchit… <span>{dur(secs * 1000)}</span>
          </b>
          <span>{step || 'Au travail dans la session'}</span>
        </div>
        <Btn
          ghost
          onClick={() => act('claude', 'interrupt', { session }).then(() => setErr(null), (e: Error) => setErr(e.message))}
        >
          Interrompre <kbd>Échap</kbd>
        </Btn>
      </div>
      {err && (
        <span role="alert" className="acterr">
          {err}
        </span>
      )}
    </>
  )
}

/** Le texte que Claude écrit en ce moment, tel qu'il est à l'écran (le journal ne l'a qu'une fois fini). */
export function LiveText({ lines }: { lines?: string[] }) {
  if (!lines?.length) return null
  return (
    <pre className="cl-live" aria-label="À l’écran en ce moment">
      {lines.slice(-6).join('\n')}
    </pre>
  )
}

/** « Écris à Claude… » : Entrée envoie, Maj+Entrée va à la ligne. Photos, vidéos et documents : bouton, coller ou déposer. */
type ComposerProps = { session: string; state?: LiveState; mode?: string; attente?: EnAttente[]; /** Sous-agents au travail. */ agents?: number }
export function Composer({ session, state, mode, attente = [], agents = 0 }: ComposerProps) {
  const act = useAct()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const { pieces, add, addServeur, remove, clear } = usePieces(session)
  const [plus, setPlus] = useState(false)
  const [serveur, setServeur] = useState(false)
  const Joindre = outil('JoindreFichiers')
  const Micro = outil('Micro')
  const cmds = matchCommands(useCommands(session, text.startsWith('/')), text)
  const asking = state?.kind === 'permission' || state?.kind === 'menu'
  const absent = !state || state.kind === 'absent'
  // Occupé : l’utilisateur choisit si Claude lit son message en plein travail ou une fois fini.
  const occupe = state?.kind === 'working' || (state?.kind === 'idle' && (agents > 0 || attente.some((m) => m.ou === 'fini' && !m.bloque)))
  const [quand, setQuand] = useQuand()
  const loading = pieces.some((p) => !p.path && !p.error)
  const ready = (!!text.trim() || pieces.some((p) => p.path)) && !busy && !asking && !absent && !loading

  // On peut déposer n'importe où dans la page de la session.
  useEffect(() => {
    if (absent) return
    let depth = 0
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => has(e) && (depth++, setOver(true))
    const leave = (e: DragEvent) => has(e) && --depth <= 0 && ((depth = 0), setOver(false))
    const move = (e: DragEvent) => has(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      if (!has(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      add(e.dataTransfer!.files)
    }
    const ev = [['dragenter', enter], ['dragleave', leave], ['dragover', move], ['drop', drop]] as const
    for (const [n, f] of ev) document.addEventListener(n, f as EventListener)
    return () => {
      for (const [n, f] of ev) document.removeEventListener(n, f as EventListener)
    }
  }, [absent, add])

  // Le petit menu du « + » : Échap ou un toucher ailleurs le ferme (Échap n'interrompt pas Claude).
  useEffect(() => {
    if (!plus) return
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setPlus(false)
    }
    const down = (e: Event) => !(e.target as HTMLElement).closest?.('.cl-plus') && setPlus(false)
    addEventListener('keydown', key, true)
    addEventListener('pointerdown', down)
    return () => {
      removeEventListener('keydown', key, true)
      removeEventListener('pointerdown', down)
    }
  }, [plus])

  const insert = (t: string) => {
    setText(t)
    box.current?.focus()
  }
  /** Un message repris de la liste revient dans la boîte, sans effacer ce qui y est commencé. */
  const reprendre = (t: string) => {
    setText((d) => (d.trim() ? `${d}\n${t}` : t))
    box.current?.focus()
  }
  /** Ce que l’utilisateur a dit s'ajoute à la fin : il relit, puis envoie. */
  const dicter = (t: string) => setText((d) => (d.trim() ? `${d.trimEnd()} ${t}` : t))
  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!ready) return
    setBusy(true)
    setErr(null)
    try {
      await act('claude', 'send', { session, text: withPieces(text.trim(), pieces), ...(occupe && quand === 'fini' && { quand }) })
      setText('')
      clear()
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x))
    } finally {
      setBusy(false)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab' && !e.shiftKey && cmds.length) {
      e.preventDefault()
      return insert(`/${cmds[0].name} `)
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }
  const ph = asking ? 'Réponds d’abord à la demande ci-dessus' : state?.kind === 'working' ? quand === 'fini' ? 'Écris la suite…' : 'Écris, Claude continue…' : 'Écris à Claude…'
  return (
    <>
      {serveur && Joindre && <Joindre onChoix={addServeur} onFermer={() => setServeur(false)} />}
      {over && <div className="cl-drop">Dépose tes photos, vidéos ou documents ici</div>}
      <QuickBar session={session} state={state} mode={mode} onInsert={insert} />
      <EnAttenteListe session={session} attente={attente} state={state} onReprendre={reprendre} />
      <form className="composer cl-composer" onSubmit={send}>
        {occupe && <ChoixQuand quand={quand} onQuand={setQuand} />}
        {cmds.length > 0 && (
          <div className="cl-sugg" role="listbox" aria-label="Commandes">
            {cmds.map((c) => (
              <button key={c.name} type="button" role="option" aria-selected={false} onClick={() => insert(`/${c.name} `)}>
                <b>/{c.name}</b> <span>{c.desc}</span>
              </button>
            ))}
          </div>
        )}
        {pieces.length > 0 && (
          <div className="cl-pieces">
            {pieces.map((p) => (
              <span key={p.id} className={p.error ? 'bad' : undefined}>
                <Icon name="file" />
                {p.name}
                {p.error ? ` : ${p.error}` : p.path ? '' : ` ${p.pct} %`}
                <button type="button" aria-label={`Retirer ${p.name}`} onClick={() => remove(p.id)}>
                  <Icon name="x" />
                </button>
              </span>
            ))}
          </div>
        )}
        <input ref={pick} type="file" multiple hidden aria-label="Joindre des fichiers" onChange={(e) => (add([...(e.target.files ?? [])]), (e.target.value = ''))} />
        <div className="cl-plus">
          <button type="button" className="cl-send" aria-label="Joindre une photo, une vidéo ou un document" aria-haspopup="menu" aria-expanded={plus} disabled={absent} onClick={() => setPlus(!plus)}>
            <Icon name="plus" />
          </button>
          {plus && (
            <div role="menu" aria-label="Joindre" className="cl-menu">
              <button type="button" role="menuitem" onClick={() => (setPlus(false), pick.current?.click())}>
                <Icon name="image" />
                De cet appareil
              </button>
              {Joindre && (
                <button type="button" role="menuitem" onClick={() => (setPlus(false), setServeur(true))}>
                  <Icon name="folder" />
                  Du NAS ou du serveur
                </button>
              )}
            </div>
          )}
        </div>
        <textarea
          ref={box}
          aria-label="Message à Claude"
          rows={Math.min(8, Math.max(1, text.split('\n').length))}
          value={text}
          placeholder={ph}
          disabled={asking || absent}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={(e) => {
            const f = [...e.clipboardData.files]
            if (!f.length) return
            e.preventDefault()
            add(f)
          }}
        />
        {err && (
          <span role="alert" className="acterr">
            {err}
          </span>
        )}
        {Micro && <Micro className="cl-send" disabled={asking || absent} onTexte={dicter} />}
        <button type="submit" className="cl-send" aria-label="Envoyer" disabled={!ready}>
          <Icon name="send" />
        </button>
        <kbd className="cl-enter">↵</kbd>
      </form>
    </>
  )
}
