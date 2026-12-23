import { useEffect, useLayoutEffect, useState } from 'react'
import { isPhase, phaseOf, quebecNow, type Phase } from './time.ts'

const KEY = 'orbite.phase'
const listeners = new Set<() => void>()
let version = 0

/** Change chaque fois que les jetons changent (moment de la journée) : les dessins relisent leurs couleurs. */
export const tokensVersion = () => version

function readFrozen(): Phase | null {
  try {
    const q = new URLSearchParams(location.search).get('ph')
    if (isPhase(q)) return q
    const v = localStorage.getItem(KEY)
    return isPhase(v) ? v : null
  } catch {
    return null
  }
}

/** Fige un moment de la journée (réglage de l’utilisateur), ou null pour suivre l'heure du Québec. */
export function setFrozenPhase(p: Phase | null): void {
  try {
    if (p) localStorage.setItem(KEY, p)
    else localStorage.removeItem(KEY)
  } catch {
    /* stockage indisponible : le réglage ne dure que le temps de la page */
  }
  listeners.forEach((l) => l())
}

export function frozenPhase(): Phase | null {
  return readFrozen()
}

/** Pose data-phase sur <html>. Les fondus (~1 s) ne s'activent qu'après le premier rendu (classe ready). */
export function applyPhase(p: Phase): void {
  const root = document.documentElement
  if (root.dataset.phase !== p) {
    root.dataset.phase = p
    version++
  }
  if (!root.classList.contains('ready')) setTimeout(() => root.classList.add('ready'), 400)
}

/** Le moment de la journée : recalculé chaque minute, ou figé. */
export function usePhase(now: () => Date = () => new Date()): Phase {
  const compute = () => readFrozen() ?? phaseOf(quebecNow(now()).h)
  const [phase, setPhase] = useState<Phase>(compute)
  useEffect(() => {
    const update = () => setPhase(compute())
    listeners.add(update)
    const t = setInterval(update, 30_000)
    return () => {
      listeners.delete(update)
      clearInterval(t)
    }
  }, [])
  useLayoutEffect(() => applyPhase(phase), [phase])
  return phase
}
