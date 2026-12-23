import { useEffect, type ReactNode, type RefObject } from 'react'
import { Btn, Icon } from '@orbite/core'

/** La fenêtre par-dessus la page : une fiche de titre ou de personne. `cle` change = on repart du haut. */
export function Boite({ nom, cle, boite, onFermer, onRetour, children }: { nom: string; cle: string; boite: RefObject<HTMLDivElement>; onFermer: () => void; onRetour?: () => void; children: ReactNode }) {
  useEffect(() => {
    boite.current?.focus()
    boite.current?.scrollTo?.({ top: 0 })
  }, [cle, boite])
  return (
    <div className="cine-voile" onClick={(e) => e.target === e.currentTarget && onFermer()}>
      <div
        className="cine-fiche" role="dialog" aria-modal="true" aria-label={nom} tabIndex={-1} ref={boite}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onFermer() }
          if (e.key !== 'Tab') return
          const l = [...boite.current!.querySelectorAll<HTMLElement>('button:not(:disabled), select, input, iframe')]
          const but = e.shiftKey ? l[0] : l[l.length - 1]
          if (l.length && (document.activeElement === but || (e.shiftKey && document.activeElement === boite.current))) { e.preventDefault(); (e.shiftKey ? l[l.length - 1] : l[0]).focus() }
        }}
      >
        <button type="button" className="cine-x" aria-label="Fermer" onClick={onFermer}><Icon name="x" /></button>
        {onRetour && <div className="cine-retour"><Btn ghost icon="back" onClick={onRetour}>Retour</Btn></div>}
        {children}
      </div>
    </div>
  )
}

/** En attendant la fiche ; si elle rate, de quoi la redemander. */
export function Attente({ err, onEssai }: { err: string; onEssai: () => void }) {
  return (
    <div className="cine-attente" role="status">
      <p>{err || 'J’ouvre la fiche…'}</p>
      {err && <Btn icon="restart" onClick={onEssai}>Réessayer</Btn>}
    </div>
  )
}
