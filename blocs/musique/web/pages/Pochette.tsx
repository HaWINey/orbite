/** Une pochette : l'image du serveur, ou un petit tableau en pixels dessiné à partir du nom. */
import { memo, useState } from 'react'
import { pochette } from '../api.ts'
import { N, dessin } from './dessin.ts'

export function Pixels({ nom, plein }: { nom: string; plein?: boolean }) {
  return (
    <svg className="mu-pixels" viewBox={`0 0 ${N} ${N}`} shapeRendering="crispEdges" preserveAspectRatio={plein ? 'xMidYMid slice' : undefined} aria-hidden="true">
      {dessin(nom).map((t) => (
        <path key={t.c} d={t.d} style={{ fill: `var(--${t.c})` }} />
      ))}
    </svg>
  )
}

type Props = {
  /** Sert au dessin quand il n'y a pas d'image. */
  nom: string
  /** L'id d'image de la bibliothèque. */
  image?: string
  /** Une adresse complète (catalogue), au lieu d'un id. */
  url?: string
  taille?: 96 | 300 | 800
  classe?: string
}

export const Pochette = memo(function Pochette({ nom, image, url, taille = 300, classe }: Props) {
  const src = url ?? (image ? pochette(image, taille) : undefined)
  const [rate, setRate] = useState<string>()
  const [vue, setVue] = useState<string>()
  return (
    <span className={`mu-pochette ${classe ?? ''}`}>
      {src && rate !== src ? (
        <img src={src} alt="" decoding="async" draggable={false} className={vue === src ? 'vue' : undefined} onLoad={() => setVue(src)} onError={() => setRate(src)} />
      ) : (
        <Pixels nom={nom} />
      )}
    </span>
  )
})

/** Le fond d'un en-tête : la même pochette, agrandie jusqu'à voir ses pixels, fondue dans la page. */
export function Fond({ nom, image, url }: { nom: string; image?: string; url?: string }) {
  const src = url ?? (image ? pochette(image, 96) : undefined)
  const [rate, setRate] = useState<string>()
  return (
    <span className="mu-fond" aria-hidden="true">
      {src && rate !== src ? <img src={src} alt="" draggable={false} onError={() => setRate(src)} /> : <Pixels nom={nom} plein />}
    </span>
  )
}
