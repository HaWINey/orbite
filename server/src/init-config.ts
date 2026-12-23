import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

type TailscaleStatus = { Self?: { UserID?: number | string }; User?: Record<string, { LoginName?: string; DisplayName?: string }> }

/** Le compte Tailscale propriétaire de cette machine : Self.UserID → User[id].LoginName. */
export function allowedFromStatus(status: TailscaleStatus): string[] {
  const id = status.Self?.UserID
  const login = id === undefined ? undefined : status.User?.[String(id)]?.LoginName
  if (!login) throw new Error('Aucun compte Tailscale trouvé dans `tailscale status --json`.')
  return [login]
}

export function readTailscaleStatus(): TailscaleStatus {
  return JSON.parse(execFileSync('tailscale', ['status', '--json'], { encoding: 'utf8' }))
}

/** Crée ~/.config/orbite/config.json s'il manque. Renvoie true s'il a été écrit. */
export function initConfig(file: string, status: () => TailscaleStatus = readTailscaleStatus): boolean {
  if (existsSync(file)) return false
  const s = status()
  const prenom = s.User?.[String(s.Self?.UserID)]?.DisplayName?.trim().split(/\s+/)[0]
  const cfg = { allowedUsers: allowedFromStatus(s), port: 7710, ...(prenom && !prenom.includes('@') ? { userName: prenom } : {}) }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 })
  return true
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? join(homedir(), '.config/orbite/config.json')
  console.log(initConfig(file) ? `Config créée : ${file}` : `Config déjà là : ${file}`)
}
