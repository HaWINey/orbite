/** Les sessions ouvertes en onglets, sous la barre du haut, partout dans Orbite : un toucher pour passer de l'une à l'autre. */
import { useEffect, useRef } from 'react'
import { Icon, navigate, sessionHref, useAct, useRoute, useTopic, stateText, type SessionSummary, type TermSession } from '@orbite/core'
import type { Etat } from '../server/types.ts'
import './projets.css'
import { TOPIC, lune, titreDe } from './util.tsx'

type Onglet = { cle: string; href: string; titre: string; projet?: string; etat: string; signe: string }

export function Barre() {
  const e = useTopic<Etat>(TOPIC)
  const claude = useTopic<SessionSummary[]>('claude:sessions') ?? []
  const terms = useTopic<TermSession[]>('terminal:sessions') ?? []
  const act = useAct()
  const route = useRoute()
  const nav = useRef<HTMLElement>(null)
  const ici = route.view === 'session' ? sessionHref(route.kind, route.id) : ''

  // L'ordre suit celui des projets, jamais l'état : un onglet ne change pas de place sous le doigt.
  const projets = e?.projets ?? []
  const rang = (s: SessionSummary) => {
    const i = projets.findIndex((p) => p.id === e?.sessions[s.id]?.projet)
    return i < 0 ? projets.length : i
  }
  const deClaude = new Set(claude.map((s) => s.id))
  const ouverts: Onglet[] = [
    ...[...claude]
      .sort((a, b) => rang(a) - rang(b) || a.id.localeCompare(b.id))
      .map((s) => ({
        cle: s.id,
        href: sessionHref('claude', s.id),
        titre: titreDe(s.id, e?.sessions[s.id]),
        projet: projets[rang(s)]?.name,
        etat: stateText(s.state, s.cwd, s.agents),
        signe: lune(s),
      })),
    ...terms
      .filter((t) => !t.hidden && !deClaude.has(t.name))
      .map((t) => ({ cle: `t:${t.name}`, href: sessionHref('term', t.name), titre: t.name, etat: 'Terminal', signe: 'terminal' })),
  ]
  const caches = e?.caches ?? []
  const onglets = ouverts.filter((o) => !caches.includes(o.cle))

  // Rouvrir une session enlevée (par la Maison, un avis…) remet son onglet.
  const revient = ouverts.find((o) => o.href === ici && caches.includes(o.cle))?.cle
  useEffect(() => {
    if (revient) void act('projets', 'montrer', { cle: revient }).catch(() => {})
  }, [revient, act])
  /** L'onglet s'en va, la session continue. Sur sa propre page, on rentre d'abord à la Maison. */
  const enlever = (o: Onglet) => {
    if (o.href === ici) navigate('#/')
    void act('projets', 'cacher', { cle: o.cle }).catch(() => {})
  }

  // Ctrl+1 à Ctrl+9 : la session de ce rang (pas dans un terminal, qui garde ses touches).
  const liens = useRef<string[]>([])
  liens.current = onglets.map((o) => o.href)
  useEffect(() => {
    const f = (ev: KeyboardEvent) => {
      if (!ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey || !/^Digit[1-9]$/.test(ev.code)) return
      if ((ev.target as HTMLElement | null)?.closest?.('[data-keep-esc]')) return
      const h = liens.current[Number(ev.code.slice(5)) - 1]
      if (!h) return
      ev.preventDefault()
      navigate(h)
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])

  // L'onglet de la page ouverte reste visible quand il y en a beaucoup.
  useEffect(() => {
    const el = nav.current?.querySelector<HTMLElement>('[aria-current]')?.parentElement
    if (el && nav.current) nav.current.scrollLeft = el.offsetLeft - (nav.current.clientWidth - el.offsetWidth) / 2
  }, [ici, onglets.length])

  if (!onglets.length) return null
  return (
    <nav ref={nav} className="pj-barre" aria-label="Sessions ouvertes">
      {onglets.map((o, i) => (
        <div key={o.cle} className="pj-case">
        <a
          href={o.href}
          className={`pj-onglet ${o.signe}`}
          aria-current={o.href === ici ? 'page' : undefined}
          aria-label={[o.titre, o.projet, o.etat].filter(Boolean).join(', ')}
          title={`${o.titre} · ${o.etat}${i < 9 ? ` · Ctrl+${i + 1}` : ''}`}
        >
          {o.signe === 'terminal' ? <Icon name="term" /> : <i className="pj-point" />}
          <span>
            {o.projet && <small>{o.projet}</small>}
            <b>{o.titre}</b>
          </span>
        </a>
        <button type="button" className="pj-oter" aria-label={`Enlever ${o.titre} de la barre`} title="Enlever de la barre (la session reste ouverte)" onClick={() => enlever(o)}>
          <Icon name="x" />
        </button>
        </div>
      ))}
    </nav>
  )
}
