import { EmptyState, Meter, Pane, Tide, defineBloc, formatHour, formatSpan, navigate, sessionHref, useTopic } from '@orbite/core'
import { useEffect, useState, type ReactNode } from 'react'
import { axe, charge, debit, environ, heure, indiceDebut, paire, pct } from './format.ts'
import './serveur.css'

/** Miroir de blocs/serveur/server/index.ts (Etat) et mesures.ts (Histoire). */
type Partition = { point: string; taille: number; utilise: number; libre: number }
type Iface = { nom: string; rx: number; tx: number }
export type Etat = {
  coeurs: number
  seuil: number
  bootAt: number
  charge: [number, number, number]
  eleveDepuis: number | null
  habituel: number | null
  memoire: { total: number; utilise: number }
  disques: Partition[]
  reseau: Iface[]
}
export type Histoire = { debut: number; pas: number; l: number[] }

const HREF = sessionHref('serveur', 'charge')
const LABEL = 'Charge du serveur sur 24 heures, dessinée comme une marée'

/** L'heure qui avance (pour « en ligne depuis » et l'axe) : une fois par minute suffit. */
function useMaintenant(ms = 60_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

function useServeur() {
  return { e: useTopic<Etat>('serveur:etat'), h: useTopic<Histoire>('serveur:histoire') }
}

const eleve = (e: Etat) => e.eleveDepuis !== null || e.charge[0] > e.seuil

function Indice({ e }: { e: Etat }) {
  const hab = e.habituel !== null ? `d'habitude autour de ${environ(e.habituel)}` : ''
  if (e.eleveDepuis !== null)
    return <span className="hint warn">Élevée depuis {heure(e.eleveDepuis)}{hab ? `, ${hab}` : ''}.</span>
  return <span className="hint">{hab ? `Calme, ${hab}.` : 'Calme.'}</span>
}

/** La marée : l'historique sysstat + le point « maintenant », la ligne de marée haute au nombre de cœurs. */
function Maree({ e, h, now, grand }: { e: Etat; h?: Histoire; now: number; grand?: boolean }) {
  const hist = h?.l ?? []
  const load = [...hist, e.charge[0]]
  const max = Math.max(Math.ceil((e.coeurs * 4) / 3), Math.ceil(Math.max(...load)) + 1)
  const onset = h ? indiceDebut(e.eleveDepuis, h.debut, h.pas, hist.length) : undefined
  const debut = h && hist.length ? h.debut : now - 86_400_000
  return (
    <>
      <Tide load={load} cap={e.coeurs} hot={e.seuil} max={max} onsetIndex={onset} label={LABEL} className={grand ? 'tide grand' : 'tide'} width={grand ? 360 : 120} height={grand ? 100 : 34} />
      <div className="axis" aria-hidden="true">
        {axe(debut, now).map((x, i) => (
          <span key={i}>{x}</span>
        ))}
      </div>
    </>
  )
}

const total = (r: Iface[], k: 'rx' | 'tx') => r.reduce((s, i) => s + i[k], 0)
const racine = (d: Partition[]) => d.find((p) => p.point === '/') ?? d[0]

function Card() {
  const { e, h } = useServeur()
  const now = useMaintenant()
  if (!e)
    return (
      <Pane title="Serveur" aside="marée de la charge · 24 h" className="srv">
        <EmptyState icon="clock">En attente des mesures du serveur…</EmptyState>
      </Pane>
    )
  const d = racine(e.disques)
  const plein = d ? pct(d.utilise, d.taille) : 0
  return (
    <Pane title="Serveur" aside="marée de la charge · 24 h" className="srv" action={{ label: 'agrandir', href: HREF }}>
      <div className="elev">
        <span className={eleve(e) ? 'big warn' : 'big'}>{charge(e.charge[0])}</span>
        <span className="u">charge (1 min)</span>
        <Indice e={e} />
      </div>
      <Maree e={e} h={h} now={now} />
      <div className="facts">
        <span className="k">Mémoire</span>
        <Meter pct={pct(e.memoire.utilise, e.memoire.total)} label={`Mémoire : ${pct(e.memoire.utilise, e.memoire.total)} %`} />
        <span className="v">{paire(e.memoire.utilise, e.memoire.total)}</span>
        {d && (
          <>
            <span className="k">Disque</span>
            <Meter pct={plein} tone={plein >= 90 ? 'bad' : undefined} label={`Disque ${d.point} : ${plein} %`} />
            <span className={plein >= 90 ? 'v bad' : 'v'}>{paire(d.utilise, d.taille)}</span>
          </>
        )}
        <Voisins now={now} />
      </div>
    </Pane>
  )
}

const dateQc = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Toronto', weekday: 'long', day: 'numeric', month: 'long' })

function Full() {
  const { e, h } = useServeur()
  const now = useMaintenant(10_000)
  if (!e)
    return (
      <div className="srv-full">
        <EmptyState icon="clock">En attente des mesures du serveur…</EmptyState>
      </div>
    )
  const [l1, l5, l15] = e.charge
  return (
    <div className="srv-full">
      <Pane title="Charge" aside={`${e.coeurs} cœurs · marée des 24 h`} className="srv">
        <div className="elev">
          <div className="loads">
            <div>
              <span className={eleve(e) ? 'big warn' : 'big'}>{charge(l1)}</span>
              <span className="u">1 min</span>
            </div>
            <div>
              <span className={l5 > e.seuil ? 'big warn' : 'big'}>{charge(l5)}</span>
              <span className="u">5 min</span>
            </div>
            <div>
              <span className={l15 > e.seuil ? 'big warn' : 'big'}>{charge(l15)}</span>
              <span className="u">15 min</span>
            </div>
          </div>
          <Indice e={e} />
        </div>
        <Maree e={e} h={h} now={now} grand />
      </Pane>
      <div className="grille">
        <Pane title="Machine" className="srv">
          <div className="facts">
            <span className="k">En ligne</span>
            <span />
            <span className="v">depuis {formatSpan(now - e.bootAt)}</span>
            <span className="k">Démarré</span>
            <span />
            <span className="v">
              {dateQc.format(new Date(e.bootAt))}, {heure(e.bootAt)}
            </span>
            <span className="k">Mémoire</span>
            <Meter pct={pct(e.memoire.utilise, e.memoire.total)} label={`Mémoire : ${pct(e.memoire.utilise, e.memoire.total)} %`} />
            <span className="v">{paire(e.memoire.utilise, e.memoire.total)}</span>
            <span className="k">Élevée dès</span>
            <span />
            <span className="v">{charge(e.seuil)}</span>
          </div>
        </Pane>
        <Pane title="Disques" aside={`${e.disques.length} partitions`} className="srv">
          <div className="facts">
            {e.disques.map((d) => {
              const p = pct(d.utilise, d.taille)
              return (
                <Fact key={d.point} k={d.point} pct={p} bad={p >= 90}>
                  {paire(d.utilise, d.taille)}
                </Fact>
              )
            })}
          </div>
        </Pane>
        <Pane title="Réseau" aside="par seconde" className="srv">
          <div className="facts">
            {e.reseau.map((i) => (
              <Fact key={i.nom} k={i.nom}>
                ↓ {debit(i.rx)} · ↑ {debit(i.tx)}
              </Fact>
            ))}
          </div>
        </Pane>
      </div>
    </div>
  )
}

type DockerResume = { ok?: boolean; projets?: Array<{ conteneurs?: Array<{ etat?: string }> }> }
type SauvegardesResume = { sources?: Array<{ titre: string; statut: string; derniereReussite?: number; derniereErreur?: { at: number } }> }
const jourQc = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' })
const quandCourt = (ms: number, now: number) => {
  const j = (x: number) => jourQc.format(new Date(x))
  return j(ms) === j(now) ? `auj. ${formatHour(ms)}` : j(ms) === j(now - 86_400_000) ? `hier ${formatHour(ms)}` : formatHour(ms)
}

/** « CRM · base de données » → « CRM » : la ligne tient à côté des jauges. */
const court = (t: string) => t.split(' · ')[0]

/** Les lignes « Conteneurs » et « Sauvegarde » de la maquette : lues (en lecture seule) des blocs docker et sauvegardes. */
function Voisins({ now }: { now: number }) {
  const dk = useTopic<DockerResume>('docker:etat')
  const sv = useTopic<SauvegardesResume>('sauvegardes:etat')
  const cs = dk?.ok ? (dk.projets ?? []).flatMap((p) => p.conteneurs ?? []) : []
  const marche = cs.filter((c) => c.etat === 'marche').length
  const plantes = cs.filter((c) => c.etat === 'plante' || c.etat === 'boucle').length
  const src = sv?.sources?.[0]
  return (
    <>
      {dk?.ok && (
        <>
          <span className="k">Conteneurs</span>
          <span />
          <a className="v" href={sessionHref('docker', 'tous')}>
            {marche} en marche{plantes > 0 && <> · <span className="bad">{plantes} planté{plantes > 1 ? 's' : ''}</span></>}
          </a>
        </>
      )}
      {src && (
        <>
          <span className="k">Sauvegarde</span>
          <span />
          <a className="v" href={sessionHref('sauvegardes', 'nas')}>
            {src.statut === 'echec' ? (
              <span className="bad">{court(src.titre)} : échec</span>
            ) : src.derniereReussite ? (
              <span className={src.statut === 'vieille' ? 'warn' : undefined}>
                {court(src.titre)} {quandCourt(src.derniereReussite, now)} {src.statut === 'ok' ? '✓' : ''}
              </span>
            ) : (
              <span className="warn">{court(src.titre)} : aucune connue</span>
            )}
          </a>
        </>
      )}
    </>
  )
}

function Fact({ k, pct: p, bad, children }: { k: string; pct?: number; bad?: boolean; children: ReactNode }) {
  return (
    <>
      <span className="k" title={k}>{k}</span>
      {p === undefined ? <span /> : <Meter pct={p} tone={bad ? 'bad' : undefined} label={`${k} : ${p} %`} />}
      <span className={bad ? 'v bad' : 'v'}>{children}</span>
    </>
  )
}

export default defineBloc({
  name: 'serveur',
  title: 'Serveur',
  icon: 'sun',
  place: 'serveur',
  order: 10,
  Card,
  Full,
  sessionKind: 'serveur',
  commands: [{ label: 'Serveur : la charge en grand', hint: 'bloc serveur', run: () => navigate(HREF) }],
})
