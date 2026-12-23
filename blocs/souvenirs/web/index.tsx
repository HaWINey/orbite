import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type SyntheticEvent } from 'react'
import { ActButton, EmptyState, Icon, Pane, defineBloc, getLink, navigate, sessionHref, useTopic } from '@orbite/core'
import type { Annee, Jour, Photo } from '../types.ts'
import { Lecteur } from './Lecteur.tsx'
import './souvenirs.css'

const TOPIC = 'souvenirs:jour'
const EVERY = 7000
/** Flèche tenue enfoncée : attente avant de défiler, puis cadence (ms). */
const HOLD = 350
const REPEAT = 130
/** Distance (px) d'un glissement du doigt, puis du pavé tactile, qui change de photo. */
const SWIPE = 36
const WHEEL = 40
/** Photos gardées prêtes de chaque côté, pour défiler vite sans attendre les images. */
const AHEAD = 3

/* ---------- Dates (celles des photos : la date de l'endroit où elles ont été prises) ---------- */

const at = (date: string) => new Date(`${date}T12:00:00Z`)
const shortFmt = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const longFmt = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayFmt = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', timeZone: 'UTC' })
/** « 20 DÉC. 2023 » */
const pixelDate = (date: string) => shortFmt.format(at(date)).toUpperCase()
const ago = (n: number) => (n === 1 ? 'il y a 1 an' : `il y a ${n} ans`)
const thumb = (p: Photo) => `/api/b/souvenirs/thumb/${encodeURIComponent(p.id)}`
const alt = (p: Photo) => `${p.video ? 'Vidéo' : 'Photo'} du ${longFmt.format(at(p.date))}${p.lieu ? ` · ${p.lieu}` : ''}`

/** « vidéo du 20 décembre 2025 » */
const nomDe = (p: Photo) => alt(p).replace(/^V/, 'v')
/** La forme de la photo ou de la vidéo (largeur / hauteur), jamais plus étroite qu'un téléphone debout. */
const formeDe = (i: HTMLImageElement) => (i.naturalWidth ? Math.max(9 / 16, i.naturalWidth / i.naturalHeight) : 0)

type Slide = Photo & { ilya: number }

/** Toutes les photos, de la plus récente année à la plus ancienne. */
function slidesOf(annees: Annee[]): Slide[] {
  return [...annees].sort((a, b) => a.ilya - b.ilya).flatMap((a) => a.photos.map((p) => ({ ...p, ilya: a.ilya })))
}

function useReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)'
  const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query) : null
  const [reduce, setReduce] = useState(() => !!mq?.matches)
  useEffect(() => {
    if (!mq) return
    const f = () => setReduce(mq.matches)
    mq.addEventListener?.('change', f)
    return () => mq.removeEventListener?.('change', f)
  }, [mq])
  return reduce
}

/* ---------- La carte ---------- */

function Waiting() {
  return (
    <Pane title="Souvenirs" className="souv-quiet">
      <EmptyState icon="clock">Je regarde dans Immich…</EmptyState>
    </Pane>
  )
}

function NoKey() {
  return (
    <Pane title="Souvenirs" className="souv-quiet">
      <div className="souv-help">
        <b>Ajoute une clé d’API Immich</b>
        <ol>
          <li>
            Dans Immich : Paramètres du compte → Clés d’API → Nouvelle clé (droits <code>memory.read</code>, <code>asset.read</code>,{' '}
            <code>asset.view</code>).
          </li>
          <li>
            Sur le serveur, dans <code>~/.config/orbite/config.json</code> : <code>"blocs": {'{'} "souvenirs": {'{'} "apiKey": "…" {'}'} {'}'}</code>
          </li>
          <li>
            Puis <code>systemctl --user restart orbite</code>.
          </li>
        </ol>
      </div>
    </Pane>
  )
}

/** Une flèche : un clic change d'une photo, la tenir enfoncée fait défiler vite. */
function Arrow({ dir, step }: { dir: 1 | -1; step: (d: number) => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const held = useRef(false)
  const stop = () => clearTimeout(timer.current)
  useEffect(() => stop, [])
  const start = (e: PointerEvent) => {
    if (e.button !== 0) return
    stop()
    held.current = false
    const again = () => {
      held.current = true
      step(dir)
      timer.current = setTimeout(again, REPEAT)
    }
    timer.current = setTimeout(again, HOLD)
  }
  return (
    <button
      type="button"
      className={dir < 0 ? 'souv-arrow prev' : 'souv-arrow next'}
      aria-label={dir < 0 ? 'Photo précédente' : 'Photo suivante'}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (!held.current) step(dir)
        held.current = false
      }}
    >
      <Icon name={dir < 0 ? 'back' : 'chev'} />
    </button>
  )
}

function Slideshow({ annees }: { annees: Annee[] }) {
  const slides = useMemo(() => slidesOf(annees), [annees])
  const [i, setI] = useState(0)
  const [paused, setPaused] = useState(false)
  /** Vrai quand l’utilisateur défile lui-même : la photo change d'un coup, sans fondu. */
  const [quick, setQuick] = useState(false)
  /** La vidéo en train de jouer : le défilement automatique attend. */
  const [joue, setJoue] = useState<string | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const refocus = useRef(false)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const reduce = useReducedMotion()
  const n = slides.length
  const cur = Math.min(i, n - 1)

  // Une version légère qui arrive change la liste, pas les photos : on reste où on est.
  const ids = slides.map((p) => p.id).join()
  useEffect(() => setI(0), [ids])
  /** La forme de chaque vidéo, lue sur son aperçu : le cadre s'y ajuste. */
  const [formes, setFormes] = useState<Record<string, number>>({})
  const noteForme = (id: string) => (e: SyntheticEvent<HTMLImageElement>) => {
    const f = formeDe(e.currentTarget)
    if (f) setFormes((o) => (o[id] === f ? o : { ...o, [id]: f }))
  }
  const curId = slides[cur]?.id
  useEffect(() => setJoue(null), [curId])
  useEffect(() => {
    if (reduce || paused || joue || n < 2) return
    // Repart de zéro à chaque photo : elle reste toujours 7 secondes après un geste.
    const t = setTimeout(() => {
      setQuick(false)
      setI((cur + 1) % n)
    }, EVERY)
    return () => clearTimeout(t)
  }, [reduce, paused, joue, n, cur, ids])

  const go = (k: number) => {
    setQuick(true)
    setI(k)
  }
  const step = (d: number) => {
    setQuick(true)
    setI((k) => (Math.min(k, n - 1) + d + n) % n)
  }

  // Au clavier, le focus suit la photo affichée (l'ancienne finit par sortir de la page).
  useEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    stage.current?.querySelector<HTMLElement>('a.souv-photo.on, .souv-photo.on button')?.focus({ preventScroll: true })
  }, [cur])
  const onKeyDown = (e: KeyboardEvent) => {
    if (n < 2 || (e.target as HTMLElement).closest('input') || e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
    e.preventDefault()
    refocus.current = !!(e.target as HTMLElement).closest('.souv-photo')
    step(e.key === 'ArrowRight' ? 1 : -1)
  }

  // Au doigt : un glissement = une photo, et il n'ouvre pas Immich.
  const onPointerDown = (e: PointerEvent) => {
    swiped.current = false
    swipe.current = n > 1 && e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('.souv-arrow, .souv-cmd') ? { x: e.clientX, y: e.clientY } : null
  }
  const onPointerMove = (e: PointerEvent) => {
    if (!swipe.current) return
    const dx = e.clientX - swipe.current.x
    if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(e.clientY - swipe.current.y)) return
    swipe.current = null
    swiped.current = true
    step(dx < 0 ? 1 : -1)
  }
  const endSwipe = () => {
    swipe.current = null
  }
  const onClickCapture = (e: MouseEvent) => {
    if (!swiped.current) return
    swiped.current = false
    e.preventDefault()
    e.stopPropagation()
  }

  // Pavé tactile à deux doigts. Écouteur non passif : sinon Safari et Chrome reculent d'une page.
  useEffect(() => {
    const el = stage.current
    if (!el || n < 2) return
    let sum = 0
    let last = 0
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      if (e.timeStamp - last > 200) sum = 0
      last = e.timeStamp
      sum += e.deltaX
      if (Math.abs(sum) < WHEEL) return
      const d = Math.sign(sum)
      sum = 0
      setQuick(true)
      setI((k) => (Math.min(k, n - 1) + d + n) % n)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [n])

  const s = slides[cur]
  // Seules la photo courante et ses voisines (préchargées) sont dans la page.
  const near = new Set([cur])
  for (let d = 1; d <= Math.min(AHEAD, n - 1); d++) near.add((cur + d) % n).add((cur - d + n) % n)
  return (
    <Pane title={`SOUVENIRS · ${ago(s.ilya).toUpperCase()}`} flush className="souv" action={{ label: 'tout voir', href: sessionHref('souvenirs', 'aujourdhui') }}>
      <div
        ref={stage}
        className={`souv-stage${quick ? ' quick' : ''}${s.video ? ' cadre' : ''}`}
        style={s.video ? ({ '--forme': formes[s.id] ?? 4 / 3 } as CSSProperties) : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endSwipe}
        onPointerCancel={endSwipe}
        onClickCapture={onClickCapture}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
      >
        {slides.map((p, k) =>
          !near.has(k) ? null : p.video ? (
            <div key={p.id} className={k === cur ? 'souv-photo on' : 'souv-photo'} aria-hidden={k === cur ? undefined : true}>
              {k === cur ? (
                <Lecteur
                  p={p}
                  poster={thumb(p)}
                  nom={nomDe(p)}
                  depart={reduce ? 'clic' : 'auto'}
                  boucle={!reduce && (paused || n < 2)}
                  onApercu={noteForme(p.id)}
                  onDebut={() => setJoue(p.id)}
                  onFin={() => {
                    if (reduce) return
                    setQuick(false)
                    setI((cur + 1) % n)
                  }}
                />
              ) : (
                <img src={thumb(p)} alt="" decoding="async" draggable={false} onLoad={noteForme(p.id)} />
              )}
            </div>
          ) : (
            <a
              key={p.id}
              className={k === cur ? 'souv-photo on' : 'souv-photo'}
              href={p.lien}
              target="_blank"
              rel="noopener noreferrer"
              draggable={false}
              aria-hidden={k === cur ? undefined : true}
              tabIndex={k === cur ? 0 : -1}
              aria-label={k === cur ? `${alt(p)} · Ouvrir dans Immich` : undefined}
            >
              <img src={thumb(p)} alt={alt(p)} decoding="async" draggable={false} />
            </a>
          ),
        )}
        {n > 1 && (
          <>
            <Arrow dir={-1} step={step} />
            <Arrow dir={1} step={step} />
          </>
        )}
      </div>
      <div className="souv-cap">
        <b>{pixelDate(s.date)}</b>
        {s.lieu && <span>{s.lieu}</span>}
        {s.video && (
          <a className="souv-immich" href={s.lien} target="_blank" rel="noopener noreferrer">
            Immich
          </a>
        )}
        {n > 1 && (
          <span className="souv-pager">
            {n <= 10 ? (
              slides.map((p, k) => (
                <button
                  key={p.id}
                  type="button"
                  className={k === cur ? 'on' : undefined}
                  aria-label={`Photo ${k + 1} sur ${n}`}
                  aria-current={k === cur ? 'true' : undefined}
                  onClick={() => go(k)}
                />
              ))
            ) : (
              <span className="souv-count">
                {cur + 1}/{n}
              </span>
            )}
          </span>
        )}
      </div>
      {n > 10 && (
        <input
          type="range"
          className="souv-barre souv-scrub"
          style={{ '--p': cur / (n - 1) } as CSSProperties}
          min={1}
          max={n}
          value={cur + 1}
          aria-label="Défiler les photos"
          aria-valuetext={`Photo ${cur + 1} sur ${n}, ${longFmt.format(at(s.date))}`}
          onChange={(e) => go(Number(e.target.value) - 1)}
        />
      )}
    </Pane>
  )
}

function Card() {
  const j = useTopic<Jour>(TOPIC)
  if (!j) return <Waiting />
  if (j.etat === 'sans-cle') return <NoKey />
  if (j.etat === 'erreur') {
    return (
      <Pane title="Souvenirs" className="souv-quiet">
        <EmptyState icon="alert">{j.message}</EmptyState>
      </Pane>
    )
  }
  if (j.etat === 'vide' || j.annees.length === 0) {
    return (
      <Pane title="Souvenirs" className="souv-quiet">
        <EmptyState icon="sun">Aucun souvenir un {dayFmt.format(at(j.date))}. Reviens demain.</EmptyState>
      </Pane>
    )
  }
  return <Slideshow annees={j.annees} />
}

/* ---------- La vue pleine page : toutes les photos du jour, par année ---------- */

function Tuile({ p }: { p: Photo }) {
  /** La forme de la vidéo ouverte, 0 tant qu'elle est fermée. */
  const [forme, setForme] = useState(0)
  if (!p.video) {
    return (
      <a className="souv-tile" href={p.lien} target="_blank" rel="noopener noreferrer" title={`${alt(p)} · Ouvrir dans Immich`}>
        <img src={thumb(p)} alt={alt(p)} loading="lazy" decoding="async" />
      </a>
    )
  }
  if (forme) {
    return (
      <div className={forme < 1 ? 'souv-tile cadre debout' : 'souv-tile cadre'} style={{ '--forme': forme } as CSSProperties}>
        <Lecteur p={p} poster={thumb(p)} nom={nomDe(p)} depart="tout-de-suite" onFin={() => setForme(0)} />
      </div>
    )
  }
  return (
    <button type="button" className="souv-tile" aria-label={`Lire la ${nomDe(p)}`} onClick={(e) => setForme(formeDe(e.currentTarget.querySelector('img')!) || 4 / 3)}>
      <img src={thumb(p)} alt={alt(p)} loading="lazy" decoding="async" />
      <span className="souv-jouer" aria-hidden="true">
        <Icon name="play" />
      </span>
    </button>
  )
}

function Full(_: { id: string }) {
  const j = useTopic<Jour>(TOPIC)
  const annees = j?.etat === 'ok' ? [...j.annees].sort((a, b) => a.ilya - b.ilya) : []
  return (
    <div className="souv-full">
      <div className="souv-full-h">
        <span className="disp">{j && j.etat !== 'sans-cle' ? `Le ${dayFmt.format(at(j.date))}, les années passées` : 'Souvenirs'}</span>
        <ActButton topic="souvenirs" action="rafraichir" ghost icon="sun">
          Relire Immich
        </ActButton>
      </div>
      {!j && <EmptyState icon="clock">Je regarde dans Immich…</EmptyState>}
      {j?.etat === 'sans-cle' && <NoKey />}
      {j?.etat === 'erreur' && <EmptyState icon="alert">{j.message}</EmptyState>}
      {(j?.etat === 'vide' || (j?.etat === 'ok' && annees.length === 0)) && (
        <EmptyState icon="sun">Aucun souvenir aujourd’hui. Reviens demain.</EmptyState>
      )}
      {annees.map((a) => (
        <section key={a.annee} className="souv-year" aria-label={`${a.annee}`}>
          <h2 className="disp">
            {a.annee} · {ago(a.ilya)}
          </h2>
          <div className="souv-grid">
            {a.photos.map((p) => (
              <Tuile key={p.id} p={p} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

export default defineBloc({
  name: 'souvenirs',
  title: 'Souvenirs',
  icon: 'sun',
  place: 'cote',
  colonne: 2,
  order: 60,
  Card,
  Full,
  sessionKind: 'souvenirs',
  sessionTitle: (id) => (id === 'aujourdhui' ? 'Aujourd’hui' : id),
  commands: [
    { label: 'Souvenirs : voir les photos du jour', hint: 'Immich', run: () => navigate(sessionHref('souvenirs', 'aujourdhui')) },
    {
      label: 'Souvenirs : relire Immich',
      hint: 'Immich',
      run: async () => {
        const j = await getLink().act<Jour>('souvenirs', 'rafraichir')
        return j?.etat === 'ok' ? `${j.annees.reduce((s, a) => s + a.photos.length, 0)} photos ce jour-là.` : 'Souvenirs relus.'
      },
    },
  ],
})
