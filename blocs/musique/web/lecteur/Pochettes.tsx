/**
 * La pochette seule, avec celle d'avant et la prochaine déjà chargées de chaque côté : elles suivent le doigt (glisse.ts),
 * puis glissent à leur place. Que des transformations : le téléphone les anime sans redessiner.
 */
import type { CSSProperties, RefObject } from 'react'
import type { PisteCat } from '../../types.ts'
import { cleDe, useLecteurPart } from './moteur.ts'
import { Pochette } from './Pochette.tsx'

export function Pochettes({ tapis, extrait }: { tapis: RefObject<HTMLSpanElement>; extrait: PisteCat | null }) {
  const file = useLecteurPart((e) => e.file)
  const index = useLecteurPart((e) => e.index)
  return (
    <span className="musl-tapis" ref={tapis}>
      {extrait ? (
        <Pochette key={`x${extrait.cat}`} src={extrait.image} nom={extrait.album} taille={800} className="musl-seule" />
      ) : (
        [-1, 0, 1].map((d) => {
          const p = file[index + d]
          return (
            p && (
              <span key={cleDe(p)} className="musl-place" style={{ '--d': d } as CSSProperties} aria-hidden={d !== 0 || undefined}>
                <Pochette id={p.image} nom={p.album ?? p.titre} taille={800} className={d ? undefined : 'musl-seule'} />
              </span>
            )
          )
        })
      )}
    </span>
  )
}
