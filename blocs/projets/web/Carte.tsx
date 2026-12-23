/** Le tableau dans « En cours » : une fiche par projet, avec ses sessions ouvertes ou ce qu'on peut y reprendre. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ActButton, Icon, Thinking, navigate, sessionHref, useTopic, NewSession, dur, stateText, type NewKind, type SessionSummary } from '@orbite/core'
import type { Breve, Etat, ProjetResume } from '../server/types.ts'
import { deplacer, useGlisser, type Objet } from './glisser.ts'
import { Nouveau } from './Nouveau.tsx'
import { Planete } from './Planete.tsx'
import './projets.css'
import { TOPIC, actif, attend, href, jour, lune, pl, rangEtat, titreDe, useGo } from './util.tsx'

const CHOIX: Array<{ quoi: 'projet' | NewKind; nom: string; court: string; note: string; icone: string }> = [
  { quoi: 'projet', nom: 'Nouveau projet', court: 'Projet', note: 'avec sa mémoire', icone: 'plus' },
  { quoi: 'claude', nom: 'Nouveau Claude', court: 'Claude', note: 'sans projet', icone: 'spark' },
  { quoi: 'term', nom: 'Terminal', court: 'Terminal', note: 'sans Claude', icone: 'term' },
]

export type Ligne = SessionSummary & { conv?: string; titre: string }

/** La dernière phrase de Claude ; jamais une commande ou une sortie d'outil coupée. */
export const phrase = (lines: string[]): string | undefined => [...lines].reverse().find((l) => /^[\p{L}«"(\d*]/u.test(l.trim()) && l.trim().length > 3)?.replace(/[*`#]/g, '').trim()

function useMinute() {
  const [, tic] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tic((n) => n + 1), 15_000)
    return () => clearInterval(t)
  }, [])
}

function Session({ s, tenue, onPrendre }: { s: Ligne; tenue: boolean; onPrendre: (ev: PointerEvent<HTMLElement>, el: HTMLElement | null) => void }) {
  const li = useRef<HTMLLIElement>(null)
  const travaille = s.state.kind === 'working'
  const ms = travaille && s.state.secs !== undefined ? s.state.secs * 1000 : Date.now() - s.state.since
  const dit = attend(s) ? undefined : phrase(s.lines)
  return (
    <li ref={li} className={['pj-session', lune(s), tenue && 'tenu'].filter(Boolean).join(' ')} role="group" aria-label={`Session ${s.id}`}>
      <button
        type="button"
        className="pj-ouvre"
        title={s.conv ? `${s.id} · glisse-la vers un autre projet pour la ranger` : s.id}
        onPointerDown={(ev) => s.conv && onPrendre(ev, li.current)}
        onContextMenu={(ev) => ev.preventDefault()}
        onClick={() => navigate(sessionHref('claude', s.id))}
      >
        <b>{s.titre}</b>
        <span className="pj-etat">
          {actif(s) ? <Thinking className="mini" width={56} height={8} /> : <i className="pj-point" />}
          <span>
            {stateText(s.state, s.cwd, s.agents)} · {dur(ms)}
            {s.update && s.state.kind === 'idle' ? ` · mise à jour ${s.update} prête` : ''}
          </span>
        </span>
        {dit && <span className="pj-dit">{dit}</span>}
      </button>
      <span className="pj-suppr">
        <ActButton ghost icon="x" topic="projets" action="supprimer" data={{ session: s.id }} confirm={`Fermer « ${s.titre} » et mettre la conversation à la corbeille ?`}>
          Supprimer
        </ActButton>
      </span>
    </li>
  )
}

function Reprendre({ c }: { c: Breve }) {
  const { ouvrir, busy, alert } = useGo()
  return (
    <li>
      <button type="button" className="pj-reprendre" disabled={busy} onClick={() => void ouvrir('reprendre', { conv: c.id })}>
        <Icon name="restart" />
        <span>{c.title}</span>
        <time>{busy ? 'J’ouvre…' : jour(c.at)}</time>
      </button>
      {alert}
    </li>
  )
}

function Demarrer({ p }: { p: ProjetResume }) {
  const { ouvrir, busy, alert } = useGo()
  return (
    <>
      <button type="button" className="pj-plus" disabled={busy} aria-label={`Nouvelle session dans ${p.name}`} title="Nouvelle session" onClick={() => void ouvrir('ouvrir', { id: p.id })}>
        <Icon name={busy ? 'clock' : 'plus'} />
      </button>
      {alert}
    </>
  )
}

export function Carte() {
  const e = useTopic<Etat>(TOPIC)
  const claude = useTopic<SessionSummary[]>('claude:sessions') ?? []
  const { go, alert } = useGo()
  const [neuf, setNeuf] = useState<'projet' | NewKind | null>(null)
  /** Ce que l’utilisateur vient de poser, montré tout de suite ; effacé quand le serveur l'a enregistré. */
  const [voulu, setVoulu] = useState<string[] | null>(null)
  const [range, setRange] = useState<Record<string, string>>({})
  const [dit, setDit] = useState('')
  const envois = useRef(0)
  const liste = useRef<HTMLUListElement>(null)
  const focus = useRef<string | null>(null)
  useMinute()

  const base = e?.projets ?? []
  const rang = (id: string) => (voulu?.includes(id) ? voulu.indexOf(id) : base.length)
  const projets = voulu ? [...base].sort((a, b) => rang(a.id) - rang(b.id)) : base
  const ids = projets.map((p) => p.id)
  const nom = (id: string) => base.find((p) => p.id === id)?.name ?? 'Sans projet'

  const ordonner = async (next: string[]) => {
    setVoulu(next)
    const n = ++envois.current
    await go('ordonner', { ids: next })
    if (n === envois.current) setVoulu(null)
  }
  const ranger = async (conv: string, vers: string) => {
    setRange((r) => ({ ...r, [conv]: vers }))
    if (await go('ranger', { conv, projet: vers === 'sans' ? null : vers })) setDit(`Conversation rangée dans ${nom(vers)}.`)
    setRange(({ [conv]: _, ...r }) => r)
  }
  const { tenu, ordre, survol, prendre, surListe } = useGlisser(liste, ids, (quoi: Objet, r) => {
    if (quoi.type === 'projet' && r.ordre) void ordonner(r.ordre)
    if (quoi.type === 'conv' && r.vers) void ranger(quoi.id, r.vers)
  })

  // Au clavier, la poignée garde le focus quand son projet change de place.
  useEffect(() => {
    if (focus.current) liste.current?.querySelector<HTMLElement>(`[data-projet="${focus.current}"] .pj-grip`)?.focus()
    focus.current = null
  }, [voulu])

  if (!e) return null

  const clavier = (ev: KeyboardEvent, i: number) => {
    const pas = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[ev.key]
    if (!pas) return
    ev.preventDefault()
    const vers = ids[i + pas]
    if (!vers) return
    focus.current = ids[i]
    void ordonner(deplacer(ids, ids[i], vers))
    setDit(`${projets[i].name}, position ${i + pas + 1} sur ${ids.length}.`)
  }

  const par = new Map<string, Ligne[]>()
  for (const s of [...claude].sort((a, b) => rangEtat(a) - rangEtat(b) || a.id.localeCompare(b.id))) {
    const o = e.sessions[s.id]
    const p = (o?.conv && range[o.conv]) || o?.projet
    const chez = p && ids.includes(p) ? p : 'sans'
    const l = { ...s, conv: o?.conv, titre: titreDe(s.id, o) }
    par.set(chez, [...(par.get(chez) ?? []), l])
  }
  const sessions = (id: string) =>
    (par.get(id) ?? []).map((s) => (
      <Session key={s.id} s={s} tenue={tenu?.type === 'conv' && tenu.id === s.conv} onPrendre={(ev, el) => prendre(ev, { type: 'conv', id: s.conv!, de: id }, el)} />
    ))
  const classe = (id: string, siennes: Ligne[]) =>
    ['pj-fiche', siennes.some(attend) && 'attend', tenu?.type === 'projet' && tenu.id === id && 'tenu', tenu?.type === 'conv' && tenu.de === id && 'source', survol === id && 'cible'].filter(Boolean).join(' ')
  const sans = par.get('sans') ?? []

  return (
    <div className="pj-carte">
      <ul ref={liste} className={tenu ? `pj-tableau glisse ${tenu.type}` : 'pj-tableau'} {...surListe}>
        {projets.map((p, i) => {
          const siennes = par.get(p.id) ?? []
          const reprises = (p.recentes ?? []).slice(0, siennes.length ? 1 : 3)
          return (
            <li key={p.id} data-projet={p.id} className={classe(p.id, siennes)} style={ordre ? { order: ordre.indexOf(p.id) } : undefined}>
              <div className="pj-tete">
                <a className="pj-nom" href={href(p.id)} draggable={false}>
                  <Planete id={p.id} lunes={siennes.map(lune)} />
                  <span>
                    <b className="disp">{p.name}</b>
                    <small>{siennes.length ? pl(siennes.length, 'ouverte') + ' · ' : ''}{p.count ? pl(p.count, 'conversation') : 'pas encore de conversation'}</small>
                  </span>
                </a>
                {projets.length > 1 && (
                  <button
                    type="button"
                    className="pj-grip"
                    aria-label={`Déplacer ${p.name}, position ${i + 1} sur ${projets.length}`}
                    title="Glisse pour déplacer (ou flèches du clavier)"
                    onPointerDown={(ev) => prendre(ev, { type: 'projet', id: p.id }, ev.currentTarget.closest('li'))}
                    onContextMenu={(ev) => ev.preventDefault()}
                    onKeyDown={(ev) => clavier(ev, i)}
                  />
                )}
                <Demarrer p={p} />
              </div>
              {siennes.length > 0 && <ul className="pj-sessions">{sessions(p.id)}</ul>}
              {reprises.length > 0 && <ul className="pj-reprises" aria-label="Reprendre">{reprises.map((c) => <Reprendre key={c.id} c={c} />)}</ul>}
              {!siennes.length && !reprises.length && <p className="pj-vide">Rien encore. Lance une session avec le +, ou glisse une conversation ici.</p>}
              {survol === p.id && <span className="pj-ici disp">Ranger ici</span>}
            </li>
          )
        })}
        {sans.length > 0 && (
          <li data-projet="sans" className={`${classe('sans', sans)} sans`} style={ordre ? { order: 998 } : undefined}>
            <div className="pj-tete">
              <a className="pj-nom" href={href('sans')} draggable={false}>
                <span>
                  <b className="disp">Sans projet</b>
                  <small>glisse-les vers leur projet</small>
                </span>
              </a>
            </div>
            <ul className="pj-sessions">{sessions('sans')}</ul>
            {survol === 'sans' && <span className="pj-ici disp">Sortir du projet</span>}
          </li>
        )}
        <li className="pj-ajout" style={ordre ? { order: 999 } : undefined}>
          {neuf === 'projet' ? (
            <Nouveau onClose={() => setNeuf(null)} />
          ) : neuf ? (
            <NewSession key={neuf} kind={neuf} onClose={() => setNeuf(null)} />
          ) : (
            <div className="pj-choix" role="group" aria-label="Commencer">
              {CHOIX.map((c) => (
                <button key={c.quoi} type="button" aria-label={c.nom} onClick={() => setNeuf(c.quoi)}>
                  <Icon name={c.icone} />
                  <span>
                    <b>{c.court}</b>
                    <small>{c.note}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </li>
      </ul>
      {alert}
      <span className="sr" role="status">{dit}</span>
      {(e.sans > 0 || e.corbeille > 0) && (
        <div className="pj-autres">
          {e.sans > 0 && <a href={href('sans')}>{pl(e.sans, 'conversation')} sans projet</a>}
          {e.corbeille > 0 && <a href={href('corbeille')}>Corbeille ({e.corbeille})</a>}
        </div>
      )}
    </div>
  )
}
