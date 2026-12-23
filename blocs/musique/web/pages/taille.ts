import { useSyncExternalStore } from 'react'

const q = () => (typeof matchMedia === 'function' ? matchMedia('(max-width: 759px)') : null)
const abonner = (f: () => void) => {
  const m = q()
  m?.addEventListener?.('change', f)
  return () => m?.removeEventListener?.('change', f)
}
/** Vrai sous 760 px : même limite que le thème. */
export const useTelephone = () => useSyncExternalStore(abonner, () => !!q()?.matches, () => false)
