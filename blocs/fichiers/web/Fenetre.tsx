/** Une fenêtre d'Orbite par-dessus la page : Échap ou un toucher à côté la ferme, le clavier y reste. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@orbite/core'

const pile: symbol[] = []

export function Fenetre({ titre, onFermer, onTouche, className = '', outils, children }: { titre: string; onFermer: () => void; onTouche?: (e: KeyboardEvent) => void; className?: string; outils?: ReactNode; children: ReactNode }) {
  const boite = useRef<HTMLElement>(null)
  const [avant] = useState(() => document.activeElement as HTMLElement | null)
  const f = useRef({ onFermer, onTouche })
  f.current = { onFermer, onTouche }
  useEffect(() => {
    const moi = Symbol()
    pile.push(moi)
    if (!boite.current?.contains(document.activeElement)) boite.current?.focus({ preventScroll: true })
    const touche = (e: KeyboardEvent) => {
      if (pile.at(-1) !== moi) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        return f.current.onFermer()
      }
      if (e.key === 'Tab') {
        const l = [...(boite.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input, [tabindex="0"], video, audio') ?? [])]
        const bout = e.shiftKey ? l[0] : l.at(-1)
        const dehors = !boite.current?.contains(document.activeElement)
        if (l.length && (dehors || document.activeElement === bout || (e.shiftKey && document.activeElement === boite.current))) {
          e.preventDefault()
          ;(e.shiftKey ? l.at(-1)! : l[0]).focus()
        }
        return
      }
      f.current.onTouche?.(e)
    }
    // En capture sur window : avant les raccourcis de la page dessous (Échap y interromprait Claude).
    addEventListener('keydown', touche, true)
    return () => {
      removeEventListener('keydown', touche, true)
      pile.splice(pile.indexOf(moi), 1)
      avant?.focus?.({ preventScroll: true })
    }
  }, [avant])
  return createPortal(
    <div className="fi-voile" data-keep-esc onMouseDown={(e) => e.target === e.currentTarget && onFermer()}>
      <section ref={boite} className={`pane flush fi-fenetre ${className}`} role="dialog" aria-modal="true" aria-label={titre} tabIndex={-1}>
        <div className="pane-h">
          <button type="button" className="fi-fermer" aria-label="Fermer" onClick={onFermer}>
            <Icon name="x" />
          </button>
          <h3>{titre}</h3>
          {outils}
        </div>
        {children}
      </section>
    </div>,
    document.body,
  )
}
