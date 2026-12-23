import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { OrbiteConfig } from './config.ts'

/** ~/.local/share/orbite/orbite.sock : là où `tailscale serve` rejoint Orbite. */
export const socketPath = (cfg: OrbiteConfig): string => join(cfg.dataDir, 'orbite.sock')

/**
 * Hors dev, Orbite n'ouvre AUCUN port TCP : il écoute sur un socket Unix en 0600 (seul l’utilisateur, et root,
 * donc tailscaled, peuvent s'y connecter). Ainsi un processus local d'un autre uid (p. ex. un conteneur
 * en network_mode host) ne peut pas forger l'en-tête Tailscale-User-Login.
 * En dev (ORBITE_DEV=1) seulement : 127.0.0.1:<port>.
 * Renvoie l'adresse lisible (« unix:/… » ou « http://127.0.0.1:… »).
 */
export async function listenOrbite(app: FastifyInstance, cfg: OrbiteConfig): Promise<string> {
  if (cfg.dev) {
    await app.listen({ host: '127.0.0.1', port: cfg.port })
    const a = app.server.address()
    return `http://127.0.0.1:${a && typeof a === 'object' ? a.port : cfg.port}`
  }
  const sock = socketPath(cfg)
  mkdirSync(cfg.dataDir, { recursive: true, mode: 0o700 })
  rmSync(sock, { force: true }) // socket laissé par un arrêt brutal
  // umask 0177 : le socket naît déjà en 0600, sans fenêtre où il serait ouvert à tous.
  const old = process.umask(0o177)
  try {
    await app.listen({ path: sock })
  } finally {
    process.umask(old)
  }
  chmodSync(sock, 0o600)
  return `unix:${sock}`
}
