import { J, instant, jourDe, lundi, plus } from '../temps.ts'
import { heure, jourLong, type Item } from './outils.ts'

export const joursDuMois = (jour: string) => {
  const d = lundi(`${jour.slice(0, 7)}-01`)
  const l = Array.from({ length: 42 }, (_, i) => plus(d, i))
  return l[35].slice(0, 7) === jour.slice(0, 7) ? l : l.slice(0, 35)
}

export function Mois({ jour, items, now, versJour, ouvrir }: { jour: string; items: Item[]; now: number; versJour: (j: string) => void; ouvrir: (i: Item) => void }) {
  return (
    <div className="agenda-mois">
      {['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'].map((x) => <span key={x} className="n">{x}</span>)}
      {joursDuMois(jour).map((j) => {
        const j0 = instant(j)
        const l = items.filter((x) => x.debut < j0 + J && x.fin > j0)
        return (
          <div key={j} className={['c', j.slice(0, 7) !== jour.slice(0, 7) && 'hors', j === jourDe(now) && 'auj'].filter(Boolean).join(' ')}>
            <button type="button" className="d" aria-label={`${jourLong(j)}, ${l.length} élément${l.length > 1 ? 's' : ''}`} onClick={() => versJour(j)}>{+j.slice(8)}</button>
            {l.slice(0, 4).map((x) => (
              <button key={x.cle} type="button" className={`agenda-puce ${x.sorte}`} onClick={() => ouvrir(x)} title={x.titre} disabled={x.sorte === 'chantier'}>
                {!x.journee && <i>{heure(x.debut)}</i>} {x.titre}
              </button>
            ))}
            {l.length > 4 && <button type="button" className="agenda-lien" onClick={() => versJour(j)}>+ {l.length - 4}</button>}
          </div>
        )
      })}
    </div>
  )
}
