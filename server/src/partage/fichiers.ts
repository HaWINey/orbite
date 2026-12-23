/** Noms de fichiers reçus de l'extérieur, et en-têtes sûrs pour montrer un fichier dans la page. */
import { extname } from 'node:path'

const MAX_NAME = 120

/** Un nom de fichier sûr : seulement le dernier morceau, sans contrôle, sans « - » ni « . » au début. */
export function safeFileName(raw: string): string {
  const last = String(raw ?? '')
    .split(/[\\/]/)
    .pop()!
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '-')
    .trim()
    .replace(/^[-.\s]+/, '')
  if (!last) return 'fichier'
  if (last.length <= MAX_NAME) return last
  const ext = extname(last).slice(0, 16)
  return last.slice(0, MAX_NAME - ext.length) + ext
}

/** En-têtes de sécurité : le contenu ne peut ni lire Orbite, ni appeler le réseau, ni naviguer la page. */
export function previewHeaders(kind: string): Record<string, string> {
  const h: Record<string, string> = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
  if (kind === 'html') {
    h['Content-Security-Policy'] = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src 'none'; form-action 'none'"
  } else if (kind === 'image') {
    h['Content-Security-Policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'"
  }
  return h
}
