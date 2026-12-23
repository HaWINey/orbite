import { useEffect, useState } from 'react'
import type { WebBloc } from '../core/blocs.ts'
import { capitalize, greeting, quebecNow } from '../core/time.ts'
import { useTopic } from '../core/runtime.ts'
import type { BlocStatus, HostInfo } from '../core/types.ts'
import { Dot, EmptyState, Pane, Porthole, Waves } from '../core/ui.tsx'
import { AToi, AToiPhone } from './AToi.tsx'
import { BlocBoundary } from './ErrorBoundary.tsx'
import { Grille } from './Grille.tsx'
import type { Tuile } from './rangement.ts'

function Greeting() {
  const host = useTopic<HostInfo>('core:host')
  const [now, setNow] = useState(() => quebecNow())
  useEffect(() => {
    const t = setInterval(() => setNow(quebecNow()), 20_000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="greet">
      <h1>
        {greeting(now.h)} {host?.user && <span className="who">{host.user}</span>}
      </h1>
      <p>{capitalize(now.dateLabel)}</p>
    </div>
  )
}

function Cards({ blocs }: { blocs: WebBloc[] }) {
  return (
    <>
      {blocs.map((b) => {
        const Card = b.Card!
        return (
          <BlocBoundary key={b.name} name={b.title}>
            <Card />
          </BlocBoundary>
        )
      })}
    </>
  )
}

function BlocErrors({ errors }: { errors: BlocStatus[] }) {
  return (
    <>
      {errors.map((e) => (
        <Pane key={e.name} title={e.title} tone="bad" className="blocerr">
          <div className="empty">
            <Dot tone="bad" />
            <span className="d">Ce bloc a planté au démarrage : {e.error}</span>
          </div>
        </Pane>
      ))}
    </>
  )
}

const onglet = (b: WebBloc | undefined) => (b?.tab ? `#/t/${b.name}` : undefined)

/** La Maison : hublot et salutation, « À toi », puis les blocs, rangés comme l’utilisateur le veut (Grille). */
export function Maison({ blocs, errors, ranger }: { blocs: WebBloc[]; errors: BlocStatus[]; ranger: boolean }) {
  const cartes = blocs.filter((b) => b.Card)
  const encours = cartes.filter((b) => b.maison !== false && b.place === 'encours')
  const tuiles: Tuile[] = [
    {
      id: 'encours',
      titre: 'En cours',
      large: true,
      hauteur: 3,
      hauteurSeul: 4,
      colonne: 1,
      ouvre: onglet(encours.find((b) => b.tab)),
      rendu: (
        <Pane title="En cours" className="encours">
          <div className="cards">
            {encours.length ? <Cards blocs={encours} /> : <EmptyState icon="term">Aucune session pour l'instant.</EmptyState>}
          </div>
        </Pane>
      ),
    },
    ...cartes
      .filter((b) => b.place !== 'encours')
      .map((b): Tuile => ({
        id: b.name,
        titre: b.title,
        large: b.large,
        hauteur: b.hauteur,
        colonne: b.colonne ?? (b.place === 'serveur' || b.place === 'cote' ? 3 : 1),
        cacheAuDepart: b.maison === false,
        ouvre: onglet(b),
        rendu: <Cards blocs={[b]} />,
      })),
  ]
  return (
    <main className="home">
      <section className="hero">
        <Waves />
        <div className="clockbox">
          <Porthole size="big" />
          <Greeting />
        </div>
        <AToi />
      </section>
      <AToiPhone />
      {errors.length > 0 && (
        <div className="erreurs">
          <BlocErrors errors={errors} />
        </div>
      )}
      <Grille tuiles={tuiles} ranger={ranger} />
    </main>
  )
}
