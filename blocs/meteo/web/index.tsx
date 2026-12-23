import { useEffect, useState } from 'react'
import { Dot, EmptyState, Icon, Pane, capitalize, defineBloc, formatHour, navigate, sessionHref, useTopic } from '@orbite/core'
import type { Etat, Jour } from '../types.ts'
import { DessinCiel } from './Dessin.tsx'
import { CIEL, annonces, heure, nomJour, quantite, soleil } from './phrases.ts'
import { assistant } from './ordres.ts'
import './meteo.css'

const HREF = sessionHref('meteo', 'semaine')
const VIEUX = 60 * 60_000

function useMaintenant(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return now
}

const estNuit = (jours: Jour[], ms: number) => !jours.some((j) => ms >= j.lever && ms < j.coucher)

/** Température, ce qui s'en vient, le soleil : la même chose sur la Maison et en pleine page. */
function Resume({ etat, now }: { etat: Etat; now: number }) {
  const a = etat.actuel!
  const s = soleil(etat.jours, now)
  return (
    <>
      <div className="meteo-la">
        <DessinCiel ciel={a.ciel} nuit={estNuit(etat.jours, now)} />
        <span className="big">{a.temp}°</span>
        <span className="tx">
          <b>{CIEL[a.ciel]}</b>
          <span>ressenti {a.ressenti}° · <span className="meteo-vent">vent {a.vent} km/h</span></span>
        </span>
      </div>
      <div className="meteo-annonces">
        {annonces(etat, now).map((x) => (
          <div key={x.cle} className={x.type === 'verglas' ? 'meteo-annonce verglas' : 'meteo-annonce'}>
            <b>{x.texte}</b>
            {x.detail && <span>{x.detail}</span>}
          </div>
        ))}
      </div>
      {s && (
        <div className="meteo-soleil">
          <Icon name="sun" />
          <span>Lever <b>{heure(s.jour.lever)}</b></span>
          <span>Coucher <b>{heure(s.jour.coucher)}</b></span>
          <span className="suite">{s.suite}</span>
        </div>
      )}
      {etat.lu !== null && now - etat.lu > VIEUX && (
        <div className="meteo-vieux">
          <Dot tone="warn" />
          <span>Le service météo ne répond plus : prévision de {formatHour(etat.lu)}.</span>
        </div>
      )}
    </>
  )
}

function Attente({ etat }: { etat: Etat | undefined }) {
  return <EmptyState icon="sun">{etat?.erreur ? 'Le service météo ne répond pas. Nouvel essai dans une minute.' : 'Lecture de la météo…'}</EmptyState>
}

function Card() {
  const etat = useTopic<Etat>('meteo:etat')
  const now = useMaintenant()
  return (
    <Pane title="Météo" aside={etat?.lieu} action={{ label: '7 jours', href: HREF }}>
      {etat?.actuel ? <Resume etat={etat} now={now} /> : <Attente etat={etat} />}
    </Pane>
  )
}

function Full(_: { id: string }) {
  const etat = useTopic<Etat>('meteo:etat')
  const now = useMaintenant()
  if (!etat?.actuel) return <div className="meteo-full"><Attente etat={etat} /></div>
  const heures = etat.heures.filter((h) => h.at + 3_600_000 > now).slice(0, 24)
  return (
    <div className="meteo-full">
      <Pane title="Météo" aside={etat.lieu}>
        <Resume etat={etat} now={now} />
      </Pane>
      <Pane title="Prochaines 24 h">
        <div className="meteo-heures" tabIndex={0} role="group" aria-label="Heure par heure">
          {heures.map((h) => (
            <div key={h.at} className="meteo-heure">
              <span>{heure(h.at)}</span>
              <DessinCiel petit ciel={h.ciel} nuit={estNuit(etat.jours, h.at)} label={CIEL[h.ciel]} />
              <b>{h.temp}°</b>
              <span>{h.prob >= 10 ? `${h.prob} %` : '\u00a0'}</span>
            </div>
          ))}
        </div>
      </Pane>
      <Pane title="7 jours" aside="Open-Meteo">
        {etat.jours.map((j) => (
          <div key={j.at} className="meteo-jour">
            <DessinCiel petit ciel={j.ciel} />
            <span className="tx">
              <b>{capitalize(nomJour(j.at, now))}</b>
              <span>{[CIEL[j.ciel], quantite(j)].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="sol">{heure(j.lever)} → {heure(j.coucher)}</span>
            <span className="t"><b>{j.max}°</b> {j.min}°</span>
          </div>
        ))}
      </Pane>
    </div>
  )
}

export default defineBloc({
  name: 'meteo',
  title: 'Météo',
  icon: 'sun',
  place: 'serveur',
  order: 5,
  hauteur: 1,
  Card,
  Full,
  sessionKind: 'meteo',
  assistant,
  sessionTitle: () => 'Météo',
  commands: [{ label: 'Météo : les 7 prochains jours', hint: 'pluie, neige, soleil', run: () => navigate(HREF) }],
})
