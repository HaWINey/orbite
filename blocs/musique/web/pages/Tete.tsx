/** L'en-tête d'un artiste, d'un album ou d'une playlist : grande pochette, nom, chiffres et boutons. */
import type { ReactNode } from 'react'
import { Icon } from '@orbite/core'
import type { Source } from '../../types.ts'
import { bascule, jouer, melanger, useLecteurPart } from '../lecteur/index.ts'
import type { Piste } from '../../types.ts'
import { revenir } from './defile.tsx'
import { Icone, Lire } from './icones.tsx'
import { useFaire } from './menu.tsx'
import { Fond, Pochette } from './Pochette.tsx'

export function Tete(props: { sorte: string; nom: string; image?: string; url?: string; rond?: boolean; parent: string; faits: ReactNode; /** À la place du nom, pendant qu'on le change. */ edition?: ReactNode; children?: ReactNode }) {
  const { sorte, nom, image, url, rond, parent, faits, edition, children } = props
  return (
    <header className={rond ? 'mu-hero rond' : 'mu-hero'}>
      <Fond nom={nom} image={image} url={url} />
      <button type="button" className="mu-retour" aria-label="Revenir en arrière" title="Revenir en arrière" onClick={() => revenir(parent)}>
        <Icon name="back" />
      </button>
      <Pochette nom={nom} image={image} url={url} taille={rond ? 800 : 300} classe="grande" />
      <div className="mu-hero-tx">
        <span className="mu-sorte disp">{sorte}</span>
        {edition || <h1 className={nom.length > 34 ? 'long' : nom.length > 18 ? 'moyen' : undefined}>{nom}</h1>}
        <p>{faits}</p>
        <div className="btns">{children}</div>
      </div>
    </header>
  )
}

const memeSource = (a: Source, b: Source) => a.type === b.type && ('id' in a ? a.id : '') === ('id' in b ? b.id : '')

/** Lire et Mélanger. « Lire » devient « Pause » quand c'est cette source qui joue. */
export function LireMelanger({ pistes, source }: { pistes: Piste[]; source: Source }) {
  const faire = useFaire()
  const ici = useLecteurPart((e) => !!e.piste && memeSource(e.source, source))
  const enLecture = useLecteurPart((e) => e.enLecture)
  if (!pistes.length) return null
  return (
    <>
      <button type="button" className="btn mu-fort" onClick={() => void faire(() => (ici ? bascule() : jouer(pistes, { source })))}>
        {ici && enLecture ? <Icone nom="pause" /> : <Lire />}
        {ici ? (enLecture ? 'Pause' : 'Reprendre') : 'Lire'}
      </button>
      <button type="button" className="btn" onClick={() => void faire(() => melanger(source))}>
        <Icone nom="melange" />
        Mélanger
      </button>
    </>
  )
}
