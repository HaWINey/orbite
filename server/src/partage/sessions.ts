/**
 * Les formes que plusieurs blocs lisent : sessions Claude, sessions tmux, demandes d'ouverture et de fermeture.
 * Des types seulement (aucun import Node) : l'écran les lit aussi, par @orbite/core.
 */

/** Ce que montre l'écran tmux de Claude Code. */
export type ScreenKind = 'idle' | 'working' | 'permission' | 'menu'

export type PromptOption = { n: number; label: string }

/** Une demande de permission lue à l'écran. */
export type Prompt = {
  /** Ex. « Bash command », « Edit file ». */
  title: string
  /** Lignes du panneau entre le titre et la question (la commande, sa description, le fichier). */
  body: string[]
  /** Ex. « Do you want to proceed? » */
  question: string
  options: PromptOption[]
  /** Numéro de l'option sous le curseur ❯. */
  cursor: number
  /** Empreinte de la demande : une réponse n'est envoyée que si l'écran montre encore la même. */
  key: string
}

export type MenuOption = { label: string; desc?: string; /** Case à cocher. */ checked?: boolean; /** Réponse libre : on peut écrire. */ free?: boolean }
/** Une touche offerte par la dernière ligne du menu (« s to use this session only »). */
export type MenuHint = { key: string; does: string }
/** Un menu ouvert à l'écran : question à choix, /model, /effort, dossier de confiance… */
export type Menu = { body: string[]; options: MenuOption[]; cursor: number; hints: MenuHint[]; key: string }

export type LiveState = {
  kind: ScreenKind | 'absent'
  /** Depuis quand (ms epoch) cet état dure. */
  since: number
  /** Ligne d'animation de Claude Code : verbe (« Pondering… ») et secondes affichées. */
  verb?: string
  secs?: number
  prompt?: Prompt
  menu?: Menu
  /** Outil en attente d'après le journal (complète la demande à l'écran). */
  tool?: { name: string; summary: string }
  /** Texte en cours à l'écran (au-dessus de la boîte d'invite). */
  live?: string[]
}

/** Ce que publie 'claude:sessions' (cartes de la Maison). */
export type SessionSummary = {
  id: string
  cwd: string
  title?: string
  startedAt?: number
  state: LiveState
  /** Version de Claude Code installée, plus récente que celle de la session. */
  update?: string
  /** Sous-agents qui travaillent en ce moment, même si la conversation est au repos. */
  agents?: number
  /** Dernières lignes résumées (journal + écran). */
  lines: string[]
}

/** Ce que publie le serveur sur 'terminal:sessions' (voir server/index.ts). */
export type TermSession = {
  name: string
  windows: number
  attached: number
  createdAt: number
  command: string
  path: string
  idle: boolean
  tail: string[]
  orbite: boolean
  hidden: boolean
}

type Reply = { done: (r: { name: string; existing?: boolean }) => void; fail: (e: Error) => void }
/** Demandes d'un autre bloc, par ctx.events : 'terminal:ouvrir' et 'terminal:fermer'. */
export type OpenRequest = Reply & {
  name?: string
  cwd: string
  args: string[]
  /** Premier message à Claude. Jamais gardé : une session recréée après un redémarrage ne le renvoie pas. */
  premier?: string
}
export type CloseRequest = Reply & { name: string }
