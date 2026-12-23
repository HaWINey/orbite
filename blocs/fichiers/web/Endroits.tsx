import { Icon, Meter, Pane, useTopic } from '@orbite/core'
import { genreDe, nomDe, parentDe, type Etat } from '../server/types.ts'
import { ICONE, poids, versFichier } from './api.ts'

/** « NAS / PDF » : l'endroit, puis les `n` derniers dossiers. */
export const sous = (chemin: string, etat: Etat, n = 1) => {
  const [r, ...reste] = parentDe(chemin).split('/')
  return [etat.racines.find((x) => x.id === r)?.label ?? r, ...reste.slice(-n)].filter(Boolean).join(' / ')
}

function Raccourci({ chemin, etat, ici }: { chemin: string; etat: Etat; ici?: boolean }) {
  const g = genreDe(nomDe(chemin))
  return (
    <a className="fi-lien" href={versFichier(chemin)} aria-current={ici ? 'page' : undefined} title={nomDe(chemin)}>
      <Icon name={g === 'autre' ? 'folder' : ICONE[g]} />
      <span>
        <b>{nomDe(chemin)}</b>
        <small>{sous(chemin, etat)}</small>
      </span>
    </a>
  )
}

function Lieux({ etat, chemin }: { etat: Etat; chemin?: string }) {
  return (
    <>
      {etat.racines.map((r) => {
        const pris = r.total ? Math.round((1 - r.libre / r.total) * 100) : 0
        return (
          <a key={r.id} className="fi-lieu" href={versFichier(r.id)} aria-current={chemin === r.id ? 'page' : undefined}>
            <Icon name={r.id === 'maison' ? 'home' : r.id === 'docker' ? 'box' : 'folder'} />
            <b>{r.label}</b>
            <small>{poids(r.libre)} libres</small>
            <Meter pct={pris} label={`${r.label} : ${pris} % utilisé`} tone={pris >= 95 ? 'bad' : pris >= 88 ? 'warn' : undefined} />
          </a>
        )
      })}
    </>
  )
}

/** La colonne de gauche (et l'accueil de l'onglet sur téléphone). */
export function Endroits({ chemin }: { chemin: string }) {
  const etat = useTopic<Etat>('fichiers:etat')
  return (
    <Pane title="Endroits" className="fi-side" flush>
      {etat ? (
        <div className="fi-cote">
          <Lieux etat={etat} chemin={chemin} />
          <a className="fi-lien" href={versFichier('recherche/')} aria-current={chemin.startsWith('recherche/') ? 'page' : undefined}>
            <Icon name="search" />
            <span>
              <b>Chercher partout</b>
            </span>
          </a>
          <a className="fi-lien" href={versFichier('corbeille')} aria-current={chemin === 'corbeille' ? 'page' : undefined}>
            <Icon name="trash" />
            <span>
              <b>Corbeille</b>
            </span>
            {etat.corbeille > 0 && <small>{etat.corbeille}</small>}
          </a>
          {etat.favoris.length > 0 && <h4>Favoris</h4>}
          {etat.favoris.map((f) => <Raccourci key={f} chemin={f} etat={etat} ici={f === chemin} />)}
          {etat.recents.length > 0 && <h4>Vus récemment</h4>}
          {etat.recents.map((f) => <Raccourci key={f} chemin={f} etat={etat} />)}
        </div>
      ) : (
        <div className="empty fi-mot">Chargement…</div>
      )}
    </Pane>
  )
}

/** La Maison : les endroits, puis les favoris (sinon les derniers vus). */
export function Carte() {
  const etat = useTopic<Etat>('fichiers:etat')
  const l = etat ? (etat.favoris.length ? etat.favoris : etat.recents).slice(0, 4) : []
  return (
    <Pane title="Fichiers" action={{ label: 'ouvrir', href: versFichier(etat?.racines[0]?.id ?? 'nas') }}>
      <div className="fi-carte">
        {etat && <Lieux etat={etat} />}
        {etat && l.map((f) => <Raccourci key={f} chemin={f} etat={etat} />)}
      </div>
    </Pane>
  )
}
