/**
 * Types partagés entre le serveur et l'écran du bloc Claude (aucun import Node ici : l'écran les importe aussi).
 */
import type { LiveState } from '../../../server/src/partage/sessions.ts'

/** Formes lues aussi par d'autres blocs : elles vivent dans le cœur. */
export type { LiveState, Menu, MenuHint, MenuOption, Prompt, PromptOption, ScreenKind, SessionSummary } from '../../../server/src/partage/sessions.ts'

/** Un morceau de diff (forme `structuredPatch` de Claude Code). */
export type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }

export type ToolStatus = 'pending' | 'ok' | 'error' | 'denied'

/** Un élément de la conversation, déjà mis en forme pour l'écran. */
export type Item =
  | { id: string; kind: 'user'; ts: number; text: string }
  | { id: string; kind: 'text'; ts: number; text: string }
  | {
      id: string
      kind: 'tool'
      ts: number
      name: string
      /** Entrée de l'outil, réduite à ce qui s'affiche (chaînes tronquées). */
      input: Record<string, unknown>
      status: ToolStatus
      /** Sortie texte (Bash, résultat générique), tronquée. */
      output?: string
      /** Diff d'un Edit/Write. */
      file?: string
      patch?: Hunk[]
      created?: boolean
      added?: number
      removed?: number
      /** L’utilisateur a répondu à une demande de permission (oui une fois). */
      byUser?: boolean
    }
  | { id: string; kind: 'event'; ts: number; text: string; tone?: 'bad' | 'calm' }
  | { id: string; kind: 'end'; ts: number; ms: number }

/** Un sous-agent lancé par Claude : `working` tant qu'il travaille, `stopped` s'il a été arrêté avant la fin. */
export type AgentInfo = {
  id: string
  /** L'outil (Agent) de la conversation qui l'a lancé. */
  tool?: string
  desc: string
  type?: string
  state: 'working' | 'done' | 'stopped'
  startedAt: number
  /** Son dernier signe de vie. */
  at: number
  /** Ce qu'il fait en ce moment, en une ligne. */
  doing?: string
}

/** Un message pas encore lu par Claude. `fini` : Orbite le garde ; `file` : Claude Code l'a, il le lira à sa prochaine étape. */
export type EnAttente = {
  id: string
  text: string
  ts: number
  ou: 'fini' | 'file'
  /** Pourquoi il ne part pas tout seul : session rouverte, ou texte commencé dans la boîte de Claude. */
  bloque?: 'rouverte' | 'saisie'
}

export type DocFile = { path: string; name: string; size: number; mtime: number }
export type SlashCommand = { name: string; desc: string; builtin?: boolean }

export type SessionMeta = {
  id: string
  pane: string
  cwd: string
  branch?: string
  model?: string
  title?: string
  mode?: string
  startedAt?: number
  journal?: string
  /** Version de Claude Code de la session ; `update` : version plus récente installée, pas encore prise. */
  version?: string
  update?: string
}

export type FileChange = { path: string; added: number; removed: number; created: boolean; ts: number }

/** Fichiers qu'on peut voir dans le panneau d'aperçu (route /api/b/claude/file), par extension. */
export const PREVIEW: Record<string, { type: string; kind: 'image' | 'pdf' | 'html' | 'text' }> = {
  '.png': { type: 'image/png', kind: 'image' },
  '.jpg': { type: 'image/jpeg', kind: 'image' },
  '.jpeg': { type: 'image/jpeg', kind: 'image' },
  '.gif': { type: 'image/gif', kind: 'image' },
  '.webp': { type: 'image/webp', kind: 'image' },
  '.avif': { type: 'image/avif', kind: 'image' },
  '.svg': { type: 'image/svg+xml', kind: 'image' },
  '.pdf': { type: 'application/pdf', kind: 'pdf' },
  '.html': { type: 'text/html; charset=utf-8', kind: 'html' },
  '.htm': { type: 'text/html; charset=utf-8', kind: 'html' },
  '.md': { type: 'text/plain; charset=utf-8', kind: 'text' },
  '.txt': { type: 'text/plain; charset=utf-8', kind: 'text' },
  '.csv': { type: 'text/plain; charset=utf-8', kind: 'text' },
  '.json': { type: 'text/plain; charset=utf-8', kind: 'text' },
}

export function previewOf(path: string) {
  const m = /\.[A-Za-z0-9]+$/.exec(path)
  return m ? PREVIEW[m[0].toLowerCase()] : undefined
}

/** Messages du WebSocket /b/claude/live/:session (serveur → écran). */
export type LiveMsg =
  | { t: 'hello'; meta: SessionMeta; items: Item[]; state: LiveState; files: FileChange[]; agents?: AgentInfo[]; attente?: EnAttente[] }
  | { t: 'items'; items: Item[] }
  | { t: 'state'; state: LiveState }
  | { t: 'meta'; meta: SessionMeta }
  | { t: 'files'; files: FileChange[] }
  | { t: 'agents'; agents: AgentInfo[] }
  | { t: 'attente'; attente: EnAttente[] }
  /** L'agent que l’utilisateur regarde (demandé par {t:'agent', id}) : toute sa conversation (`all`), puis les ajouts. */
  | { t: 'agent'; id: string; items: Item[]; all?: boolean }
  | { t: 'screen'; text: string }
  | { t: 'absent' }
  /** Réponse au {t:'ping'} du client (détection d'un socket à moitié ouvert). */
  | { t: 'pong' }
