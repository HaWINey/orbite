import type { OrbiteConfig } from './config.ts'

type Headers = Record<string, string | string[] | undefined>

export const REFUS = 'Accès réservé aux comptes Tailscale autorisés.'

/** L'en-tête Tailscale-User-Login (posé par `tailscale serve`) doit être un compte autorisé. */
export function checkTailscale(headers: Headers, cfg: OrbiteConfig): { ok: true; user: string } | { ok: false } {
  if (cfg.dev) return { ok: true, user: 'dev' }
  const login = headers['tailscale-user-login']
  if (typeof login !== 'string' || login === '') return { ok: false }
  return cfg.allowedUsers.includes(login) ? { ok: true, user: login } : { ok: false }
}

/**
 * Bloque les pages d'autres sites : `tailscale serve` ajoute l'identité de l’utilisateur à toute requête venant de ses
 * appareils, même lancée par un site tiers ouvert dans son navigateur. Un navigateur envoie toujours Origin
 * sur un WebSocket et une requête POST : elle doit être l'hôte d'Orbite lui-même.
 */
export function checkOrigin(headers: Headers, cfg: OrbiteConfig): boolean {
  const origin = headers.origin
  if (origin === undefined) return true
  if (typeof origin !== 'string') return false
  if (cfg.allowedOrigins.includes(origin)) return true
  let host: string
  try {
    host = new URL(origin).host
  } catch {
    return false
  }
  const hosts = [headers.host, headers['x-forwarded-host']].flatMap((h) => (typeof h === 'string' ? h.split(',') : []))
  return hosts.some((h) => h.trim() === host)
}
