/**
 * Les sous-agents d'une session, en direct. Claude Code écrit pour chacun, à côté du journal de la conversation :
 *   <sessionId>/subagents/agent-<id>.meta.json  (description, type, outil qui l'a lancé, `finished` à la fin)
 *   <sessionId>/subagents/agent-<id>.jsonl      (sa conversation, même format que le journal)
 * Lecture seule. Un agent est fini quand sa fiche le dit, quand la conversation a reçu son avis de fin, ou quand
 * Claude a redémarré depuis (il meurt avec lui). S'il écrit encore après, c'est qu'il a été relancé.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Conversation, JsonlTail, summarize } from './journal.ts'
import type { AgentInfo, Item } from './types.ts'

/** Un agent qui écrit plus de 15 s après sa fin a été relancé. */
const RELANCE = 15_000
/** Sans signe de vie depuis 30 min : on ne prétend plus qu'il travaille (une commande dure 10 min au plus). */
const MUET = 30 * 60_000
const MAX = 40
/** Le journal d'un agent est surtout fait de lignes techniques : on remonte plus loin que pour la conversation. */
const LARGE = 8

export type Fin = { ts: number; ok: boolean }
type Vue = { since: number; ends: ReadonlyMap<string, Fin>; ouverts: ReadonlySet<string> }
type Suivi = { info: AgentInfo; finished: boolean; metaAt: number; conv?: Conversation; tail?: JsonlTail }

/** Une commande se dit par sa description (« Lancer les tests »), plus claire que la commande elle-même. */
const enClair = (i: Item) => (i.kind === 'tool' && i.name === 'Bash' && typeof i.input.description === 'string' && i.input.description ? i.input.description : summarize(i))

export class Agents {
  private all = new Map<string, Suivi>()
  readonly dir: string

  constructor(
    journal: string,
    private opts: { history: number; maxItems: number },
  ) {
    this.dir = join(journal.replace(/\.jsonl$/, ''), 'subagents')
  }

  /** Ceux qui travaillent d'abord (dans l'ordre de départ), puis les derniers finis. */
  list(): AgentInfo[] {
    const all = [...this.all.values()].map((s) => s.info)
    return [
      ...all.filter((a) => a.state === 'working').sort((a, b) => a.startedAt - b.startedAt),
      ...all.filter((a) => a.state !== 'working').sort((a, b) => b.at - a.at),
    ].slice(0, MAX)
  }

  working(): number {
    let n = 0
    for (const s of this.all.values()) if (s.info.state === 'working') n++
    return n
  }

  /** La conversation d'un agent connu (jamais un chemin reçu de l'écran). */
  async items(id: string): Promise<Item[] | null> {
    const s = this.all.get(id)
    return s ? (await this.read(s)).items : null
  }

  /** Relit le dossier. Rend les éléments nouveaux des agents `ouverts` (ceux que l’utilisateur regarde). */
  async refresh(v: Vue): Promise<Map<string, Item[]>> {
    const news = new Map<string, Item[]>()
    for (const n of await readdir(this.dir).catch(() => [] as string[])) {
      const id = /^agent-([\w-]+)\.meta\.json$/.exec(n)?.[1]
      // Fiche en train de s'écrire ou effacée : on réessaie au prochain tour.
      if (id) await this.one(id, v, news).catch(() => {})
    }
    return news
  }

  private async one(id: string, v: Vue, news: Map<string, Item[]>) {
    const metaPath = join(this.dir, `agent-${id}.meta.json`)
    const [m, j] = await Promise.all([stat(metaPath), stat(join(this.dir, `agent-${id}.jsonl`)).catch(() => null)])
    if (!j) return
    let s = this.all.get(id)
    if (!s || s.metaAt !== m.mtimeMs) {
      const meta = JSON.parse(await readFile(metaPath, 'utf8'))
      const str = (x: unknown) => (typeof x === 'string' && x ? x : undefined)
      const info: AgentInfo = {
        id,
        tool: str(meta.toolUseId),
        desc: str(meta.description) ?? str(meta.agentType) ?? 'Sous-agent',
        type: str(meta.agentType),
        state: 'done',
        startedAt: Math.round(j.birthtimeMs || j.mtimeMs),
        at: 0,
      }
      const neuf = { info, finished: meta.finished === true, metaAt: m.mtimeMs }
      if (s) Object.assign(s, neuf)
      else this.all.set(id, (s = neuf))
    }
    const at = Math.round(j.mtimeMs)
    const fin = s.info.tool ? v.ends.get(s.info.tool) : undefined
    const finAt = Math.max(s.finished ? s.metaAt : 0, fin?.ts ?? 0)
    let state: AgentInfo['state'] = 'working'
    if (finAt && at <= finAt + RELANCE) state = fin && !fin.ok ? 'stopped' : 'done'
    else if (at < v.since || Date.now() - at > MUET) state = 'stopped'

    let doing: string | undefined
    const ouvert = v.ouverts.has(id)
    if (state === 'working' || ouvert) {
      const conv = await this.read(s)
      const fresh = conv.drain()
      if (ouvert && fresh.length) news.set(id, fresh)
      const last = [...conv.items].reverse().find((i) => i.kind === 'tool' || i.kind === 'text')
      if (state === 'working' && last) doing = enClair(last)
    } else {
      // Fini et fermé : sa conversation se relit du disque si l’utilisateur l'ouvre.
      s.conv = undefined
      s.tail = undefined
    }
    s.info = { ...s.info, state, at, doing }
  }

  /** Sa conversation, à jour. */
  private async read(s: Suivi): Promise<Conversation> {
    if (s.conv && s.tail) {
      const conv = s.conv
      for (const e of await s.tail.poll()) conv.add(e)
      return conv
    }
    const conv = new Conversation({ max: this.opts.maxItems, agent: true })
    const tail = new JsonlTail(join(this.dir, `agent-${s.info.id}.jsonl`))
    for (const e of await tail.init(this.opts.history * LARGE)) conv.add(e)
    if (s.conv) return s.conv // une autre lecture est arrivée avant
    conv.drain()
    s.conv = conv
    s.tail = tail
    return conv
  }
}
