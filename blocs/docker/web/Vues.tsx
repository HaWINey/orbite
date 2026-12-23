import { useEffect, useMemo, useRef, useState } from 'react'
import { ActButton, Btn, Dot, EmptyState, Icon, Meter, Pane, Row, sessionHref, useTopic } from '@orbite/core'
import type { Comptes, Conteneur, DockerEtat, DockerStats, Projet } from '../types.ts'
import {
  cleProjet, enMarche, enPanne, etatTexte, fmtCpu, fmtMem, nomProjet, plantes, resumePlante, toneConteneur, toneProjet,
} from './format.ts'
import { Logs } from './Logs.tsx'
import './docker.css'

/* ---------- Petits morceaux ---------- */

function Totaux({ n }: { n: Comptes }) {
  return (
    <div className="dk-counts" aria-label={`${n.marche} en marche, ${n.plante} plantés, ${n.fini} finis`}>
      <b>{n.marche}</b>
      <span>en marche</span>
      <b className={n.plante ? 'bad' : 'calm'}>{n.plante}</b>
      <span>planté{n.plante > 1 ? 's' : ''}</span>
      <b className="calm">{n.fini}</b>
      <span>fini{n.fini > 1 ? 's' : ''}</span>
    </div>
  )
}

const ouvrirLien = (url: string, label = 'Ouvrir ↗') => (
  <a className="btn" href={url} target="_blank" rel="noreferrer">
    {label}
  </a>
)

/* ---------- La carte de la Maison ---------- */

export function Card() {
  const e = useTopic<DockerEtat>('docker:etat')
  if (!e)
    return (
      <Pane title="Docker">
        <EmptyState icon="clock">En attente de Docker…</EmptyState>
      </Pane>
    )
  if (!e.ok)
    return (
      <Pane title="Docker" tone="bad">
        <EmptyState icon="alert">{e.erreur}</EmptyState>
      </Pane>
    )
  const groupes = plantes(e.projets)
  const total = e.projets.reduce((n, p) => n + p.conteneurs.length, 0)
  const nb = e.projets.filter((p) => p.nom).length
  return (
    <Pane title="Docker" aside={`${nb} projets`} action={{ label: 'tous', href: sessionHref('docker', 'tous') }}>
      <Totaux n={e.comptes} />
      <div className="rows dk-rows">
        {groupes.length ? (
          groupes.map((g) => (
            <Row key={g.cle} dot="bad" tone="bad" title={g.titre} sub={resumePlante(g)} href={sessionHref('docker', g.titre)} />
          ))
        ) : (
          <EmptyState>Aucun conteneur planté.</EmptyState>
        )}
        <Row icon="box" title={`${nb} projets · ${total} conteneurs`} sub="CPU, mémoire, logs et actions" href={sessionHref('docker', 'tous')} />
      </div>
    </Pane>
  )
}

/* ---------- La vue pleine page (et l'onglet du téléphone) ---------- */

function correspond(q: string, ...t: Array<string | undefined>) {
  return t.some((x) => x?.toLowerCase().includes(q))
}

export function Full({ id }: { id: string }) {
  const e = useTopic<DockerEtat>('docker:etat')
  const stats = useTopic<DockerStats>('docker:stats') ?? {}
  const [q, setQ] = useState('')
  const [ouverts, setOuverts] = useState<Set<string>>(new Set())
  const [choisi, setChoisi] = useState<string | null>(null)
  const vise = useRef<string | null>(id && id !== 'tous' ? id : null)

  const projets = e?.ok ? e.projets : []
  const parId = useMemo(() => {
    const m = new Map<string, { c: Conteneur; p: Projet }>()
    for (const p of projets) for (const c of p.conteneurs) m.set(c.id, { c, p })
    return m
  }, [projets])

  // #/s/docker/<projet ou conteneur> : ouvre ce projet dès que la liste arrive.
  useEffect(() => {
    const v = vise.current
    if (!v || !projets.length) return
    vise.current = null
    const p = projets.find((x) => x.nom === v) ?? projets.find((x) => x.conteneurs.some((c) => c.nom === v))
    if (!p) return
    setOuverts(new Set([cleProjet(p)]))
    // On ne fait défiler que la liste (jamais la page : la barre du haut resterait par-dessus).
    requestAnimationFrame(() => {
      const el = document.getElementById(`dk-p-${cleProjet(p)}`)
      const liste = el?.closest('.dk-liste')
      if (el && liste) liste.scrollTop = el.getBoundingClientRect().top - liste.getBoundingClientRect().top + liste.scrollTop - 12
    })
  }, [projets])

  if (!e) return <div className="dk-msg"><EmptyState icon="clock">En attente de Docker…</EmptyState></div>
  if (!e.ok) return <div className="dk-msg"><EmptyState icon="alert">{e.erreur}</EmptyState></div>

  const qq = q.trim().toLowerCase()
  const visibles = projets
    .map((p) => {
      if (!qq || correspond(qq, p.nom, p.dossier)) return { p, cs: p.conteneurs }
      return { p, cs: p.conteneurs.filter((c) => correspond(qq, c.nom, c.service, c.image)) }
    })
    .filter((x) => x.cs.length)
  const groupes = qq ? [] : plantes(projets)
  const max = Math.max(1, ...Object.values(stats).map((s) => s.mem))
  const sel = choisi ? parId.get(choisi) : undefined
  const basculer = (k: string) =>
    setOuverts((o) => {
      const n = new Set(o)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })

  return (
    <div className={`dk${sel ? ' avec' : ''}`}>
      <div className="dk-liste">
        <Totaux n={e.comptes} />
        <label className="dk-search">
          <Icon name="search" />
          <input
            type="search"
            value={q}
            onChange={(ev) => setQ(ev.target.value)}
            placeholder="Chercher un conteneur ou un projet"
            aria-label="Chercher un conteneur ou un projet"
          />
        </label>

        {groupes.length > 0 && (
          <section className="sec">
            <div className="sec-h">
              <h2>À régler</h2>
            </div>
            {groupes.map((g) => (
              <div className="dk-win" key={g.cle}>
                <Row dot="bad" tone="bad" title={g.titre} sub={resumePlante(g)} />
                <div className="seg">
                  <ActButton topic="docker" action="relancer" data={{ ids: g.conteneurs.map((c) => c.id) }} confirm={`Redémarrer ${g.titre} ?`} primary>
                    Redémarrer
                  </ActButton>
                  <Btn onClick={() => setChoisi(g.conteneurs[0].id)}>Logs</Btn>
                </div>
              </div>
            ))}
          </section>
        )}

        <section className="sec">
          <div className="sec-h">
            <h2>Projets</h2>
            <span>{visibles.filter((x) => x.p.nom).length}</span>
          </div>
          {visibles.length === 0 ? (
            <EmptyState icon="search">Rien ne correspond à « {q} ».</EmptyState>
          ) : (
            <div className="dk-win dk-proj">
              {visibles.map(({ p, cs }) => {
                const k = cleProjet(p)
                const ouvert = !!qq || ouverts.has(k)
                const actifs = p.conteneurs.filter((c) => c.etat === 'marche').length
                const mem = p.conteneurs.reduce((n, c) => n + (stats[c.id]?.mem ?? 0), 0)
                const lien = p.conteneurs.flatMap((c) => c.liens)[0]
                const tourne = p.conteneurs.some(enMarche)
                const arretes = p.conteneurs.some((c) => !enMarche(c))
                return (
                  <div key={k} id={`dk-p-${k}`} className={ouvert ? 'dk-p ouvert' : 'dk-p'}>
                    <Row
                      dot={toneProjet(p)}
                      title={
                        <>
                          {nomProjet(p)} <small>· {actifs}/{p.conteneurs.length}</small>
                        </>
                      }
                      sub={[mem ? fmtMem(mem) : '', p.dossier].filter(Boolean).join(' · ') || (p.nom ? 'sans Compose' : 'conteneurs seuls')}
                      onClick={() => basculer(k)}
                      expanded={ouvert}
                    />
                    {ouvert && (
                      <>
                        {cs.map((c) => (
                          <LigneConteneur key={c.id} c={c} s={stats[c.id]} max={max} choisi={choisi === c.id} onChoisir={() => setChoisi(c.id)} />
                        ))}
                        <div className="seg">
                          {p.nom && tourne && (
                            <ActButton topic="docker" action="projet" data={{ projet: p.nom, verbe: 'redemarrer' }} confirm={`Redémarrer tout ${p.nom} ?`}>
                              Redémarrer
                            </ActButton>
                          )}
                          {p.nom && tourne && (
                            <ActButton topic="docker" action="projet" data={{ projet: p.nom, verbe: 'arreter' }} confirm={`Arrêter tout ${p.nom} ?`}>
                              Arrêter
                            </ActButton>
                          )}
                          {p.nom && arretes && (
                            <ActButton topic="docker" action="projet" data={{ projet: p.nom, verbe: 'demarrer' }}>
                              Démarrer
                            </ActButton>
                          )}
                          <Btn onClick={() => setChoisi(cs[0].id)}>Logs</Btn>
                          {lien && ouvrirLien(lien.url)}
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>

      {sel && (
        <aside className="dk-side" aria-label={`Conteneur ${sel.c.nom}`}>
          <Detail c={sel.c} p={sel.p} s={stats[sel.c.id]} onFermer={() => setChoisi(null)} />
        </aside>
      )}
    </div>
  )
}

function LigneConteneur(props: { c: Conteneur; s?: { cpu: number; mem: number }; max: number; choisi: boolean; onChoisir: () => void }) {
  const { c, s, max, choisi, onChoisir } = props
  const marche = c.etat === 'marche'
  return (
    <div className={choisi ? 'dk-ctr choisi' : 'dk-ctr'}>
      <Dot tone={toneConteneur(c)} label={etatTexte(c)} />
      <button type="button" className="dk-nom" onClick={onChoisir} title="Logs et actions">
        {c.nom}
      </button>
      <span className={enPanne(c) ? 'm bad' : 'm'}>{marche && s ? `${fmtCpu(s.cpu)} · ${fmtMem(s.mem)}` : marche ? '…' : etatTexte(c)}</span>
      {marche && <Meter pct={s ? (s.mem / max) * 100 : 0} label={s ? `${fmtMem(s.mem)} de mémoire` : 'mémoire'} />}
    </div>
  )
}

function Detail({ c, p, s, onFermer }: { c: Conteneur; p: Projet; s?: { cpu: number; mem: number }; onFermer: () => void }) {
  const tourne = enMarche(c)
  return (
    <div className="dk-detail">
      <div className="dk-detail-h">
        <Btn ghost icon="back" className="dk-retour" onClick={onFermer}>
          Conteneurs
        </Btn>
        <Dot tone={toneConteneur(c)} />
        <div className="dk-titre">
          <b>{c.nom}</b>
          <span>
            {[nomProjet(p), etatTexte(c), c.etat === 'marche' && s ? `${fmtCpu(s.cpu)} · ${fmtMem(s.mem)}` : ''].filter(Boolean).join(' · ')}
          </span>
        </div>
        <Btn ghost icon="x" aria-label="Fermer" className="dk-fermer" onClick={onFermer} />
      </div>
      <div className="btns dk-actions">
        {!tourne && (
          <ActButton topic="docker" action="conteneur" data={{ id: c.id, verbe: 'demarrer' }} primary={enPanne(c)}>
            Démarrer
          </ActButton>
        )}
        {tourne && (
          <ActButton topic="docker" action="conteneur" data={{ id: c.id, verbe: 'redemarrer' }} confirm={`Redémarrer ${c.nom} ?`}>
            Redémarrer
          </ActButton>
        )}
        {tourne && (
          <ActButton topic="docker" action="conteneur" data={{ id: c.id, verbe: 'arreter' }} confirm={`Arrêter ${c.nom} ?`}>
            Arrêter
          </ActButton>
        )}
        {c.liens.map((l) => (
          <span key={l.url}>{ouvrirLien(l.url, `${l.port || 'Ouvrir'} ↗`)}</span>
        ))}
      </div>
      <div className="dk-img">{c.image}</div>
      <Logs key={c.id} id={c.id} />
    </div>
  )
}
