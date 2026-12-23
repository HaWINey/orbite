/** Les icônes qui manquent au kit d'Orbite, au même trait. */
import type { ReactElement } from 'react'

const P: Record<string, ReactElement> = {
  coeur: <path d="M12 20S4 15 4 9.2A4.2 4.2 0 0112 7.4a4.2 4.2 0 018 1.8C20 15 12 20 12 20z" />,
  melange: <path d="M3 7h3.5c5 0 6 10 11 10H21M3 17h3.5c1.9 0 3.2-1.4 4.4-3.1M13.3 9.8C14.4 8.3 15.6 7 17.5 7H21M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5" />,
  points: <path d="M5 12h.01M12 12h.01M19 12h.01" style={{ strokeWidth: 3.2 }} />,
  pause: <path d="M8 5v14M16 5v14" style={{ strokeWidth: 3 }} />,
  suivant: <><path d="M6 5.5v13l10-6.5z" style={{ fill: 'currentColor' }} /><path d="M19 5v14" /></>,
  ensuite: <path d="M4 6h11M4 12h7M4 18h7M15 11l6 4-6 4z" />,
  file: <path d="M4 6h16M4 12h10M4 18h10M18 13v7M14.5 16.5h7" />,
  disque: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /><path d="M12 6a6 6 0 016 6" /></>,
  poignee: <path d="M5 9h14M5 15h14" />,
  monter: <path d="M12 19V6M6 11.5L12 5.5l6 6" />,
  descendre: <path d="M12 5v13M6 12.5l6 6 6-6" />,
  radio: <><circle cx="12" cy="12" r="2" style={{ fill: 'currentColor' }} /><path d="M8 16a5.7 5.7 0 010-8M16 8a5.7 5.7 0 010 8M5 19a10 10 0 010-14M19 5a10 10 0 010 14" /></>,
  planete: <><circle cx="12" cy="12" r="5" /><path d="M7.4 14.2c-3 1.9-4.9 3.7-4.4 4.6.8 1.3 6-.4 11.1-3.8s8.3-7.3 7.5-8.6c-.5-.9-3-.4-6.2 1" /></>,
  artiste: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c1-4 4-6 7.5-6s6.5 2 7.5 6" /></>,
  liste: <><path d="M4 6h12M4 11h12M4 16h7" /><circle cx="16" cy="18" r="2" /><path d="M18 18v-7l3 1" /></>,
}

export function Icone({ nom, className = 'i' }: { nom: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      {P[nom]}
    </svg>
  )
}

/** Un triangle plein : « lire ». */
export const Lire = ({ className = 'i' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true" style={{ fill: 'currentColor' }}>
    <path d="M7 4.5v15l12-7.5z" />
  </svg>
)

/** Trois petites barres qui dansent : ce titre joue. */
export const Barres = ({ joue }: { joue: boolean }) => (
  <span className={joue ? 'mu-barres joue' : 'mu-barres'} role="img" aria-label={joue ? 'En lecture' : 'En pause'}>
    <i />
    <i />
    <i />
  </span>
)
