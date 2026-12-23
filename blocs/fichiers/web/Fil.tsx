import { Fragment, useEffect, useRef } from 'react'
import { Icon } from '@orbite/core'
import type { Racine } from '../server/types.ts'

/** Le fil d'Ariane : chaque dossier au-dessus est à un toucher. */
export function Fil({ chemin, racines, onAller }: { chemin: string; racines?: Racine[]; onAller: (chemin: string) => void }) {
  const parts = chemin.split('/').filter(Boolean)
  const nav = useRef<HTMLElement>(null)
  // Un long chemin : on voit la fin, là où il est.
  useEffect(() => {
    if (nav.current) nav.current.scrollLeft = nav.current.scrollWidth
  }, [chemin])
  return (
    <nav className="fi-fil" aria-label="Où je suis" ref={nav}>
      {parts.map((p, i) => {
        const nom = i ? p : (racines?.find((r) => r.id === p)?.label ?? p)
        return (
          <Fragment key={i}>
            {i > 0 && <Icon name="chev" />}
            {i < parts.length - 1 ? (
              <button type="button" onClick={() => onAller(parts.slice(0, i + 1).join('/'))}>
                {nom}
              </button>
            ) : (
              <b aria-current="page">{nom}</b>
            )}
          </Fragment>
        )
      })}
    </nav>
  )
}
