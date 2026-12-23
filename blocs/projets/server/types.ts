/** Types partagés avec l'écran (aucun import Node). */
export type Projet = { id: string; name: string; cwd: string; createdAt: number }
export type Conv = {
  /** Identifiant de la conversation (nom du .jsonl). */
  id: string
  /** Dossier du journal sous ~/.claude/projects. */
  dir: string
  title: string
  cwd: string
  at: number
  size: number
  /** Session tmux où elle est ouverte en ce moment. */
  live?: string
  projet?: string
}
export type Jetee = { key: string; title: string; at: number; projet?: string }
/** Une conversation fermée, à reprendre d'un toucher. */
export type Breve = { id: string; title: string; at: number }
/** Une session Claude ouverte : son projet et sa conversation, si on les connaît. */
export type Ouverte = { projet?: string; conv?: string; title?: string }
export type ProjetResume = Projet & { count: number; live: number; at: number; recentes: Breve[] }
export type Etat = { projets: ProjetResume[]; sans: number; corbeille: number; /** Par nom de session tmux. */ sessions: Record<string, Ouverte>; /** Onglets enlevés de la barre du haut (« claude-x », « t:terminal »), toujours ouverts. */ caches?: string[] }
