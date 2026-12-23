import type { EventEmitter } from 'node:events'
import type { FastifyInstance } from 'fastify'
import type { BlocSettings, OrbiteConfig } from './config.ts'

/** Un bouton d'un élément « À toi » : il envoie une action au serveur, ou il ouvre une page d'Orbite (`href`). */
export type AToiAction = AToiSendAction | AToiLinkAction

type AToiButton = {
  label: string
  /** Le bouton corail (une seule fois par élément, pour l'action attendue). */
  primary?: boolean
  /** Bouton discret (contour). Par défaut : le premier bouton plein, les suivants discrets. */
  ghost?: boolean
}

/** Un clic envoie l'action `action` sur le sujet `topic` avec `data`. */
export type AToiSendAction = AToiButton & {
  topic: string
  action: string
  data?: unknown
  /** Si présent, la page demande cette confirmation avant d'agir (actions destructrices). */
  confirm?: string
  href?: undefined
}

/** Un clic ouvre une page d'Orbite (ex. '#/t/calendrier'), sans passer par le serveur. */
export type AToiLinkAction = AToiButton & { href: string; topic?: undefined; action?: undefined; data?: undefined; confirm?: undefined }

/** Ce qui demande l’utilisateur. ask = il doit répondre ; fault = c'est planté ; caution = à surveiller. */
export type AToiItem = {
  title: string
  /** C'est quoi : une ou deux phrases simples, sans jargon (pas de code de sortie, de nom de session ni de chemin). */
  detail?: string
  /** Quoi faire : le geste attendu de l’utilisateur. Rien à faire = l'élément n'a pas sa place dans « À toi ». */
  faire?: string
  /** `false` : pas de bouton « Cacher 7 jours », le bloc offre déjà le sien (« Plus tard », « C'est voulu »). */
  cachable?: false
  severity: 'ask' | 'fault' | 'caution'
  /** Lien interne (#/s/<kind>/<id>) ouvert par le bouton « Ouvrir ». */
  href?: string
  actions?: AToiAction[]
  /**
   * Le cœur envoie une notification à l'apparition de chaque élément ask ou fault.
   * `false` : pas de notification du cœur (le bloc envoie déjà la sienne avec ctx.notify, ou ce n'est pas urgent).
   */
  notify?: boolean
}

/** Un élément tel que publié sur le sujet 'core:atoi'. */
export type AToiEntry = AToiItem & { id: string; bloc: string; since: number }

/** Une notification (Web Push sur le Mac et l'iPhone). */
export type Notice = { title: string; body: string; href?: string; tag?: string }

export type RunOptions = {
  cwd?: string
  env?: NodeJS.ProcessEnv
  timeout?: number
  maxBuffer?: number
  input?: string
  /** Démarre le programme dans son propre groupe ; au délai, tout le groupe est tué (ses enfants aussi). */
  killGroup?: boolean
}
export type RunResult = { stdout: string; stderr: string; code: number }
/** Lance un programme avec execFile : les arguments sont un tableau, jamais une chaîne de shell. */
export type Run = (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>

export type Snapshot = (topic: string) => unknown | Promise<unknown>
export type ActionFn = (data: any, topic: string, user: string) => unknown | Promise<unknown>

/** Le hub vu par un bloc : tous ses sujets commencent par '<nom>:' et ses actions utilisent le topic '<nom>'. */
export interface BlocHub {
  publish(topic: string, data: unknown): void
  provide(prefix: string, snapshot: Snapshot): void
  onAction(prefix: string, action: string, fn: ActionFn): void
  /** Nombre d'abonnements actifs aux sujets qui commencent par `prefix` (pour ne sonder que si quelqu'un regarde). */
  watched(prefix: string): number
}

/** bloc.json */
export type BlocManifest = { name: string; title: string; icon: string; order?: number; enabled?: boolean }

export type BlocStatus = BlocManifest & { status: 'ok' | 'error' | 'disabled'; error?: string; server: boolean }

export type BlocContext = {
  name: string
  hub: BlocHub
  /** Fastify. Routes HTTP sous /api/b/<nom>/…, WebSocket sous /b/<nom>/… ; l'accès Tailscale s'applique déjà. */
  app: FastifyInstance
  config: OrbiteConfig
  /** config.blocs[<nom>] ?? {} */
  blocConfig: BlocSettings
  /** ~/.local/share/orbite/<nom>, déjà créé. */
  dataDir: string
  run: Run
  atoi: { set(key: string, item: AToiItem | null): void }
  /** Émetteur partagé par tous les blocs. Le cœur y émet 'notify' (Notice). */
  events: EventEmitter
  notify(n: Notice): void
  log(msg: string): void
  /** fetch de Node (simulable en test : makeTestContext(name, { fetch })). Pour parler HTTP (ex. Immich en local). */
  fetch: typeof fetch
  /** L'horloge (Date.now ; simulable en test : makeTestContext(name, { now })). */
  now: () => number
}

/** Ce qu'exporte blocs/<nom>/server/index.ts */
export type BlocServer = { register(ctx: BlocContext): void | Promise<void> }
