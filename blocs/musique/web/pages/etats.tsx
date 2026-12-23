/** Rien, en chargement, en erreur : chaque état a son dessin et dit quoi faire. */
import type { ReactNode } from 'react'
import { Btn, Icon } from '@orbite/core'
import { Pixels } from './Pochette.tsx'

export function Vide({ dessin, titre, children }: { dessin: string; titre: string; children?: ReactNode }) {
  return (
    <div className="mu-vide">
      <span className="mu-pochette"><Pixels nom={dessin} /></span>
      <div>
        <h2>{titre}</h2>
        {children}
      </div>
    </div>
  )
}

export function Erreur({ mot, relire }: { mot: string; relire: () => void }) {
  return (
    <div className="mu-erreur" role="alert">
      <Icon name="alert" />
      <span>{mot}</span>
      <Btn icon="restart" onClick={relire}>
        Réessayer
      </Btn>
    </div>
  )
}

/** La place d'un en-tête et de sa liste, pendant la lecture. */
export function Squelette({ rond }: { rond?: boolean }) {
  return (
    <div className="mu-squelette" aria-busy="true" aria-label="Chargement">
      <div className={rond ? 'mu-hero rond attente' : 'mu-hero attente'}>
        <span className="mu-pochette" />
        <div className="mu-hero-tx">
          <i style={{ width: 90 }} />
          <i className="gros" />
          <i style={{ width: 220 }} />
        </div>
      </div>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="mu-ligne attente nue">
          <span className="mu-no" />
          <span className="mu-titre">
            <i style={{ width: `${52 - ((i * 13) % 24)}%` }} />
          </span>
        </div>
      ))}
    </div>
  )
}
