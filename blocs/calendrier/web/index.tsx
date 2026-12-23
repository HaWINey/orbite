import { useEffect, useRef, useState } from 'react'
import { Btn, ConfirmButton, Dot, EmptyState, Pane, defineBloc, formatHour, navigate, sessionHref, useAct, useTopic } from '@orbite/core'
import './calendrier.css'
import { assistant } from './ordres.ts'
import { Formulaire } from './Formulaire.tsx'
import { Regle } from './Regle.tsx'
import { periodes, quand, relatif } from './temps.ts'
import type { Etat, Lancement, Tache } from './types.ts'

const HREF = sessionHref('calendrier', 'semaine')

/** L'heure qui avance (pour le bateau et les « dans 5 min »). */
function useMaintenant(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

const enErreur = (t: Tache) => t.derniere.etat === 'erreur'

const faitQuoi = (t: Tache) => t.quoi ?? 'Pas encore expliquée : touche pour voir la commande.'

/* ---------- Carte de la Maison : ce que le serveur va faire tout seul, et à quoi ça sert ---------- */

function Ligne({ t, h }: { t: Tache; h: string }) {
  const erreur = enErreur(t)
  return (
    <a className="cal-l" href={sessionHref('calendrier', t.id)}>
      <span className="h">{h}</span>
      <span className="tx">
        <b>
          {erreur && <Dot tone="warn" label="erreur" />}
          {t.nom}
        </b>
        <span className="q">{erreur ? `Erreur au dernier passage. ${faitQuoi(t)}` : faitQuoi(t)}</span>
      </span>
    </a>
  )
}

function Card() {
  const etat = useTopic<Etat>('calendrier:etat')
  const now = useMaintenant()
  // L'entretien d'Ubuntu reste dans la page complète.
  const taches = etat?.taches.filter((t) => t.source !== 'systeme' && t.prochaine !== null) ?? []
  const prochaines = taches.filter((t) => !t.frequente && t.prochaine! < now + 12 * 3_600_000).sort((a, b) => a.prochaine! - b.prochaine!)
  const frequentes = taches.filter((t) => t.frequente)
  return (
    <Pane title="Tâches planifiées" aside="ce que ton serveur fait tout seul" action={{ label: 'tout voir', href: HREF }} className="cal-carte">
      {etat ? (
        <>
          {etat.erreurs.map((e) => (
            <div key={e} className="cal-note bad">
              <Dot tone="bad" />
              <span>{e}</span>
            </div>
          ))}
          <Regle taches={etat.taches} now={now} />
          <div className="cal-ls">
            {prochaines.length === 0 && <div className="cal-vide">Rien de prévu d’ici 12 heures.</div>}
            {prochaines.map((t) => (
              <Ligne key={t.id} t={t} h={quand(t.prochaine!, now)} />
            ))}
            {frequentes.length > 0 && <div className="cal-groupe">Sans arrêt, jour et nuit</div>}
            {frequentes.map((t) => (
              <Ligne key={t.id} t={t} h={t.frequence.includes(',') && t.intervalleMin ? `aux ${t.intervalleMin} min` : t.frequence} />
            ))}
          </div>
        </>
      ) : (
        <EmptyState icon="clock">Lecture des tâches…</EmptyState>
      )}
    </Pane>
  )
}

/* ---------- Vue pleine page ---------- */

type Evenement = { at: number; tache: Tache }

/** Les passages d'un moment. La semaine ne répète pas ce qui revient chaque jour (déjà visible plus haut). */
function evenements(taches: Tache[], de: number, a: number, semaine = false): Evenement[] {
  return taches
    .filter((t) => !t.frequente && t.source !== 'systeme' && !(semaine && t.intervalleMin !== null && t.intervalleMin <= 1440))
    .flatMap((t) => t.prochaines.filter((at) => at >= de && at < a).map((at) => ({ at, tache: t })))
    .sort((x, y) => x.at - y.at)
}

function Moment({ titre, evs, now, semaine }: { titre: string; evs: Evenement[]; now: number; semaine?: boolean }) {
  const max = semaine ? 40 : 30
  return (
    <Pane title={titre} aside={evs.length ? `${evs.length} passage${evs.length > 1 ? 's' : ''}` : undefined}>
      <div className="cal-liste">
        {evs.length === 0 && <div className="cal-vide">{semaine ? 'Rien d’autre que les tâches de tous les jours.' : 'Rien de prévu.'}</div>}
        {evs.slice(0, max).map((e) => (
          <div key={`${e.tache.id}-${e.at}`} className={e.tache.importante ? 'cal-ev forte' : 'cal-ev'}>
            <span className="h">{semaine ? quand(e.at, now) : formatHour(e.at)}</span>
            <span className="tx">
              <b>{e.tache.nom}</b>
              <span className="q">{faitQuoi(e.tache)}</span>
            </span>
            <span className="f">{e.tache.frequence}</span>
          </div>
        ))}
        {evs.length > max && <div className="cal-vide">et {evs.length - max} autres…</div>}
        {semaine && evs.length > 0 && <div className="cal-vide">Les tâches de tous les jours n’y sont pas répétées.</div>}
      </div>
    </Pane>
  )
}

function etatDe(t: Tache, now: number): { tone: 'ok' | 'bad' | 'warn' | 'idle'; texte: string } {
  const d = t.derniere
  const at = d.at ? relatif(d.at, now) : null
  if (d.etat === 'erreur') return { tone: 'bad', texte: `erreur${at ? ` · ${at}` : ''}` }
  if (d.etat === 'silence') return { tone: 'warn', texte: `rien d’écrit au dernier passage${at ? ` · dernière trace ${at}` : ''}` }
  if (d.etat === 'ok') return { tone: 'ok', texte: at ? `dernière trace ${at}` : 'ok' }
  if (d.journal) return { tone: 'idle', texte: 'journal absent' }
  if (t.source !== 'cron' && d.at) return { tone: 'idle', texte: `dernier passage ${at}` }
  return { tone: 'idle', texte: t.source === 'cron' ? 'pas de journal redirigé' : 'jamais lancé' }
}

function LigneTache(props: {
  t: Tache
  now: number
  ouverte: boolean
  visee: boolean
  basculer: () => void
  etat: Etat
  enCours: boolean
  onEditer: () => void
  onMessage: (m: string) => void
}) {
  const { t, now, ouverte, visee, basculer, etat, enCours, onEditer, onMessage } = props
  const act = useAct()
  const [erreur, setErreur] = useState<string | null>(null)
  // Ouverte depuis la Maison : la page se place dessus.
  const ligne = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (visee) ligne.current?.scrollIntoView?.({ block: 'center' })
  }, [visee])
  const e = etatDe(t, now)
  const lancer = async () => {
    setErreur(null)
    try {
      await act('calendrier', 'lancer', { id: t.id })
      onMessage(`« ${t.nom} » est lancée.`)
    } catch (x) {
      setErreur(x instanceof Error ? x.message : String(x))
    }
  }
  const supprimer = async () => {
    setErreur(null)
    try {
      const r = await act<{ sauvegarde: string }>('calendrier', 'supprimer', { id: t.id, version: etat.version })
      onMessage(`Tâche supprimée. L’ancienne crontab est gardée (${r?.sauvegarde ?? 'sauvegarde'}).`)
    } catch (x) {
      setErreur(x instanceof Error ? x.message : String(x))
    }
  }
  return (
    <div className="cal-tache" ref={ligne}>
      <button type="button" onClick={basculer} aria-expanded={ouverte}>
        <Dot tone={e.tone} label={e.texte} />
        <span className="tx">
          <b>{t.nom}</b>
          <span className="q">{faitQuoi(t)}</span>
          <span className="s">{t.frequence}</span>
        </span>
        <span className="p">{t.prochaine ? quand(t.prochaine, now) : t.horaire === '@reboot' ? 'au démarrage' : '—'}</span>
      </button>
      {ouverte && (
        <div className="cal-detail">
          {t.commande && <code>{`${t.horaire} ${t.commande}`}</code>}
          <div className="cal-kv">
            <span className="k">Fréquence</span>
            <span className="v">{t.frequence}</span>
            <span className="k">Prochaine</span>
            <span className="v">{t.prochaine ? `${quand(t.prochaine, now)} (${relatif(t.prochaine, now)})` : '—'}</span>
            <span className="k">Dernière</span>
            <span className={e.tone === 'bad' ? 'v bad' : e.tone === 'warn' ? 'v warn' : 'v'}>
              {t.derniere.at ? `${quand(t.derniere.at, now)} · ` : ''}
              {e.texte}
            </span>
            {t.derniere.journal && (
              <>
                <span className="k">Journal</span>
                <span className="v">
                  {t.derniere.journal}
                  {t.derniere.partage ? ` (partagé par ${t.derniere.partage} tâches)` : ''}
                </span>
              </>
            )}
          </div>
          {t.derniere.extrait && t.derniere.extrait.length > 0 && <pre aria-label="Fin du journal">{t.derniere.extrait.join('\n')}</pre>}
          <div className="btns">
            {t.lancable && (
              <ConfirmButton confirm={`Lancer « ${t.nom} » maintenant ?`} yes="Lancer" onConfirm={lancer} icon="send">
                {enCours ? 'Roule…' : 'Lancer maintenant'}
              </ConfirmButton>
            )}
            {t.modifiable && (
              <Btn ghost icon="note" onClick={onEditer}>
                Modifier
              </Btn>
            )}
            {t.modifiable && (
              <ConfirmButton confirm={`Supprimer « ${t.nom} » de la crontab ?`} yes="Supprimer" onConfirm={supprimer} ghost icon="x">
                Supprimer
              </ConfirmButton>
            )}
            {!t.lancable && t.source === 'systeme' && <span className="cal-vide">Timer du système : lecture seulement (il faudrait sudo).</span>}
            {erreur && (
              <span role="alert" className="acterr">
                {erreur}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Lancements({ liste, now }: { liste: Lancement[]; now: number }) {
  if (!liste.length) return null
  return (
    <Pane title="Lancés d’ici" aside="sortie">
      {liste.map((l) => (
        <div key={l.id} className="cal-lancement">
          <div className="t">
            <Dot tone={l.enCours ? 'idle' : l.code === 0 ? 'ok' : 'bad'} />
            <b>{l.nom}</b>
            <span>
              {l.enCours ? `roule depuis ${relatif(l.debut, now).replace('il y a ', '')}` : `${l.code === 0 ? 'terminé' : `code ${l.code}`} · ${formatHour(l.fin ?? l.debut)}`}
            </span>
          </div>
          {!l.enCours && <pre className="cal-sortie">{l.sortie}</pre>}
        </div>
      ))}
    </Pane>
  )
}

/** #/t/calendrier (onglet) ou #/s/calendrier/<id> ; id « nouvelle » ouvre tout de suite le formulaire de nouvelle tâche. */
function Full({ id }: { id: string }) {
  const etat = useTopic<Etat>('calendrier:etat')
  const lancements = useTopic<Lancement[]>('calendrier:lancements') ?? []
  const now = useMaintenant(20_000)
  const [ouverte, setOuverte] = useState<string | null>(id)
  const [edition, setEdition] = useState<Tache | 'nouvelle' | null>(id === 'nouvelle' ? 'nouvelle' : null)
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), 8000)
    return () => clearTimeout(t)
  }, [message])

  if (!etat) {
    return (
      <div className="cal-full">
        <EmptyState icon="clock">Lecture des tâches…</EmptyState>
      </div>
    )
  }
  const ps = periodes(now)
  const frequentes = etat.taches.filter((t) => t.frequente)
  const groupes = new Map<string, Tache[]>()
  for (const t of etat.taches) {
    const g = t.groupe ?? 'Autres'
    groupes.set(g, [...(groupes.get(g) ?? []), t])
  }
  const enCours = new Set(lancements.filter((l) => l.enCours).map((l) => l.tache))

  return (
    <div className="cal-full">
      <Pane title="Prochaines 12 h" aside={`${etat.taches.length} tâches`}>
        <Regle taches={etat.taches} now={now} />
      </Pane>
      {etat.erreurs.map((e) => (
        <div key={e} className="cal-note bad">
          <Dot tone="bad" />
          <span>{e}</span>
        </div>
      ))}
      <div className="cal-grille">
        <div className="cal-col">
          {ps.map((p) => (
            <Moment key={p.cle} titre={p.titre} evs={evenements(etat.taches, p.de, p.a, p.cle === 'semaine')} now={now} semaine={p.cle === 'semaine'} />
          ))}
          <Pane title="En continu" aside="les tâches fréquentes">
            <div className="cal-liste">
              {frequentes.length === 0 && <div className="cal-vide">Aucune.</div>}
              {frequentes.map((t) => {
                const e = etatDe(t, now)
                return (
                  <div key={t.id} className="cal-ev cal-continu">
                    <Dot tone={e.tone} label={e.texte} />
                    <span className="tx">
                      <b>{t.nom}</b>
                      <span className="q">{faitQuoi(t)}</span>
                    </span>
                    <span className="f">{t.frequence}</span>
                  </div>
                )
              })}
            </div>
          </Pane>
        </div>
        <div className="cal-col">
          {message && (
            <div className="cal-ok" role="status">
              {message}
            </div>
          )}
          {edition && (
            <Pane title={edition === 'nouvelle' ? 'Nouvelle tâche' : `Modifier · ${edition.nom}`}>
              <Formulaire
                key={edition === 'nouvelle' ? 'nouvelle' : edition.id}
                tache={edition === 'nouvelle' ? undefined : edition}
                version={etat.version}
                tz={etat.tz}
                onFini={(m) => {
                  setEdition(null)
                  setMessage(m)
                }}
                onAnnuler={() => setEdition(null)}
              />
            </Pane>
          )}
          <Lancements liste={lancements} now={now} />
          <Pane title="Toutes les tâches" aside="heure du Québec" action={edition ? undefined : { label: '+ nouvelle tâche', onClick: () => setEdition('nouvelle') }}>
            {[...groupes.entries()].map(([g, ts]) => (
              <div key={g}>
                <div className="cal-groupe">{g}</div>
                {ts.map((t) => (
                  <LigneTache
                    key={t.id}
                    t={t}
                    now={now}
                    etat={etat}
                    ouverte={ouverte === t.id}
                    visee={id === t.id}
                    basculer={() => setOuverte((o) => (o === t.id ? null : t.id))}
                    enCours={enCours.has(t.id)}
                    onEditer={() => setEdition(t)}
                    onMessage={setMessage}
                  />
                ))}
              </div>
            ))}
            {etat.taches.length === 0 && <EmptyState icon="clock">Aucune tâche planifiée.</EmptyState>}
          </Pane>
        </div>
      </div>
    </div>
  )
}

export default defineBloc({
  name: 'calendrier',
  title: 'Tâches planifiées',
  icon: 'clock',
  place: 'bas',
  large: true,
  hauteur: 2,
  order: 40,
  assistant,
  Card,
  Full,
  sessionKind: 'calendrier',
  sessionTitle: (id) => (id === 'nouvelle' ? 'Nouvelle tâche' : 'Toutes'),
  commands: [
    { label: 'Tâches planifiées', hint: 'ce que le serveur fait tout seul', run: () => navigate(HREF) },
  ],
})
