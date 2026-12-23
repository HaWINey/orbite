import { useEffect, useState, type ReactNode } from 'react'
import { Btn } from '@orbite/core'
import type { Episode } from '../server/types.ts'
import { lire } from './lire.ts'
import { date, duree, virgule } from './outils.ts'

function Vue({ e }: { e: Episode }) {
  const [rate, setRate] = useState(false)
  return (
    <span className="cine-img">
      {e.image && !rate ? <img src={e.image} alt="" loading="lazy" decoding="async" onError={() => setRate(true)} /> : <span className="cine-sans">{e.numero}</span>}
      {e.avance ? <span className="cine-avance"><i style={{ width: `${Math.round(e.avance * 100)}%` }} /></span> : null}
    </span>
  )
}

/** Une saison (sa case à cocher en `children`) et ses épisodes, chargés seulement quand on les ouvre. */
export function Saison({ cle, numero, nom, children }: { cle: string; numero: number; nom: string; children: ReactNode }) {
  const [ouverte, setOuverte] = useState(false)
  const [l, setL] = useState<Episode[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!ouverte) return
    let la = true
    setErr('')
    lire<Episode[]>('episodes', { cle, saison: numero }).then((x) => la && setL(x), (e) => la && setErr(e instanceof Error ? e.message : String(e)))
    return () => { la = false }
  }, [ouverte, cle, numero])
  return (
    <div>
      <div className="cine-saison">
        {children}
        <Btn ghost aria-expanded={ouverte} onClick={() => setOuverte(!ouverte)}><span className="sr">{nom} : </span>{ouverte ? 'Fermer' : 'Épisodes'}</Btn>
      </div>
      {ouverte && !l && <p className="cine-mot" role="status">{err || 'Je charge les épisodes…'}</p>}
      {ouverte && l && !l.length && <p className="cine-mot">Aucun épisode annoncé.</p>}
      {ouverte && l && l.length > 0 && (
        <ol className="cine-episodes">
          {l.map((e) => (
            <li key={e.numero}>
              <Vue e={e} />
              <div>
                <span>
                  <b>{e.numero}. {e.titre}</b>
                  <small>{[e.date && (e.aVenir ? `sort le ${date(e.date)}` : date(e.date)), duree(e.duree), e.note && `★ ${virgule(e.note)}`, e.vu ? 'vu' : e.ici && 'dans Plex'].filter(Boolean).join(' · ')}</small>
                </span>
                <p>{e.resume || 'Pas de description pour cet épisode.'}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
