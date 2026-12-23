/** Les téléchargements en direct : où en est chaque chanson, d'où elle vient, et quoi faire si ça va mal. */
import { useMemo } from 'react'
import { ActButton, Icon, formatHour } from '@orbite/core'
import type { Demande } from '../../types.ts'
import { jouer } from '../lecteur/index.ts'
import { vers } from '../api.ts'
import { Haut } from './Bibliotheque.tsx'
import { Defile } from './defile.tsx'
import { enRoute, useDemandes } from './demandes.tsx'
import { Vide } from './etats.tsx'
import { Entete } from './Grilles.tsx'
import { Lire } from './icones.tsx'
import { SOURCE, pl } from './mots.ts'
import { Etiquette } from './Pistes.tsx'
import { Pochette } from './Pochette.tsx'

const ETAPES = ['Cherche', 'Télécharge', 'Range', 'Prête'] as const
const RANG: Record<Demande['etat'], number> = { attente: -1, recherche: 0, telecharge: 1, range: 2, prete: 4, echec: -1, annulee: -1 }

/** Une phrase quand le serveur n'en donne pas. */
function phrase(d: Demande): string {
  if (d.detail) return d.detail
  switch (d.etat) {
    case 'attente': return 'Attend son tour, une chanson à la fois'
    case 'recherche': return 'Je cherche la pleine qualité'
    case 'telecharge': return d.source ? `Arrive de ${SOURCE[d.source]}` : 'Arrive'
    case 'range': return 'Je la range dans ta bibliothèque'
    case 'prete': return 'Dans ta bibliothèque'
    case 'echec': return 'Aucune bonne copie trouvée'
    case 'annulee': return 'Tu l’as annulée'
  }
}

function Etapes({ d }: { d: Demande }) {
  const ici = RANG[d.etat]
  return (
    <ol className="mu-etapes" aria-label={`Étape : ${ETAPES[Math.max(0, Math.min(3, ici))]}`}>
      {ETAPES.map((e, i) => {
        const plein = i < ici ? 100 : i === ici ? (d.etat === 'telecharge' ? Math.round((d.progres ?? 0) * 100) : 45) : 0
        return (
          <li key={e} className={i === ici ? 'ici' : i < ici ? 'fait' : undefined}>
            <span className="mu-jauge"><i style={{ width: `${plein}%` }} /></span>
            <small>{i === ici && d.etat === 'telecharge' && d.progres !== undefined ? `${plein} %` : e}</small>
          </li>
        )
      })}
    </ol>
  )
}

function Ligne({ d }: { d: Demande }) {
  const p = d.cat
  const route = enRoute(d.etat)
  const rate = d.etat === 'echec'
  return (
    <li className={['mu-demande', d.etat, route && 'route'].filter(Boolean).join(' ')} aria-label={`${p.titre}, ${p.artiste}`}>
      <span className="mu-demande-img">
        <Pochette nom={p.album || p.titre} url={p.image} classe="mini" />
        {d.piste && (
          <button type="button" aria-label={`Lire ${p.titre}`} onClick={() => jouer([d.piste!], { source: { type: 'liste', nom: 'Téléchargements' } })}>
            <Lire />
          </button>
        )}
      </span>
      <div className="mu-demande-tx">
        <b>{p.titre}</b>
        <span>
          {p.artiste}
          {p.album && <> · <a href={vers(`cat-album:${p.albumCat}`)}>{p.album}</a></>}
        </span>
      </div>
      <div className="mu-demande-etat">
        {route && d.etat !== 'attente' && <Etapes d={d} />}
        <p className={rate ? 'rate' : undefined}>
          {rate && <Icon name="alert" />}
          <span>{d.chercheMieux ? 'Copie YouTube, FLAC encore cherché' : phrase(d)}</span>
        </p>
        <span className="mu-demande-infos">
          {d.qualite && <Etiquette q={d.qualite} />}
          {d.source && !(d.source === 'youtube' && d.qualite) && <small>{SOURCE[d.source]}</small>}
          {!route && <small>{formatHour(d.le)}</small>}
        </span>
      </div>
      <div className="mu-demande-gestes">
        {route && <ActButton ghost icon="x" topic="musique" action="annuler" data={{ id: d.id }}>Annuler</ActButton>}
        {(rate || d.etat === 'annulee') && <ActButton icon="restart" topic="musique" action="reessayer" data={{ id: d.id }}>Réessayer</ActButton>}
        {d.etat === 'prete' && (
          <ActButton ghost topic="musique" action="mauvaise" data={{ id: d.id }} confirm="Refuser ce fichier et chercher une autre version ?">
            Mauvaise version
          </ActButton>
        )}
      </div>
    </li>
  )
}

export function Telechargements() {
  const { liste } = useDemandes()
  const groupes = useMemo(() => {
    const l = liste ?? []
    // La plus récente d'abord partout, sauf l'attente : dans l'ordre où elles vont passer.
    return [
      { titre: 'En cours', l: l.filter((d) => enRoute(d.etat) && d.etat !== 'attente') },
      { titre: 'En attente', l: l.filter((d) => d.etat === 'attente').sort((a, b) => a.le - b.le) },
      { titre: 'À revoir', l: l.filter((d) => d.etat === 'echec') },
      { titre: 'Prêtes', l: l.filter((d) => d.etat === 'prete') },
      { titre: 'Annulées', l: l.filter((d) => d.etat === 'annulee') },
    ].filter((g) => g.l.length)
  }, [liste])
  const route = liste?.filter((d) => enRoute(d.etat)).length ?? 0
  return (
    <>
      <Haut titre="Téléchargements" compte={!liste ? '' : route ? `${pl(route, 'chanson')} en route` : 'rien en route'}>
        <a className="btn" href={vers('recherche')}>
          <Icon name="search" />
          Chercher
        </a>
      </Haut>
      <div className="mu-corps">
        <Defile id="telechargements" pret={!!liste}>
          {!liste ? (
            <p className="mu-rien" role="status">Lecture des téléchargements…</p>
          ) : !liste.length ? (
            <Vide dessin="téléchargements" titre="Rien à télécharger">
              <p>Cherche une chanson que tu n’as pas : elle passe par ici, en pleine qualité d’abord.</p>
              <a className="btn" href={vers('recherche')}>Chercher de la musique</a>
            </Vide>
          ) : (
            groupes.map((g) => (
              <section key={g.titre} className="mu-section" aria-label={g.titre}>
                <Entete titre={g.titre}>
                  <span className="mu-compte">{g.l.length}</span>
                </Entete>
                <ul className="mu-demandes">
                  {g.l.slice(0, 200).map((d) => (
                    <Ligne key={d.id} d={d} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </Defile>
      </div>
    </>
  )
}
