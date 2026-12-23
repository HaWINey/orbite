import { useEffect } from 'react'
import type { WebBloc } from '../core/blocs.ts'
import { navigate } from '../core/route.ts'
import { EmptyState } from '../core/ui.tsx'
import { BlocBoundary } from './ErrorBoundary.tsx'

const editable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || !!el.closest('[data-keep-esc]'))

/** Échap revient à la Maison, sauf si la touche sert à la vue (champ, terminal : data-keep-esc). */
export function useEscapeHome(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || editable(e.target)) return
      navigate('#/')
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [enabled])
}

/** Bord gauche (px) où le glissement doit commencer, et distance horizontale qui ramène à la Maison. */
export const EDGE_PX = 20
export const SWIPE_PX = 80

type Pt = { x: number; y: number }
const point = (e: TouchEvent): Pt | null => {
  const t = e.touches?.[0] ?? e.changedTouches?.[0]
  return t ? { x: t.clientX, y: t.clientY } : null
}

/**
 * iPhone (PWA autonome, sans geste « précédent » natif) : glisser depuis le bord gauche vers la droite revient à la
 * Maison. Le doigt part à moins de 20 px du bord, avance de plus de 80 px vers la droite, plus en largeur qu'en hauteur.
 * Jamais dans une vue qui garde ses gestes (terminal : data-keep-esc).
 */
export function useEdgeSwipeHome(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let start: Pt | null = null
    let last: Pt | null = null
    const down = (e: TouchEvent) => {
      start = last = null
      if ((e.touches?.length ?? 0) !== 1) return
      if (e.target instanceof Element && e.target.closest('[data-keep-esc]')) return
      const p = point(e)
      if (p && p.x <= EDGE_PX) start = last = p
    }
    const move = (e: TouchEvent) => {
      if (!start) return
      if ((e.touches?.length ?? 1) > 1) start = null
      else last = point(e) ?? last
    }
    const up = () => {
      const s = start
      const l = last
      start = last = null
      if (!s || !l) return
      const dx = l.x - s.x
      const dy = l.y - s.y
      if (dx > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) navigate('#/')
    }
    const cancel = () => (start = last = null)
    addEventListener('touchstart', down, { passive: true })
    addEventListener('touchmove', move, { passive: true })
    addEventListener('touchend', up)
    addEventListener('touchcancel', cancel)
    return () => {
      removeEventListener('touchstart', down)
      removeEventListener('touchmove', move)
      removeEventListener('touchend', up)
      removeEventListener('touchcancel', cancel)
    }
  }, [enabled])
}

/** Session pleine page : le Full du bloc dont le sessionKind correspond. */
export function Session({ bloc, id, loaded = true }: { bloc: WebBloc | undefined; id: string; loaded?: boolean }) {
  useEscapeHome(true)
  useEdgeSwipeHome(true)
  if (!bloc?.Full && !loaded) {
    // Appareil neuf : on ne sait pas encore quels blocs sont allumés (core:blocs pas encore reçu).
    return (
      <main className="sess" aria-busy="true">
        <div className="lost">
          <EmptyState icon="clock">Chargement…</EmptyState>
        </div>
      </main>
    )
  }
  if (!bloc?.Full) {
    return (
      <main className="sess">
        <div className="lost">
          <EmptyState icon="alert">Cette session n'existe pas, ou son bloc est éteint.</EmptyState>
        </div>
      </main>
    )
  }
  const Full = bloc.Full
  return (
    <main className="sess">
      <BlocBoundary name={bloc.title}>
        <Full id={id} />
      </BlocBoundary>
    </main>
  )
}
