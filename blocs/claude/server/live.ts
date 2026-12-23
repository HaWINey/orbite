/**
 * Une session Claude suivie en direct : l'écran tmux (temps réel, état) + le journal .jsonl (mise en page riche).
 * L'écran est sondé lentement tant que personne ne regarde (pour « À toi » et les notifications), et vite
 * (~8 fois par seconde) quand une page est ouverte sur la session.
 */
import { EventEmitter } from 'node:events'
import { Agents } from './agents.ts'
import { Conversation, JsonlTail, summarize } from './journal.ts'
import { parseScreen } from './screen.ts'
import type { ClaudePane, Tmux } from '../../../server/src/partage/claude.ts'
import { newer } from './update.ts'
import type { AgentInfo, EnAttente, FileChange, Item, LiveState, SessionMeta, SessionSummary } from './types.ts'

export type LiveOptions = { history: number; maxItems: number; /** Entre deux lectures des sous-agents (1 s). */ agentsMs?: number }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export class LiveSession extends EventEmitter {
  readonly id: string
  pane: ClaudePane
  conv: Conversation
  state: LiveState = { kind: 'idle', since: Date.now() }
  screen = ''
  private tail: JsonlTail | null = null
  private journalReady: Promise<void> | null = null
  private files: FileChange[] = []
  private metaSent: SessionMeta | null = null
  /** Pages ouvertes sur cette session ; terminal brut demandé. */
  viewers = 0
  termViewers = 0
  /** Sous-agents : la liste envoyée, et ceux que des pages regardent (id → nombre de pages). */
  private agents: Agents | null = null
  private agentList: AgentInfo[] = []
  private agentsAt = 0
  /** Messages gardés par Orbite (posés par index.ts), et la liste complète envoyée aux pages. */
  private gardes: EnAttente[] = []
  private attenteSent: EnAttente[] = []
  readonly agentViewers = new Map<string, number>()
  /** Version de Claude Code installée sur le serveur (mise à jour à chaque scan). */
  installed?: string
  /** Le titre revu en cours de route (titre.ts) ; sinon celui de Claude Code. */
  private titre?: string
  private busy = false

  constructor(
    pane: ClaudePane,
    private tmux: Tmux,
    private opts: LiveOptions,
  ) {
    super()
    this.setMaxListeners(50)
    this.id = pane.session
    this.pane = pane
    this.conv = new Conversation({ max: opts.maxItems })
  }

  meta(): SessionMeta {
    const m = this.conv.meta
    return {
      id: this.id,
      pane: this.pane.pane,
      cwd: this.pane.cwd,
      branch: m.branch,
      model: m.model,
      title: this.titre ?? m.title ?? this.pane.name,
      mode: m.mode,
      startedAt: this.pane.startedAt ?? this.pane.created,
      journal: this.pane.journal,
      version: this.pane.version,
      update: newer(this.installed, this.pane.version) ? this.installed : undefined,
    }
  }

  /** Nouvelle info du volet (scan). Si la conversation change (/clear, /resume), on repart à neuf. */
  update(pane: ClaudePane, installed?: string) {
    const changed = pane.journal !== this.pane.journal
    const before = this.meta()
    this.pane = pane
    this.installed = installed
    const after = this.meta()
    if (before.version !== after.version || before.update !== after.update) this.emit('meta', after)
    if (changed) {
      this.tail = null
      this.journalReady = null
      this.conv = new Conversation({ max: this.opts.maxItems })
      this.files = []
      this.agents = null
      this.agentList = []
      this.emit('reset')
    }
  }

  nomme(titre: string | undefined) {
    if (titre === this.titre) return
    this.titre = titre
    this.emit('meta', this.meta())
  }

  /** Ce que Claude n'a pas encore lu : d'abord sa propre file, puis ce qu'Orbite garde pour la fin. */
  attente(): EnAttente[] {
    return [...this.conv.enFile().map((f) => ({ ...f, ou: 'file' as const })), ...this.gardes]
  }

  garde(l: EnAttente[]) {
    this.gardes = l
    this.ditAttente()
  }

  private ditAttente() {
    const l = this.attente()
    if (same(l, this.attenteSent)) return
    this.attenteSent = l
    this.emit('attente', l)
  }

  /** Lit ce que le journal a de nouveau ; émet les éléments changés. */
  async readJournal(): Promise<void> {
    if (!this.pane.journal) return
    if (!this.journalReady) {
      const t = new JsonlTail(this.pane.journal)
      this.journalReady = t.init(this.opts.history).then((entries) => {
        for (const e of entries) this.conv.add(e)
        this.conv.drain()
        this.tail = t
        this.files = this.conv.files()
        this.emit('reset')
      })
    }
    await this.journalReady
    if (!this.tail) return
    const entries = await this.tail.poll()
    if (!entries.length) return
    for (const e of entries) this.conv.add(e)
    const items = this.conv.drain()
    if (items.length) this.emit('items', items)
    this.ditAttente()
    const files = this.conv.files()
    if (!same(files, this.files)) {
      this.files = files
      this.emit('files', files)
    }
    const meta = this.meta()
    if (!same(meta, this.metaSent)) {
      this.metaSent = meta
      this.emit('meta', meta)
    }
  }

  /** Les sous-agents, au plus une fois par seconde. */
  private async readAgents(now = Date.now()): Promise<void> {
    if (!this.pane.journal || now - this.agentsAt < (this.opts.agentsMs ?? 1000)) return
    this.agentsAt = now
    const a = (this.agents ??= new Agents(this.pane.journal, this.opts))
    const news = await a.refresh({ since: this.pane.startedAt ?? 0, ends: this.conv.agentEnds, ouverts: new Set(this.agentViewers.keys()) })
    if (a !== this.agents) return
    for (const [id, items] of news) this.emit('agent', id, items)
    const list = a.list()
    if (!same(list, this.agentList)) {
      this.agentList = list
      this.emit('agents', list)
    }
  }

  /** Combien de sous-agents travaillent en ce moment. */
  agentsWorking(): number {
    return this.agents?.working() ?? 0
  }

  async agentItems(id: string): Promise<Item[] | null> {
    return (await this.agents?.items(id)) ?? null
  }

  fileList(): FileChange[] {
    return this.files
  }

  /** Capture l'écran, recalcule l'état ; émet 'state' (et 'screen' si un terminal brut regarde). */
  async readScreen(): Promise<void> {
    const text = await this.tmux.capture(this.pane.pane)
    if (text === null) return
    if (this.termViewers > 0) {
      const full = await this.tmux.capture(this.pane.pane, 300)
      if (full !== null && full !== this.screen) {
        this.screen = full
        this.emit('screen', full)
      }
    }
    this.apply(text)
  }

  apply(text: string, now = Date.now()) {
    const s = parseScreen(text)
    const prev = this.state
    const pending = this.conv.pendingTool()
    const continues = s.kind === prev.kind && (s.kind !== 'permission' || s.prompt?.key === prev.prompt?.key)
    const next: LiveState = { kind: s.kind, since: continues ? prev.since : now }
    if (s.verb) next.verb = s.verb
    if (s.secs !== undefined) next.secs = s.secs
    if (s.prompt) next.prompt = s.prompt
    if (s.menu) next.menu = s.menu
    if (pending && s.kind !== 'idle' && s.kind !== 'menu') next.tool = { name: pending.name, summary: pending.summary }
    if (s.live?.length) next.live = s.live
    if (!same(next, prev)) {
      this.state = next
      this.emit('state', next, prev)
    }
  }

  absent() {
    const prev = this.state
    this.state = { kind: 'absent', since: Date.now() }
    this.emit('state', this.state, prev)
  }

  /** Un tour complet (écran + journal), sans chevauchement. */
  async refresh(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await this.readJournal()
      await this.readAgents()
      await this.readScreen()
    } finally {
      this.busy = false
    }
  }

  summary(): SessionSummary {
    const lines = this.conv.items
      .filter((i) => i.kind !== 'end')
      .slice(-3)
      .map(summarize)
      .filter(Boolean)
    const ask = askText(this.state)
    if (this.state.kind === 'permission' && ask) lines.push(`? ${ask}`)
    else if (this.state.kind === 'working' && !lines.length && this.state.live?.length) lines.push(...this.state.live.slice(-2))
    const m = this.meta()
    return { id: this.id, cwd: this.pane.cwd, title: m.title, startedAt: m.startedAt, state: this.state, ...(m.update && { update: m.update }), ...(this.agentsWorking() && { agents: this.agentsWorking() }), lines: lines.slice(-3) }
  }

  hello(): { meta: SessionMeta; items: Item[]; state: LiveState; files: FileChange[]; agents: AgentInfo[]; attente: EnAttente[] } {
    return { meta: this.meta(), items: this.conv.items, state: this.state, files: this.files, agents: this.agentList, attente: this.attente() }
  }
}

/** La demande, en clair : « exécuter npm test », « modifier LeadForm.tsx ». */
export function askText(state: LiveState): string {
  const p = state.prompt
  const tool = state.tool
  const first = p?.body[0]
  if (/bash|command/i.test(p?.title ?? '') || tool?.name === 'Bash') {
    const cmd = first ?? tool?.summary
    return cmd ? `exécuter ${cmd}` : 'exécuter une commande'
  }
  if (/edit/i.test(p?.title ?? '') || /make this edit/i.test(p?.question ?? '')) return `modifier ${fileOf(p?.question) ?? tool?.summary ?? first ?? 'un fichier'}`
  if (/create|write/i.test((p?.title ?? '') + (p?.question ?? ''))) return `créer ${fileOf(p?.question) ?? tool?.summary ?? first ?? 'un fichier'}`
  if (tool) return `utiliser ${tool.name}${tool.summary ? ' (' + tool.summary + ')' : ''}`
  return p?.title || p?.question || ''
}

function fileOf(q?: string): string | undefined {
  return q ? /(?:edit to|create|overwrite)\s+(.+?)\?/i.exec(q)?.[1] : undefined
}
