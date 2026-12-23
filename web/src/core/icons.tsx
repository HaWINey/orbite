import type { ReactElement } from 'react'

const P: Record<string, ReactElement> = {
  term: <><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M7 9l3 3-3 3M12 15h5" /></>,
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  send: <path d="M5 12h13M13 6l6 6-6 6" />,
  file: <><path d="M14 3H6v18h12V7z" /><path d="M14 3v4h4" /></>,
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  back: <path d="M15 5l-7 7 7 7" />,
  chev: <path d="M9 6l6 6-6 6" />,
  box: <><path d="M3 7l9-4 9 4v10l-9 4-9-4z" /><path d="M3 7l9 4 9-4M12 11v10" /></>,
  note: <><path d="M5 3h10l4 4v14H5z" /><path d="M9 11h6M9 15h6" /></>,
  bell: <><path d="M6 16V11a6 6 0 0112 0v5l2 2H4z" /><path d="M10 20a2 2 0 004 0" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19" /></>,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  alert: <><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" /></>,
  agenda: <><rect x="3" y="5" width="18" height="16" rx="1" /><path d="M3 10h18M8 3v4M16 3v4M8 14h3M13 14h3M8 17.5h3" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></>,
  folder: <path d="M3 6h7l2 3h9v11H3z" />,
  image: <><rect x="3" y="4" width="18" height="16" rx="1" /><circle cx="8.5" cy="9.5" r="1.6" /><path d="M4 18l5.5-5 3.5 3 3-3 4.5 4" /></>,
  journal: <><path d="M3 5h14v14a2 2 0 002 2H5a2 2 0 01-2-2z" /><path d="M17 9h4v10a2 2 0 01-2 2M6 9h8v4H6zM6 16.5h8" /></>,
  film: <><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M10 9l5 3-5 3z" /></>,
  music: <><path d="M9 17V5l10-2v12" /><circle cx="6.5" cy="17" r="2.5" /><circle cx="16.5" cy="15" r="2.5" /></>,
  down: <path d="M12 4v11M7 10.5l5 5 5-5M4 20h16" />,
  up: <path d="M12 16V5M7 9.5l5-5 5 5M4 20h16" />,
  star: <path d="M12 3.5l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6L3.4 9.8l6-.7z" />,
  grid: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />,
  grip: <path d="M9 5v.01M15 5v.01M9 12v.01M15 12v.01M9 19v.01M15 19v.01" />,
  wide: <path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />,
  list: <path d="M4 6h16M4 12h16M4 18h16" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />,
  pen: <path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" />,
  undo: <path d="M8 5L4 9l4 4M4 9h10a5 5 0 010 10H9" />,
  play: <path d="M7 4.5v15l12-7.5z" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11.5a7 7 0 0014 0M12 18.5V21M9 21h6" /></>,
  stop: <rect x="6" y="6" width="12" height="12" />,
  restart: <><path d="M19.5 12a7.5 7.5 0 11-2.2-5.3" /><path d="M19.5 4v4h-4" /></>,
}

export const ICONS = Object.keys(P)

/** Icône au trait (couleur du texte). Noms : term, spark, plus, search, check, send, file, home, back, chev, box, note, bell, sun, x, alert, clock, folder, image, journal, film, music, down, up, star, grid, list, grip, wide, play, restart, mic, stop, flag. */
export function Icon({ name, className = 'i', label }: { name: string; className?: string; label?: string }) {
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const }
  if (name === 'flag') {
    return (
      <svg className={className} viewBox="0 0 14 16" {...a11y} style={{ fill: 'currentColor', stroke: 'none' }}>
        <path d="M2 1v14" style={{ stroke: 'currentColor', strokeWidth: 1.8, fill: 'none' }} />
        <path d="M2.5 2h9.5l-2.6 3.2L12 8.5H2.5z" />
      </svg>
    )
  }
  return (
    <svg className={className} viewBox="0 0 24 24" {...a11y}>
      {P[name] ?? P.spark}
    </svg>
  )
}

/** Le logo d'Orbite : une planète, son orbite, une lune corail. */
export function Logo() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <ellipse cx="12" cy="12" rx="10" ry="4.2" stroke="currentColor" strokeOpacity=".5" strokeWidth="1.4" transform="rotate(-24 12 12)" />
      <circle cx="12" cy="12" r="3.6" fill="currentColor" />
      <circle className="moon" cx="20.2" cy="8.3" r="1.7" />
    </svg>
  )
}
