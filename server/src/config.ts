import { existsSync, readFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Réglages d'un bloc, lus dans config.blocs[nom]. `enabled` allume ou éteint le bloc. */
export type BlocSettings = { enabled?: boolean } & Record<string, unknown>

export type OrbiteConfig = {
  /** Comptes Tailscale (LoginName) qui ont le droit d'entrer. */
  allowedUsers: string[]
  port: number
  /** ORBITE_DEV=1 : pas de vérification Tailscale (développement local seulement). */
  dev: boolean
  blocsDir: string
  webDir: string
  /** ~/.local/share/orbite : chaque bloc reçoit son sous-dossier. */
  dataDir: string
  serverName: string
  /** Le prénom dit à l’accueil (« Bonjour Alex »). Vide : seulement « Bonjour ». */
  userName?: string
  /** Origines web acceptées en plus de l'hôte lui-même (rarement utile). */
  allowedOrigins: string[]
  blocs: Record<string, BlocSettings>
  push: { subject: string }
}

const repo = fileURLToPath(new URL('../..', import.meta.url))

export function defaultConfigPath(): string {
  return process.env.ORBITE_CONFIG ?? join(homedir(), '.config/orbite/config.json')
}

/** Lit ~/.config/orbite/config.json (hors du dépôt) et complète les valeurs par défaut. */
export function loadConfig(path: string = defaultConfigPath()): OrbiteConfig {
  const raw: Partial<OrbiteConfig> = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  return {
    allowedUsers: Array.isArray(raw.allowedUsers) ? raw.allowedUsers.map(String) : [],
    port: Number(process.env.ORBITE_PORT ?? raw.port ?? 7710),
    dev: process.env.ORBITE_DEV === '1',
    blocsDir: raw.blocsDir ?? join(repo, 'blocs'),
    webDir: raw.webDir ?? join(repo, 'web/dist'),
    dataDir: raw.dataDir ?? join(homedir(), '.local/share/orbite'),
    serverName: raw.serverName ?? hostname().split('.')[0],
    userName: typeof raw.userName === 'string' ? raw.userName : '',
    allowedOrigins: Array.isArray(raw.allowedOrigins) ? raw.allowedOrigins.map(String) : [],
    blocs: raw.blocs && typeof raw.blocs === 'object' ? raw.blocs : {},
    push: { subject: raw.push?.subject ?? 'https://orbite.invalid' },
  }
}
