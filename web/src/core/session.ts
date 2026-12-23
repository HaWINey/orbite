/**
 * La barre d'une session pleine page : un Full peut y mettre son titre (au lieu de l'id brut)
 * et une petite pastille d'état (ex. « réfléchit », « attend ta permission »).
 *
 *   useSessionTitle(note.titre)
 *   <SessionStatus><span className="pill calm">enregistré</span></SessionStatus>
 */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type State = { title?: string; slot: HTMLElement | null }
let state: State = { slot: null }
const listeners = new Set<() => void>()
const set = (s: Partial<State>) => {
  state = { ...state, ...s }
  listeners.forEach((f) => f())
}
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f))
const useStore = () => useSyncExternalStore(subscribe, () => state, () => state)

/** Le titre que la vue Full a donné à la barre (lu par le cœur). */
export function useSessionTitleValue(): string | undefined {
  return useStore().title
}

/** Le cœur y attache l'emplacement de la pastille d'état (ref callback sur la barre). */
export function setSessionStatusSlot(el: HTMLElement | null): void {
  if (state.slot !== el) set({ slot: el })
}

/** À appeler dans le Full d'un bloc : le titre de la barre de session (undefined : l'id). Effacé quand la vue se ferme. */
export function useSessionTitle(title: string | undefined): void {
  useEffect(() => {
    set({ title })
  }, [title])
  useEffect(() => () => set({ title: undefined }), [])
}

/** Ce qui est dedans s'affiche dans la barre de session, à droite du titre (une pastille d'état). */
export function SessionStatus({ children }: { children: ReactNode }) {
  const { slot } = useStore()
  return slot ? createPortal(children, slot) : null
}
