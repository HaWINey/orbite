/** Les icônes du bloc Musique, au trait comme celles du kit (24 × 24, couleur du texte). */
import type { ReactElement } from 'react'

const P = {
  lire: <path d="M7 4.5v15l12-7.5z" fill="currentColor" />,
  pause: <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />,
  suivant: <><path d="M5 5v14l10.5-7z" fill="currentColor" /><path d="M18.5 5v14" /></>,
  precedent: <><path d="M19 5v14L8.5 12z" fill="currentColor" /><path d="M5.5 5v14" /></>,
  melange: <path d="M3 7h4l10 10h4M3 17h4l2.6-2.6M14.4 9.6L17 7h4M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5" />,
  repete: <path d="M4 11V7h15M16.5 4.5L19 7l-2.5 2.5M20 13v4H5M7.5 14.5L5 17l2.5 2.5" />,
  repeteUne: <><path d="M4 11V7h15M16.5 4.5L19 7l-2.5 2.5M20 13v4H5M7.5 14.5L5 17l2.5 2.5" /><path d="M11 10.7l1.5-.7v4" /></>,
  coeur: <path d="M12 20L4.5 12.5a4.7 4.7 0 010-6.7 4.7 4.7 0 016.7 0l.8.8.8-.8a4.7 4.7 0 016.7 6.7z" />,
  coeurPlein: <path d="M12 20L4.5 12.5a4.7 4.7 0 010-6.7 4.7 4.7 0 016.7 0l.8.8.8-.8a4.7 4.7 0 016.7 6.7z" fill="currentColor" />,
  file: <path d="M4 6h16M4 11h16M4 16h7M15 14.5v6l5-3z" />,
  son: <path d="M4 9.5v5h4l5 4v-13l-5 4zM16.5 9a4 4 0 010 6M19 6.5a8 8 0 010 11" />,
  muet: <path d="M4 9.5v5h4l5 4v-13l-5 4zM16.5 9.5l5 5M21.5 9.5l-5 5" />,
  poignee: <path d="M5 9h14M5 15h14" />,
  retirer: <path d="M6 6l12 12M18 6L6 18" />,
  vinyle: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.2" /><path d="M12 11.9v.2M6.2 12A5.8 5.8 0 0112 6.2" /></>,
  pochette: <><path d="M4 4h16v16H4z" /><path d="M4 16l5-5 4 4 2.5-2.5L20 17M15 8h.01" /></>,
  onde: <path d="M4 20v-6M8 20V8M12 20v-9M16 20V4M20 20v-8" />,
  playlist: <path d="M4 6h11M4 11h11M4 16h6M15 18.5V8l5-1.5v3M15 18.5a2 2 0 11-4 0 2 2 0 014 0z" />,
  ajouter: <path d="M4 6h16M4 11h16M4 16h7M17 14v7M13.5 17.5h7" />,
  micro: <path d="M9 4h6v9H9zM5.5 11.5a6.5 6.5 0 0013 0M12 18v3" />,
  disque: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /></>,
  points: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth="3" />,
} satisfies Record<string, ReactElement>

export type NomIcone = keyof typeof P

export function Icone({ nom, label }: { nom: NomIcone; label?: string }) {
  return (
    <svg className="i" viewBox="0 0 24 24" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const })}>
      {P[nom]}
    </svg>
  )
}
