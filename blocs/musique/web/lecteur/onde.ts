/** Le spectre d'une chanson, calculé d'avance par le serveur : chargé une fois, lu à la position de l'audio. */
import { useEffect, useState } from 'react'
import type { Onde } from '../../types.ts'
import { lire } from '../api.ts'

export type Spectre = { ips: number; bandes: number; images: number; v: Uint8Array }
export type EtatOnde = { etat: 'calcul' } | { etat: 'prete'; onde: Spectre } | { etat: 'absente' }

export function decoder(o: Onde): Spectre {
  const b = atob(o.d)
  const v = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) v[i] = b.charCodeAt(i)
  return { ips: o.ips, bandes: o.bandes, images: Math.floor(v.length / o.bandes), v }
}

/** Les hauteurs (0 à 1) à `t` secondes, entre deux images. */
export function hauteurs(o: Spectre, t: number, sortie: Float32Array): Float32Array {
  const x = Math.max(0, Math.min(t * o.ips, o.images - 1))
  const i = Math.floor(x)
  const r = x - i
  const j = Math.min(i + 1, o.images - 1)
  for (let b = 0; b < o.bandes && b < sortie.length; b++) {
    sortie[b] = (o.v[i * o.bandes + b] * (1 - r) + o.v[j * o.bandes + b] * r) / 255
  }
  return sortie
}

const cache = new Map<string, Promise<Spectre>>()
export function chargerOnde(id: string): Promise<Spectre> {
  const deja = cache.get(id)
  if (deja) return deja
  const p = lire<Onde>(`/onde/${encodeURIComponent(id)}`).then(decoder)
  cache.set(id, p)
  if (cache.size > 4) cache.delete(cache.keys().next().value!)
  p.catch(() => cache.get(id) === p && cache.delete(id))
  return p
}
export const oublierOndes = () => cache.clear()

/** L'onde de la piste en cours. Un échec est réessayé deux fois : le serveur en calcule une seule à la fois. */
export function useOnde(id: string | undefined): EtatOnde {
  const [s, setS] = useState<{ id?: string; e: EtatOnde }>({ e: { etat: 'calcul' } })
  useEffect(() => {
    if (!id) return
    let vivant = true
    let h: ReturnType<typeof setTimeout>
    const essai = (n: number) =>
      chargerOnde(id).then(
        (onde) => vivant && setS({ id, e: { etat: 'prete', onde } }),
        () => {
          if (!vivant) return
          if (n < 2) h = setTimeout(() => essai(n + 1), 6000)
          else setS({ id, e: { etat: 'absente' } })
        },
      )
    void essai(0)
    return () => {
      vivant = false
      clearTimeout(h)
    }
  }, [id])
  if (!id) return { etat: 'absente' }
  return s.id === id ? s.e : { etat: 'calcul' }
}
