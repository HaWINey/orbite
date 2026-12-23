import { useEffect, useState } from 'react'
import { ActButton, Chip, EmptyState, Pane, Row, defineBloc, formatSpan, getLink, navigate, sessionHref, useTopic } from '@orbite/core'
import './permanentes.css'

/** Ce que publie le serveur sur 'permanentes:etat' (voir blocs/permanentes/server/index.ts). */
export type PermKind = 'tmux' | 'worker' | 'container' | 'service'
export type PermState = 'ok' | 'warn' | 'bad' | 'unknown'
export type Perm = {
  id: string
  kind: PermKind
  name: string
  state: PermState
  detail: string
  since?: number
  seenAt?: number
  period?: number
  source?: string
  restart: boolean
}
export type Etat = { at: number; items: Perm[]; up: number; total: number; cronError?: string }

const TOPIC = 'permanentes:etat'
const TONE = { ok: 'ok', warn: 'warn', bad: 'bad', unknown: 'idle' } as const
const RANK: Record<PermState, number> = { bad: 0, warn: 1, ok: 2, unknown: 3 }
const GROUPS: Array<{ kind: PermKind; title: string; aside: string }> = [
  { kind: 'tmux', title: 'Sessions tmux', aside: 'lancées au démarrage' },
  { kind: 'worker', title: 'Watchdogs et workers', aside: 'cron' },
  { kind: 'container', title: 'Conteneurs', aside: 'Docker' },
  { kind: 'service', title: 'Services', aside: 'systemd --user' },
]

/** L'heure courante, rafraîchie toutes les 30 s (pour « vu il y a N min »). */
function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(t)
  }, [every])
  return now
}

const ago = (ms: number) => (ms < 60_000 ? 'à l’instant' : `il y a ${formatSpan(ms)}`)
const every = (min: number) => (min < 60 ? `toutes les ${min} min` : `toutes les ${formatSpan(min * 60_000)}`)

/** La ligne d'état d'une permanente, en mots. */
export function describe(p: Perm, now: number): string {
  if (p.kind === 'worker') {
    if (p.seenAt === undefined) return p.detail
    const seen = `vu ${ago(now - p.seenAt)}`
    const rythme = p.period ? ` · ${every(p.period)}` : ''
    return p.state === 'ok' ? `${seen}${rythme}` : `${p.detail} · ${seen}${rythme}`
  }
  if (p.since && p.state !== 'bad') return `${p.detail} · depuis ${formatSpan(now - p.since)}`
  return p.detail
}

const sorted = (items: Perm[]) => [...items].sort((a, b) => RANK[a.state] - RANK[b.state])

/** Pastilles « Permanentes N/N » dans la fenêtre « En cours » de la Maison. */
function Card() {
  const e = useTopic<Etat>(TOPIC)
  const now = useNow()
  const all = sessionHref('permanentes', 'permanentes')
  if (!e) {
    return (
      <div className="perms">
        <span className="lbl">Permanentes …</span>
      </div>
    )
  }
  const down = e.total - e.up
  return (
    <div className="perms" role="group" aria-label={`Permanentes : ${e.up} sur ${e.total} en marche`}>
      <a className={down ? 'lbl bad' : 'lbl'} href={all}>
        Permanentes {e.up}/{e.total}
      </a>
      {sorted(e.items).map((p) => (
        <a key={p.id} className="permchip" href={sessionHref('permanentes', p.name)} title={describe(p, now)} aria-label={`${p.name} : ${describe(p, now)}`}>
          <Chip tone={TONE[p.state]}>{p.name}</Chip>
        </a>
      ))}
    </div>
  )
}

function PermRow({ p, now, focus }: { p: Perm; now: number; focus: boolean }) {
  return (
    <div className="permrow" data-focus={focus ? 'true' : undefined} title={p.source}>
      <Row
        dot={TONE[p.state]}
        tone={p.state === 'bad' ? 'bad' : undefined}
        title={p.name}
        sub={describe(p, now)}
        right={
          p.restart ? (
            <span className="right">
              <ActButton topic="permanentes" action="redemarrer" data={{ id: p.id }} confirm={`Redémarrer ${p.name} ?`} ghost={p.state !== 'bad'} icon="restart">
                Redémarrer
              </ActButton>
            </span>
          ) : undefined
        }
      />
    </div>
  )
}

/** Vue pleine page : #/s/permanentes/<id> (id = 'permanentes' pour tout, ou le nom de la permanente ouverte depuis une alerte). */
function Full({ id }: { id: string }) {
  const e = useTopic<Etat>(TOPIC)
  const now = useNow()
  useEffect(() => {
    if (!e || !id || id === 'permanentes') return
    document.querySelector('.permfull [data-focus="true"]')?.scrollIntoView?.({ block: 'center' })
  }, [!!e, id])
  if (!e) {
    return (
      <div className="permfull">
        <EmptyState icon="clock">En attente du serveur…</EmptyState>
      </div>
    )
  }
  const down = e.total - e.up
  const late = e.items.filter((p) => p.state === 'warn').length
  return (
    <div className="permfull">
      <div className="head">
        <span className={down ? 'big bad' : late ? 'big warn' : 'big'}>
          {e.up}/{e.total}
        </span>
        <span className="tx">
          <b>{down ? `${down} permanente${down > 1 ? 's' : ''} tombée${down > 1 ? 's' : ''}` : late ? 'Tout roule, avec un retard à surveiller' : 'Tout roule'}</b>
          <span>Dernière vérification {ago(now - e.at)}</span>
        </span>
        <ActButton topic="permanentes" action="actualiser" ghost icon="clock">
          Vérifier maintenant
        </ActButton>
      </div>
      {e.cronError && <span className="warnline">La crontab est illisible : {e.cronError}</span>}
      {e.total === 0 ? (
        <EmptyState icon="check">Rien à surveiller : aucune session @reboot, aucun worker, aucun conteneur ni service choisi.</EmptyState>
      ) : (
        <div className="groups">
          {GROUPS.map((g) => {
            const items = sorted(e.items.filter((p) => p.kind === g.kind))
            if (!items.length) return null
            const bad = items.some((p) => p.state === 'bad')
            return (
              <Pane key={g.kind} title={g.title} aside={g.aside} tone={bad ? 'bad' : undefined}>
                <div className="rows">
                  {items.map((p) => (
                    <PermRow key={p.id} p={p} now={now} focus={p.id === id || p.name === id} />
                  ))}
                </div>
              </Pane>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default defineBloc({
  name: 'permanentes',
  title: 'Permanentes',
  icon: 'check',
  place: 'encours',
  order: 80,
  Card,
  Full,
  sessionKind: 'permanentes',
  sessionTitle: (id) => (id === 'permanentes' ? 'Toutes les permanentes' : id),
  commands: [
    { label: 'Permanentes : tout voir', hint: 'tmux, workers, conteneurs, services', run: () => navigate(sessionHref('permanentes', 'permanentes')) },
    {
      label: 'Permanentes : vérifier maintenant',
      hint: 'relance une sonde',
      run: async () => {
        const r = await getLink().act<{ up: number; total: number }>('permanentes', 'actualiser')
        return `Permanentes ${r.up}/${r.total}`
      },
    },
  ],
})
