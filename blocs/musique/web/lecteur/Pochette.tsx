/** Une pochette : l'image, ou (sans image, ou image perdue) un motif en pixels tiré du nom, toujours le même. */
import { useEffect, useState } from 'react'
import { pochette } from '../api.ts'
import { Pixels } from '../pages/Pochette.tsx'

export type PochetteProps = {
  /** L'id d'image des types (Piste.image, Album.image…). */
  id?: string
  /** Une adresse toute faite (images du catalogue). */
  src?: string
  /** Sert au motif quand il n'y a pas d'image : l'album, sinon le titre. */
  nom: string
  taille?: 96 | 300 | 800
  className?: string
}

export function Pochette({ id, src, nom, taille = 300, className }: PochetteProps) {
  const adresse = src ?? (id ? pochette(id, taille) : undefined)
  const [perdue, setPerdue] = useState(false)
  useEffect(() => setPerdue(false), [adresse])
  return (
    <span className={`musl-pochette${className ? ` ${className}` : ''}`}>
      {adresse && !perdue ? <img src={adresse} alt="" draggable={false} decoding="async" onError={() => setPerdue(true)} /> : <Pixels nom={nom} />}
    </span>
  )
}
