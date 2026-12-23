/** Formes des sujets du cœur (miroir de server/src/types.ts). */
type AToiButton = { label: string; primary?: boolean; ghost?: boolean }
/** Un bouton « À toi » : il envoie une action (topic/action), ou il ouvre une page d'Orbite (href). */
export type AToiAction =
  | (AToiButton & { topic: string; action: string; data?: unknown; confirm?: string; href?: undefined })
  | (AToiButton & { href: string; topic?: undefined; action?: undefined; data?: undefined; confirm?: undefined })
export type AToiEntry = {
  id: string
  bloc: string
  since: number
  title: string
  /** C'est quoi. */
  detail?: string
  /** Quoi faire. */
  faire?: string
  cachable?: false
  severity: 'ask' | 'fault' | 'caution'
  href?: string
  actions?: AToiAction[]
  notify?: boolean
}
export type BlocStatus = { name: string; title: string; icon: string; order?: number; status: 'ok' | 'error' | 'disabled'; error?: string; server: boolean }
/** Sujet 'core:host' */
export type HostInfo = { user?: string; name: string; bootAt: number; dev: boolean }
