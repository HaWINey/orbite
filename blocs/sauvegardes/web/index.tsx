import { ActButton, Btn, Dot, EmptyState, Meter, Pane, Row, defineBloc, formatHour, getLink, navigate, sessionHref, useTopic } from '@orbite/core'
import type { Etat, Jour, SourceEtat, Statut } from '../server/types.ts'
import { ilYa, jourCourt, quandCourt } from './quand.ts'
import './sauvegardes.css'

const TOPIC = 'sauvegardes:etat'
const FULL = sessionHref('sauvegardes', 'nas')

type Tone = 'ok' | 'warn' | 'bad'
const TON: Record<Statut, Tone> = { ok: 'ok', vieille: 'warn', echec: 'bad', inconnue: 'warn', illisible: 'warn' }
const LIBELLE: Record<Statut, string> = {
  ok: 'à jour',
  vieille: 'trop vieille',
  echec: 'échec',
  inconnue: 'jamais vue',
  illisible: 'journal illisible',
}

/** Ce qu'une source dit en une ligne, selon son état. */
function enBref(s: SourceEtat): string {
  switch (s.statut) {
    case 'echec':
      return s.derniereErreur?.msg ?? 'échec'
    case 'vieille':
      return `${s.derniereReussite ? ilYa(s.derniereReussite) : 'trop vieille'} · seuil ${s.seuilHeures} h`
    case 'illisible':
      return s.erreurLecture ?? 'journal illisible'
    case 'inconnue':
      return 'aucune réussite dans le journal'
    default:
      return s.detail ?? 'à jour'
  }
}

function Card() {
  const e = useTopic<Etat>(TOPIC)
  return (
    <Pane title="Sauvegardes" aside="NAS" action={{ label: 'détails', href: FULL }}>
      {!e ? (
        <EmptyState icon="clock">En attente du serveur…</EmptyState>
      ) : (
        <div className="rows sv-rows">
          {e.sources.map((s) => (
            <Row
              key={s.id}
              dot={TON[s.statut]}
              tone={s.statut === 'echec' ? 'bad' : undefined}
              title={s.titre}
              sub={enBref(s)}
              href={FULL}
              right={<span className="sv-quand">{s.derniereReussite ? quandCourt(s.derniereReussite) : '—'}</span>}
            />
          ))}
          {e.sans.length > 0 && (
            <Row dot="warn" title={e.sans.join(', ')} sub="aucune sauvegarde connue" href={e.planifierHref} right={<span className="sv-quand">planifier</span>} />
          )}
          {e.sources.length === 0 && e.sans.length === 0 && <EmptyState icon="file">Aucune source réglée.</EmptyState>}
        </div>
      )}
    </Pane>
  )
}

/** Les 14 derniers jours : un carré par jour (réussie, échec, rien). */
function Jours({ jours }: { jours: Jour[] }) {
  const mot = { ok: 'réussie', echec: 'échec', rien: 'rien' } as const
  return (
    <div className="sv-jours">
      {jours.map((j) => (
        <span key={j.jour} className={`sv-j ${j.etat}`} role="img" aria-label={`${jourCourt(j.jour)} : ${mot[j.etat]}`} title={`${jourCourt(j.jour)} : ${mot[j.etat]}`} />
      ))}
    </div>
  )
}

function SourcePane({ s }: { s: SourceEtat }) {
  const age = s.derniereReussite ? Date.now() - s.derniereReussite : undefined
  const fraicheur = age === undefined ? 0 : Math.max(0, Math.min(100, 100 - (age / (s.seuilHeures * 3_600_000)) * 100))
  return (
    <Pane title={s.titre} aside={<><Dot tone={TON[s.statut]} /> {LIBELLE[s.statut]}</>} tone={s.statut === 'echec' ? 'bad' : undefined}>
      <div className="facts">
        <span className="k">Dernière réussite</span>
        <span />
        <span className="v">{s.derniereReussite ? quandCourt(s.derniereReussite) : 'aucune'}</span>
        {s.detail && (
          <>
            <span className="k">Détail</span>
            <span />
            <span className="v">{s.detail}</span>
          </>
        )}
        <span className="k">Seuil</span>
        <span />
        <span className="v">{s.seuilHeures} h</span>
        {s.derniereErreur && (
          <>
            <span className="k">Dernière erreur</span>
            <span />
            <span className={s.statut === 'echec' ? 'v bad' : 'v'}>{quandCourt(s.derniereErreur.at)}</span>
          </>
        )}
      </div>
      {age !== undefined && (
        <div className="sv-frais">
          <span>Fraîcheur</span>
          <Meter pct={fraicheur} label={`fraîcheur ${Math.round(fraicheur)} %`} />
          <span className={s.statut === 'vieille' ? 'v bad' : 'v'}>{ilYa(s.derniereReussite!)}</span>
        </div>
      )}
      {s.statut === 'echec' && s.derniereErreur && <p className="sv-err">{s.derniereErreur.msg}</p>}
      {s.statut === 'illisible' && <p className="sv-err">{s.erreurLecture}</p>}
      <div className="sv-sous">14 derniers jours</div>
      <Jours jours={s.jours} />
      {s.lignes.length > 0 && (
        <pre className="sv-lignes" aria-label={`Dernières lignes du journal pour ${s.titre}`}>
          {[...s.lignes].reverse().map((l) => `${quandCourt(l.at)}  ${l.msg}`).join('\n')}
        </pre>
      )}
    </Pane>
  )
}

function SansPane({ e }: { e: Etat }) {
  const cache = e.plusTardJusqua && e.plusTardJusqua > Date.now()
  return (
    <Pane title="Sans sauvegarde connue" aside={`${e.sans.length}`}>
      <div className="rows">
        {e.sans.map((n) => (
          <Row key={n} dot="warn" title={n} sub="aucune copie connue de sa config" />
        ))}
      </div>
      <div className="btns">
        <Btn icon="clock" onClick={() => navigate(e.planifierHref)}>
          Planifier
        </Btn>
        {cache ? (
          <ActButton topic="sauvegardes" action="rappeler" ghost>
            Rappeler maintenant
          </ActButton>
        ) : (
          <ActButton topic="sauvegardes" action="plusTard" data={{ jours: 7 }} ghost>
            Plus tard
          </ActButton>
        )}
      </div>
      {cache && <p className="sv-note">Rappel caché jusqu'au {quandCourt(e.plusTardJusqua!)}.</p>}
    </Pane>
  )
}

function Full(_: { id: string }) {
  const e = useTopic<Etat>(TOPIC)
  if (!e) {
    return (
      <div className="sv-full">
        <EmptyState icon="clock">En attente du serveur…</EmptyState>
      </div>
    )
  }
  const echecs = e.sources.filter((s) => s.statut === 'echec').length
  const aSurveiller = e.sources.filter((s) => s.statut !== 'ok').length
  const pluriel = (n: number) => (n > 1 ? 's' : '')
  const titre = echecs
    ? `${echecs} sauvegarde${pluriel(echecs)} en échec`
    : aSurveiller
      ? `${aSurveiller} sauvegarde${pluriel(aSurveiller)} à surveiller`
      : 'Tout est sauvegardé'
  const journaux = [...new Set(e.sources.map((s) => s.journal))].join(', ')
  return (
    <div className="sv-full">
      <header className="sv-tete">
        <div>
          <h2 className={echecs ? 'sv-titre bad' : aSurveiller ? 'sv-titre warn' : 'sv-titre'}>{titre}</h2>
          <p>
            Lu à {formatHour(e.maj)}
            {journaux && <> · {journaux}</>}
          </p>
        </div>
        <ActButton topic="sauvegardes" action="relire" ghost>
          Relire
        </ActButton>
      </header>
      <div className="sv-grille">
        {e.sources.map((s) => (
          <SourcePane key={s.id} s={s} />
        ))}
        {e.sans.length > 0 && <SansPane e={e} />}
      </div>
    </div>
  )
}

export default defineBloc({
  name: 'sauvegardes',
  title: 'Sauvegardes',
  icon: 'file',
  place: 'cote',
  order: 40,
  maison: false, // pas de carte sur la Maison : « À toi », la fenêtre Serveur et la palette suffisent
  Card,
  Full,
  sessionKind: 'sauvegardes',
  commands: [
    { label: 'Sauvegardes : voir le détail', hint: 'NAS, base, fichiers, git', run: () => navigate(FULL) },
    {
      label: 'Sauvegardes : relire le journal',
      hint: '~/crm-backup.log',
      run: async () => {
        await getLink().act('sauvegardes', 'relire')
        return 'Journal des sauvegardes relu.'
      },
    },
  ],
})
