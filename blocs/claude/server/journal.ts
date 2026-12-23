/**
 * Le journal .jsonl que Claude Code écrit déjà (~/.claude/projects/<cwd>/<sessionId>.jsonl), lu en lecture seule.
 * Format observé (Claude Code v2.1.353, essai du Plan 1) : une ligne = un objet ; chaque bloc assistant
 * (thinking, text, tool_use) arrive une seule fois, une fois fini ; les résultats d'outils arrivent dans des
 * lignes `user` (tool_result + toolUseResult). On ignore tout type inconnu : le format change d'une version à l'autre.
 */
import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { FileChange, Hunk, Item } from './types.ts'

export { projectDir } from '../../../server/src/partage/claude.ts'

const MAX_OUT = 4000
const MAX_STR = 2000
const MAX_PATCH_LINES = 400

const clip = (s: string, n = MAX_STR) => (s.length > n ? s.slice(0, n) + '…' : s)
const tail = (s: string, n = MAX_OUT) => (s.length > n ? '…' + s.slice(-n) : s)
const tsOf = (e: any) => {
  const t = Date.parse(e?.timestamp ?? '')
  return Number.isFinite(t) ? t : 0
}

/** Contexte injecté par Claude Code, pas un message de l’utilisateur. */
const INJECTE = /^\s*<(local-command|system-reminder|bash-|task-notification|command-)/

type ToolItem = Extract<Item, { kind: 'tool' }>

/** Réduit l'entrée d'un outil à ce qui s'affiche (le contenu d'un Edit/Write passe par le diff). */
function reduceInput(name: string, input: any): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!input || typeof input !== 'object') return out
  for (const [k, v] of Object.entries(input)) {
    if (['old_string', 'new_string', 'content', 'edits', 'new_source'].includes(k)) continue
    if (k === 'todos' && Array.isArray(v)) {
      out.todos = v.slice(0, 30).map((t: any) => ({ content: clip(String(t?.content ?? ''), 200), status: String(t?.status ?? '') }))
    } else if (typeof v === 'string') out[k] = clip(v)
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v
    else out[k] = clip(JSON.stringify(v), 300)
  }
  if (name === 'Write' && typeof input.content === 'string') out.lines = input.content.split('\n').length
  return out
}

function countPatch(patch: Hunk[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const h of patch) for (const l of h.lines) l.startsWith('+') ? added++ : l.startsWith('-') && removed++
  return { added, removed }
}

function clipPatch(patch: any[]): Hunk[] {
  let budget = MAX_PATCH_LINES
  const out: Hunk[] = []
  for (const h of patch) {
    if (!h || !Array.isArray(h.lines) || budget <= 0) break
    const lines = h.lines.slice(0, budget).map((l: unknown) => clip(String(l), 500))
    budget -= lines.length
    out.push({ oldStart: Number(h.oldStart) || 0, oldLines: Number(h.oldLines) || 0, newStart: Number(h.newStart) || 0, newLines: Number(h.newLines) || 0, lines })
  }
  return out
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((b: any) => (b?.type === 'text' ? String(b.text ?? '') : '')).filter(Boolean).join('\n')
  return ''
}

export type ConvMeta = { title?: string; model?: string; branch?: string; cwd?: string; mode?: string }

export class Conversation {
  private list: Item[] = []
  private byId = new Map<string, Item>()
  private changed = new Set<string>()
  private fileMap = new Map<string, FileChange>()
  private n = 0
  private max: number
  private agent: boolean
  /** Avis de fin des sous-agents, par outil qui les a lancés. */
  readonly agentEnds = new Map<string, { ts: number; ok: boolean }>()
  /** Messages remis à Claude pendant qu'il travaille, pas encore lus (avis de sous-agents compris : l'ordre compte). */
  private file: Array<{ id: string; text: string; ts: number }> = []
  meta: ConvMeta = {}

  constructor(opts: { max?: number; /** Journal d'un sous-agent. */ agent?: boolean } = {}) {
    this.max = opts.max ?? 400
    this.agent = !!opts.agent
  }

  get items(): Item[] {
    return this.list
  }

  /** Les éléments ajoutés ou modifiés depuis le dernier appel. */
  drain(): Item[] {
    if (!this.changed.size) return []
    const out = this.list.filter((i) => this.changed.has(i.id))
    this.changed.clear()
    return out
  }

  files(): FileChange[] {
    return [...this.fileMap.values()].sort((a, b) => b.ts - a.ts)
  }

  /** Les messages de l’utilisateur que Claude Code garde en file. */
  enFile(): Array<{ id: string; text: string; ts: number }> {
    return this.file.filter((f) => !INJECTE.test(f.text))
  }

  private lu(text: string) {
    const i = this.file.findIndex((f) => f.text.trim() === text.trim())
    if (i >= 0) this.file.splice(i, 1)
  }

  /** enqueue / remove (lu en plein travail) / dequeue (lu au tour suivant, sans dire lequel) / popAll. */
  private queue(e: any) {
    const text = textOf(e.content)
    if (e.operation === 'enqueue' && text) this.file.push({ id: `f${++this.n}`, text, ts: tsOf(e) })
    else if (e.operation === 'remove') this.lu(text)
    else if (e.operation === 'dequeue') this.file.shift()
    else if (e.operation === 'popAll') this.file = []
  }

  /** Le dernier outil lancé, s'il n'a pas encore de résultat (permission en attente ou commande longue). */
  pendingTool(): { id: string; name: string; summary: string } | null {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const it = this.list[i]
      if (it.kind === 'tool') return it.status === 'pending' ? { id: it.id, name: it.name, summary: toolSummary(it) } : null
      if (it.kind === 'user' || it.kind === 'end') return null
    }
    return null
  }

  private push(item: Item) {
    if (this.byId.has(item.id)) item = { ...item, id: `${item.id}~${++this.n}` }
    this.list.push(item)
    this.byId.set(item.id, item)
    this.changed.add(item.id)
    while (this.list.length > this.max) {
      const old = this.list.shift()!
      this.byId.delete(old.id)
      this.changed.delete(old.id)
    }
  }

  private id(e: any): string {
    return typeof e?.uuid === 'string' ? e.uuid : `x${++this.n}`
  }

  add(e: any): void {
    if (!e || typeof e !== 'object' || (e.isSidechain && !this.agent)) return
    if (typeof e.cwd === 'string') this.meta.cwd = e.cwd
    if (typeof e.gitBranch === 'string' && e.gitBranch) this.meta.branch = e.gitBranch
    switch (e.type) {
      case 'ai-title':
        if (typeof e.aiTitle === 'string') this.meta.title = e.aiTitle
        return
      case 'permission-mode':
        if (typeof e.permissionMode === 'string') this.meta.mode = e.permissionMode
        return
      case 'assistant':
        return this.assistant(e)
      case 'user':
        return this.user(e)
      case 'system':
        return this.system(e)
      case 'queue-operation':
        if (typeof e.content === 'string') this.agentEnd(e, e.content)
        return this.queue(e)
      case 'attachment': {
        // Un message envoyé pendant que Claude travaille n'a pas de ligne `user` : il est ici, là où Claude l'a lu.
        const a = e.attachment
        if (a?.type !== 'queued_command' || a.isMeta || (a.origin?.kind && a.origin.kind !== 'human')) return
        return this.user({ ...e, origin: a.origin, message: { content: a.prompt } })
      }
    }
  }

  private assistant(e: any) {
    const content = e.message?.content
    if (!Array.isArray(content)) return
    if (typeof e.message?.model === 'string' && !e.message.model.startsWith('<')) this.meta.model = e.message.model
    const ts = tsOf(e)
    content.forEach((b: any, i: number) => {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        this.push({ id: content.length > 1 ? `${this.id(e)}.${i}` : this.id(e), kind: 'text', ts, text: b.text })
      } else if (b?.type === 'tool_use' && typeof b.id === 'string') {
        const name = String(b.name ?? 'outil')
        this.push({ id: b.id, kind: 'tool', ts, name, input: reduceInput(name, b.input), status: 'pending' })
        if (name === 'Write' && typeof b.input?.content === 'string' && typeof b.input?.file_path === 'string') {
          // Le diff d'une création se fait depuis le contenu (le résultat ne le redonne pas toujours).
          this.pendingWrites.set(b.id, b.input.content)
        }
      }
    })
  }

  private pendingWrites = new Map<string, string>()

  private user(e: any) {
    // isCompactSummary : le résumé que Claude se laisse en compactant, pas un message (« Conversation compactée » le dit).
    if (e.isMeta || e.isCompactSummary) return
    const content = e.message?.content
    if (typeof content === 'string') return this.userText(e, content)
    if (!Array.isArray(content)) return
    const parts: string[] = []
    for (const b of content) {
      if (b?.type === 'tool_result') this.result(e, b)
      else if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text)
      else if (b?.type === 'image') parts.push('[image]')
    }
    if (parts.length) this.userText(e, parts.join('\n'))
  }

  /** « <task-notification> … <status>completed » : un travail en arrière-plan (sous-agent) a fini ou a été arrêté. */
  private agentEnd(e: any, text: string) {
    if (!/^\s*<task-notification>/.test(text)) return
    const tool = /<tool-use-id>([^<]+)</.exec(text)?.[1]
    const status = /<status>([^<]+)</.exec(text)?.[1]
    if (tool && status) this.agentEnds.set(tool, { ts: tsOf(e), ok: status === 'completed' })
  }

  private userText(e: any, text: string) {
    const ts = tsOf(e)
    this.agentEnd(e, text)
    if (/^\[Request interrupted by user/.test(text)) return this.push({ id: this.id(e), kind: 'event', ts, text: 'Interrompu par toi' })
    const cmd = /<command-name>([^<]*)<\/command-name>/.exec(text)
    if (cmd) return this.push({ id: this.id(e), kind: 'event', ts, text: `Commande ${cmd[1].trim()}` })
    // Contexte injecté, sorties de commandes locales, rappels : pas des messages de l’utilisateur.
    if (INJECTE.test(text) || e.origin?.kind === 'task-notification') return
    if (!text.trim()) return
    this.lu(text)
    this.push({ id: this.id(e), kind: 'user', ts, text })
  }

  private result(e: any, b: any) {
    const item = this.byId.get(String(b.tool_use_id))
    if (!item || item.kind !== 'tool') return
    const tool = { ...item } as ToolItem
    const r = e.toolUseResult
    const decision = e.permissionDecision
    const text = textOf(b.content)
    if (b.is_error) {
      tool.status = decision?.decision === 'reject' || /doesn.t want to proceed|was rejected|denied/i.test(text) ? 'denied' : 'error'
    } else tool.status = 'ok'
    if (decision?.source === 'user_temporary') tool.byUser = true
    // Un agent au premier plan finit avec son outil ; en arrière-plan, l'outil répond tout de suite (async_launched).
    if ((tool.name === 'Agent' || tool.name === 'Task') && r?.status !== 'async_launched' && !r?.isAsync) this.agentEnds.set(tool.id, { ts: tsOf(e), ok: !b.is_error })

    if (r && typeof r === 'object') {
      if (typeof r.stdout === 'string' || typeof r.stderr === 'string') {
        tool.output = tail([r.stdout, r.stderr].filter(Boolean).join('\n'))
      }
      const filePath = typeof r.filePath === 'string' ? r.filePath : typeof r.file?.filePath === 'string' && tool.name !== 'Read' ? r.file.filePath : undefined
      let patch: Hunk[] | undefined
      if (Array.isArray(r.structuredPatch) && r.structuredPatch.length) patch = clipPatch(r.structuredPatch)
      const created = r.type === 'create'
      if (created && !patch) {
        const body = typeof r.content === 'string' ? r.content : this.pendingWrites.get(tool.id)
        if (typeof body === 'string') {
          const lines = body.split('\n')
          if (lines.at(-1) === '') lines.pop()
          patch = clipPatch([{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines: lines.map((l) => '+' + l) }])
        }
      }
      if (filePath && (patch || created)) {
        tool.file = filePath
        tool.created = created
        tool.patch = patch ?? []
        const { added, removed } = countPatch(tool.patch)
        tool.added = added
        tool.removed = removed
        if (tool.status === 'ok') {
          const prev = this.fileMap.get(filePath)
          this.fileMap.delete(filePath)
          this.fileMap.set(filePath, {
            path: filePath,
            added: (prev?.added ?? 0) + added,
            removed: (prev?.removed ?? 0) + removed,
            created: (prev?.created ?? false) || created,
            ts: tsOf(e),
          })
        }
      }
    }
    if (tool.output === undefined && tool.status !== 'ok') tool.output = tail(text)
    else if (tool.output === undefined && !tool.patch && !['Read', 'Glob', 'Grep', 'TodoWrite'].includes(tool.name) && text) tool.output = tail(text, 2000)
    this.pendingWrites.delete(tool.id)
    this.replace(tool)
  }

  private replace(item: Item) {
    const i = this.list.findIndex((x) => x.id === item.id)
    if (i < 0) return
    this.list[i] = item
    this.byId.set(item.id, item)
    this.changed.add(item.id)
  }

  private system(e: any) {
    const ts = tsOf(e)
    if (e.subtype === 'turn_duration' && typeof e.durationMs === 'number') this.push({ id: this.id(e), kind: 'end', ts, ms: e.durationMs })
    else if (e.subtype === 'api_error') {
      const msg = e.error?.message ?? e.error?.error?.message ?? e.content ?? ''
      this.push({ id: this.id(e), kind: 'event', ts, text: `Erreur de l’API${msg ? ' : ' + clip(String(msg), 200) : ''}`, tone: 'bad' })
    } else if (e.subtype === 'local_command' && typeof e.content === 'string') {
      const cmd = /<command-name>([^<]*)<\/command-name>/.exec(e.content)
      const out = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(e.content)
      // eslint-disable-next-line no-control-regex
      const text = cmd ? `Commande ${cmd[1].trim()}` : clip((out?.[1] ?? '').replace(/\x1b\[[\d;:]*m/g, '').trim(), MAX_OUT)
      if (text) this.push({ id: this.id(e), kind: 'event', ts, text, tone: 'calm' })
    } else if (e.subtype === 'compact_boundary') this.push({ id: this.id(e), kind: 'event', ts, text: 'Conversation compactée', tone: 'calm' })
  }
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

/** Ce qu'un appel d'outil fait, en quelques mots (commande, fichier, motif). */
export function toolSummary(t: ToolItem): string {
  const i = t.input
  const s = (k: string) => (typeof i[k] === 'string' ? (i[k] as string) : '')
  if (t.name === 'Bash') return s('command').split('\n')[0].slice(0, 120)
  if (FILE_TOOLS.has(t.name) || s('file_path')) return basename(s('file_path') || s('notebook_path'))
  return (s('pattern') || s('url') || s('query') || s('description') || s('prompt') || s('path')).split('\n')[0].slice(0, 120)
}

const plain = (md: string) =>
  (md.split('\n').map((l) => l.trim()).find((l) => l && !/^(```|\|?[-:| ]+\|?$)/.test(l)) ?? '')
    .replace(/[*_`#>]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
    .slice(0, 140)

/** Un élément en une ligne (cartes « En cours »). */
export function summarize(it: Item): string {
  switch (it.kind) {
    case 'user':
      return '› ' + it.text.split('\n')[0].slice(0, 140)
    case 'text':
      return plain(it.text)
    case 'event':
      return it.text
    case 'end':
      return `Fini en ${Math.max(1, Math.round(it.ms / 1000))} s`
    case 'tool': {
      const mark = it.status === 'pending' ? '→' : it.status === 'ok' ? '✓' : '✗'
      const sum = toolSummary(it)
      if (it.file) {
        const verb = it.created ? 'Créé' : 'Modifié'
        const nums = [`+${it.added ?? 0}`, it.removed ? `−${it.removed}` : ''].filter(Boolean).join(' ')
        return `${mark} ${verb} ${basename(it.file)} · ${nums}`
      }
      if (it.name === 'Read') return `${mark} Lu ${sum}`
      if (it.name === 'Bash') return `${mark} ${sum}`
      if (it.name === 'Grep' || it.name === 'Glob') return `${mark} Cherché ${sum}`
      if (it.name === 'Agent' || it.name === 'Task') return `${mark} Sous-agent : ${sum}`
      if (it.name === 'TodoWrite') return `${mark} Liste de tâches`
      return `${mark} ${it.name}${sum ? ' ' + sum : ''}`
    }
  }
}

const NL = 0x0a

/**
 * Suit la fin d'un .jsonl : lecture à partir du dernier octet lu, jamais tout le fichier (il peut dépasser 100 Mo).
 * Les lignes incomplètes attendent leur fin ; les caractères UTF-8 coupés entre deux lectures restent entiers.
 */
export class JsonlTail {
  private offset = 0
  private partial: Buffer = Buffer.alloc(0)

  constructor(readonly path: string) {}

  /** Lit les `maxBytes` derniers octets (la première ligne, coupée, est sautée). */
  async init(maxBytes: number): Promise<any[]> {
    const size = await this.size()
    if (size === null) return []
    const start = Math.max(0, size - maxBytes)
    let buf = await this.read(start, size)
    this.offset = start + buf.length
    if (start > 0) {
      const nl = buf.indexOf(NL)
      buf = nl < 0 ? Buffer.alloc(0) : buf.subarray(nl + 1)
    }
    this.partial = Buffer.alloc(0)
    return this.feed(buf)
  }

  /** Les lignes ajoutées depuis la dernière lecture. */
  async poll(): Promise<any[]> {
    const size = await this.size()
    if (size === null) return []
    if (size < this.offset) {
      this.offset = 0
      this.partial = Buffer.alloc(0)
    }
    if (size === this.offset) return []
    const end = Math.min(size, this.offset + 8 * 1024 * 1024)
    const buf = await this.read(this.offset, end)
    this.offset += buf.length
    return this.feed(buf)
  }

  private feed(buf: Buffer): any[] {
    const all = this.partial.length ? Buffer.concat([this.partial, buf]) : buf
    const last = all.lastIndexOf(NL)
    if (last < 0) {
      this.partial = Buffer.from(all)
      return []
    }
    this.partial = Buffer.from(all.subarray(last + 1))
    const out: any[] = []
    for (const line of all.subarray(0, last).toString('utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        out.push(JSON.parse(line))
      } catch {
        /* ligne abîmée : ignorée */
      }
    }
    return out
  }

  private async size(): Promise<number | null> {
    try {
      return (await stat(this.path)).size
    } catch {
      return null
    }
  }

  private async read(start: number, end: number): Promise<Buffer> {
    if (end <= start) return Buffer.alloc(0)
    const fh = await open(this.path, 'r')
    try {
      const buf = Buffer.alloc(end - start)
      const { bytesRead } = await fh.read(buf, 0, buf.length, start)
      return buf.subarray(0, bytesRead)
    } finally {
      await fh.close()
    }
  }
}
