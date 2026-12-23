/**
 * Mac : glisser deux doigts sur le trackpad pour revenir en arrière (vers la droite) ou avancer (vers la gauche).
 * Le geste du navigateur ne passe pas partout (vues qui gardent leur défilement, app installée) : Orbite fait le sien,
 * et retient celui du navigateur pour ne jamais reculer deux fois.
 */
import { useEffect } from 'react'
import { navigate } from '../core/route.ts'

export const GLISSE_PX = 140
const PAUSE = 160 // ms sans mouvement : le geste (et son élan) est fini
const ATTENTE = 350 // ms pour voir si l'historique a bougé

/** Un élément sous le pointeur peut-il encore défiler de ce côté ? Alors le geste est à lui. */
function defile(cible: EventTarget | null, dx: number): boolean {
  for (let el = cible instanceof Element ? cible : null; el && el !== document.documentElement; el = el.parentElement) {
    const reste = el.scrollWidth - el.clientWidth
    if (reste <= 1 || !/auto|scroll/.test(getComputedStyle(el).overflowX)) continue
    if (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft < reste - 1) return true
  }
  return false
}

function reculer() {
  const ici = location.hash
  history.back()
  // Page ouverte directement (notification, lien) : rien derrière, on va à la Maison.
  setTimeout(() => location.hash === ici && navigate('#/'), ATTENTE)
}

export function useTrackpad() {
  useEffect(() => {
    let total = 0
    let etat: 'libre' | 'glisse' | 'ignore' = 'libre'
    let fin: ReturnType<typeof setTimeout> | undefined
    const roue = (e: WheelEvent) => {
      clearTimeout(fin)
      fin = setTimeout(() => ((etat = 'libre'), (total = 0)), PAUSE)
      if (etat === 'libre') {
        if (!e.deltaX && !e.deltaY) return
        const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY)
        const libre = horizontal && !e.defaultPrevented && !e.ctrlKey && !e.shiftKey && e.deltaMode === 0 && !defile(e.target, e.deltaX)
        etat = libre ? 'glisse' : 'ignore'
      }
      if (etat !== 'glisse') return
      if (e.cancelable) e.preventDefault()
      if (!Number.isFinite(total)) return // déjà fait : le reste est l'élan du trackpad
      total += e.deltaX
      if (Math.abs(total) < GLISSE_PX) return
      if (total < 0) reculer()
      else history.forward()
      total = Infinity
    }
    // Un terminal (data-keep-esc) avale la molette : on lit le geste avant lui. Ailleurs, la vue passe d'abord.
    const chezLui = (e: WheelEvent) => e.target instanceof Element && !!e.target.closest('[data-keep-esc]')
    const avant = (e: WheelEvent) => chezLui(e) && roue(e)
    const apres = (e: WheelEvent) => !chezLui(e) && roue(e)
    addEventListener('wheel', avant, { passive: false, capture: true })
    addEventListener('wheel', apres, { passive: false })
    return () => {
      removeEventListener('wheel', avant, { capture: true })
      removeEventListener('wheel', apres)
      clearTimeout(fin)
    }
  }, [])
}
