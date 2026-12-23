/** Les règles de noms, sans dépendance : partagées avec le fil de l'index (index-travail.ts). */

/** Secrets : fichiers d'environnement (et leurs copies « crm-env.bak-… »), clés, jetons, mots de passe. */
const SECRETS = [
  /(^|[-_.])env([-_.]|$)/i,
  /\.(pem|key|p12|pfx|kdbx|jks|keystore|ovpn|asc|gpg)([-_.].*)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)/i,
  /(password|passwd|secrets?|credentials?|htpasswd)([-_.]|$)/i,
  /mcp.*\.json/i,
  // Réglages d'applications qui gardent leurs clés : Nextcloud, WordPress, Sonarr et compagnie, Plex, Jellyfin.
  /^(wp-)?config\.(php|xml)$/i,
  /^(settings(\.old)?\.json|Preferences\.xml|rclone\.conf|nzbget\.conf|qBittorrent.*\.conf|key-[0-9a-f-]{36}\.xml)$/i,
  /^passwordreset/i,
]
/** Les sauvegardes, où qu'elles soient : on regarde, on n'écrit pas. */
export const SAUVEGARDE = /^(backups?|sauvegardes(-.+)?)$/i
const AILLEURS = new Set(['lost+found', 'vaultwarden'])

/** Un nom qu'on ne montre pas : tout ce qui commence par un point (.ssh, .env, .claude, ._x, .DS_Store) et les secrets. */
export const cache = (nom: string): boolean => nom.startsWith('.') || AILLEURS.has(nom) || SECRETS.some((r) => r.test(nom))

/** Pour chercher : sans accents ni majuscules. */
export const plier = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae')
