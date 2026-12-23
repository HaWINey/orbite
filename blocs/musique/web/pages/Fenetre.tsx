/** Une fenêtre par-dessus la page : centrée sur Mac, plein écran sur téléphone. Le focus y reste ; Échap ferme. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '@orbite/core'

/** La hauteur vraiment visible : sur l'iPhone, le clavier recouvre la page sans la réduire. */
function useVisible(): { height: number; top: number } | undefined {
  const [v, setV] = useState<{ height: number; top: number }>()
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const f = () => setV({ height: vv.height, top: vv.offsetTop })
    f()
    vv.addEventListener('resize', f)
    vv.addEventListener('scroll', f)
    return () => {
      vv.removeEventListener('resize', f)
      vv.removeEventListener('scroll', f)
    }
  }, [])
  return v
}

export const tactile = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

export function Fenetre({ titre, sous, image, fermer, children, pied }: { titre: string; sous?: string; image?: ReactNode; fermer: () => void; children: ReactNode; pied?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  const vue = useVisible()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // Sur téléphone, un champ choisi d'office ferait monter le clavier par-dessus la liste.
    const premier = el.querySelector<HTMLElement>(tactile() ? '[data-focus-tactile]' : '[data-focus]')
    ;(premier ?? el).focus()
  }, [])
  const touche = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      return fermer()
    }
    if (e.key !== 'Tab') return
    const l = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href]') ?? [])]
    const [a, z] = [l[0], l[l.length - 1]]
    const ici = document.activeElement
    if (e.shiftKey ? ici === a || ici === ref.current : ici === z) {
      e.preventDefault()
      ;(e.shiftKey ? z : a)?.focus()
    }
  }
  return (
    <div className="mu-voile fen" style={vue} onMouseDown={(e) => e.target === e.currentTarget && fermer()}>
      <div ref={ref} className="mu-fen" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} data-keep-esc="" onKeyDown={touche}>
        <header>
          {image}
          <span>
            <h2 id={id}>{titre}</h2>
            {sous && <small>{sous}</small>}
          </span>
          <button type="button" className="mu-ic" aria-label="Fermer" onClick={fermer}>
            <Icon name="x" />
          </button>
        </header>
        <div className="mu-fen-corps">{children}</div>
        {pied && <footer>{pied}</footer>}
      </div>
    </div>
  )
}
