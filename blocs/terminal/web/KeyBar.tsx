import { useEffect, useState } from 'react'
import { arrowSeq, KEYS } from './keys.ts'

/** Vrai sur un écran tactile (iPhone, iPad) : on y montre la barre de touches. */
export function useCoarsePointer(): boolean {
  const q = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  const [coarse, setCoarse] = useState(q)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const m = matchMedia('(pointer: coarse)')
    const f = () => setCoarse(m.matches)
    m.addEventListener?.('change', f)
    return () => m.removeEventListener?.('change', f)
  }, [])
  return coarse
}

/**
 * Barre de touches au-dessus du clavier de l'iPhone : esc, ctrl (collant), tab, flèches, ^C, | ~ /.
 * Les boutons ne prennent jamais le focus (le clavier reste ouvert sur le terminal).
 */
export function KeyBar(props: { onKey: (seq: string) => void; ctrl: boolean; onCtrl: (on: boolean) => void; appCursor?: () => boolean }) {
  const { onKey, ctrl, onCtrl, appCursor } = props
  return (
    <div className="keys" role="toolbar" aria-label="Touches du terminal">
      {KEYS.map((k) => (
        <button
          key={k.label}
          type="button"
          aria-label={k.aria}
          aria-pressed={k.ctrl ? ctrl : undefined}
          className={k.ctrl && ctrl ? 'on' : undefined}
          tabIndex={-1}
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (k.ctrl) return onCtrl(!ctrl)
            const seq = k.arrow ? arrowSeq(k.arrow, appCursor?.() ?? false) : k.seq!
            onKey(seq)
          }}
        >
          {k.label}
        </button>
      ))}
    </div>
  )
}
