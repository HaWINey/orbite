/** La planète musicale : les artistes de l’utilisateur en orbite, les plus écoutés près du centre. Le dessin est dans ciel.ts. */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Btn, Icon, usePhase } from '@orbite/core'
import type { Planete, Source } from '../../types.ts'
import { useLire, vers } from '../api.ts'
import { bascule, melanger, useLecteurPart } from '../lecteur/index.ts'
import { calme, sansFocus, useEnVue } from '../lecteur/vue.ts'
import { Ciel } from './ciel.ts'
import { Defile } from './defile.tsx'
import { Erreur } from './etats.tsx'
import { Icone, Lire } from './icones.tsx'
import { nb, pl, simple } from './mots.ts'
import { Pochette } from './Pochette.tsx'
import './planete.css'

type Astre = Planete['astres'][number]

/** Où en était le ciel : le retour d'une page d'artiste le retrouve tel quel. */
const garde = { t: 0, d: 0 }
/** Un doigt qui bouge moins que ça a seulement touché. */
const GLISSE = 8

const motEcoutes = (a: Astre) => (a.ecoutes > 0 ? pl(a.ecoutes, 'écoute') : 'Dans tes aimés')

export function PagePlanete() {
  const { data, erreur, relire } = useLire<Planete>('planete')
  const astres = useMemo(() => [...(data?.astres ?? [])].sort((a, b) => b.poids - a.poids), [data])
  const [id, setId] = useState<string | null>(null)
  /** Sur grand écran, la fiche prend le coin libre : jamais par-dessus la lune qu'on vient de choisir. */
  const [haut, setHaut] = useState(false)
  const choisir = useCallback((x: string | null, enBas = false) => (setId(x), setHaut(enBas)), [])
  const rang = astres.findIndex((a) => a.id === id)
  const choisi = astres[rang]
  return (
    <Defile id="planete" classe="mup">
      <h1 className="sr">Ta planète musicale</h1>
      <Scene astres={astres} choisi={rang} choisir={choisir} />
      <div className={choisi && haut ? 'mup-bas haut' : 'mup-bas'}>
        {choisi ? (
          <Fiche key={choisi.id} a={choisi} rang={rang + 1} fermer={() => setId(null)} />
        ) : erreur && !data ? (
          <Erreur mot={erreur} relire={relire} />
        ) : !data ? (
          <p className="mup-mot" role="status"><b>J’aligne les planètes…</b></p>
        ) : !astres.length ? (
          <Desert />
        ) : (
          <p className="mup-mot">
            <b>{astres.length === 1 ? 'Un artiste en orbite' : `${nb(astres.length)} artistes en orbite`}</b>
            <span>Les plus écoutés tournent près du centre. Touche une lune.</span>
          </p>
        )}
      </div>
    </Defile>
  )
}

function Desert() {
  const charge = useLecteurPart((e) => e.charge)
  const erreur = useLecteurPart((e) => e.erreur)
  return (
    <div className="mup-mot">
      <b>Ton ciel est encore vide</b>
      <span>Écoute de la musique : tes artistes viendront se mettre en orbite.</span>
      <Btn onClick={() => void melanger({ type: 'tout' })} disabled={charge}>
        <Icone nom="melange" />
        Mélanger ma musique
      </Btn>
      {erreur && <em role="alert">{erreur}</em>}
    </div>
  )
}

/** L'artiste choisi : ses chiffres, l'écouter, aller à sa page. */
function Fiche({ a, rang, fermer }: { a: Astre; rang: number; fermer: () => void }) {
  const ici = useLecteurPart((e) => !!e.piste && !e.extrait && e.source.type === 'artiste' && e.source.id === a.id)
  const enLecture = useLecteurPart((e) => e.enLecture)
  const charge = useLecteurPart((e) => e.charge)
  const erreur = useLecteurPart((e) => e.erreur)
  const source: Source = { type: 'artiste', id: a.id, nom: a.nom }
  return (
    <section className="mup-fiche" aria-label={a.nom}>
      <Pochette nom={a.nom} image={a.image} taille={300} />
      <div className="mup-tx">
        <h2 title={a.nom}>{a.nom}</h2>
        <p>
          <b>{motEcoutes(a)}</b>
          <span>{[rang === 1 ? 'ton artiste numéro 1' : `${rang}e du ciel`, a.genre].filter(Boolean).join(' · ')}</span>
        </p>
      </div>
      <button type="button" className="mup-fermer" aria-label="Fermer la fiche" onClick={fermer}>
        <Icon name="x" />
      </button>
      <div className="mup-gestes">
        <button type="button" className="btn mu-fort" disabled={charge && !ici} onClick={() => (ici ? bascule() : void melanger(source))}>
          {ici && enLecture ? <Icone nom="pause" /> : <Lire />}
          {ici ? (enLecture ? 'Pause' : 'Reprendre') : 'Écouter'}
        </button>
        <a className="btn" href={vers(`artiste:${a.id}`)}>
          <Icone nom="artiste" />
          Voir l’artiste
        </a>
      </div>
      {erreur && <em role="alert">{erreur}</em>}
    </section>
  )
}

function Scene({ astres, choisi, choisir }: { astres: Astre[]; choisi: number; choisir: (id: string | null, enBas?: boolean) => void }) {
  const boite = useRef<HTMLDivElement>(null)
  const fond = useRef<HTMLCanvasElement>(null)
  const scene = useRef<HTMLCanvasElement>(null)
  const ciel = useRef<Ciel | null>(null)
  const liste = useRef<HTMLUListElement>(null)
  const phase = usePhase()
  const vue = useEnVue(boite)
  const [immobile, setImmobile] = useState(calme)
  /** La seule lune que Tab atteint ; les flèches passent aux autres. */
  const [ancre, setAncre] = useState(0)
  const enLecture = useLecteurPart((e) => e.enLecture)
  const artisteId = useLecteurPart((e) => (e.extrait ? '' : (e.piste?.artisteId ?? '')))
  const artiste = useLecteurPart((e) => e.extrait?.artiste ?? e.piste?.artiste ?? '')
  const joue = useMemo(() => {
    const i = artisteId ? astres.findIndex((a) => a.id === artisteId) : -1
    return i >= 0 || !artiste ? i : astres.findIndex((a) => simple(a.nom) === simple(artiste))
  }, [astres, artisteId, artiste])

  useEffect(() => {
    const m = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
    const f = () => setImmobile(calme())
    m?.addEventListener?.('change', f)
    return () => m?.removeEventListener?.('change', f)
  }, [])

  useEffect(() => {
    const c = new Ciel(fond.current!, scene.current!, () => c.dessiner(0))
    c.t = garde.t
    c.d = garde.d
    ciel.current = c
    return () => {
      garde.t = c.t
      garde.d = c.d
      c.fermer()
    }
  }, [])

  // La taille, la liste ou le moment de la journée change : tout se replace.
  useEffect(() => {
    const el = boite.current!
    const pose = () => {
      ciel.current!.poser(astres, el.clientWidth, el.clientHeight)
      ciel.current!.dessiner(0)
    }
    pose()
    let vivant = true
    // Les noms sont écrits sur le canvas : on redessine quand la police est là.
    void document.fonts?.ready.then(() => vivant && ciel.current!.dessiner(0))
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (el.clientWidth !== ciel.current!.s.W || el.clientHeight !== ciel.current!.s.H) pose()
    })
    ro?.observe(el)
    return () => {
      vivant = false
      ro?.disconnect()
    }
  }, [astres, phase])

  useEffect(() => {
    const c = ciel.current!
    Object.assign(c, { choisi, joue, enLecture })
    c.dessiner(0)
  }, [choisi, joue, enLecture])

  useEffect(() => {
    if (!vue || immobile || typeof requestAnimationFrame === 'undefined') return
    let id = 0
    let avant = 0
    const image = (ts: number) => {
      ciel.current!.dessiner(avant ? Math.min(0.05, (ts - avant) / 1000) : 0)
      avant = ts
      id = requestAnimationFrame(image)
    }
    id = requestAnimationFrame(image)
    return () => cancelAnimationFrame(id)
  }, [vue, immobile])

  const prendre = (i: number) => {
    const { s, places } = ciel.current!
    const p = places[i]
    choisir(astres[i]?.id ?? null, !!p && p.x > s.W * 0.55 && p.y > s.H * 0.45)
  }

  /* ---------- Le doigt ---------- */
  const geste = useRef<{ id: number; x: number; y: number; x0: number; y0: number; le: number; glisse: boolean } | null>(null)
  const ou = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top] as const
  }
  const viser = (i: number) => {
    const c = ciel.current!
    if (c.vise === i) return
    c.vise = i
    scene.current!.style.cursor = i >= 0 ? 'pointer' : ''
    if (immobile) c.dessiner(0)
  }
  const bouge = (e: PointerEvent) => {
    const g = geste.current
    const c = ciel.current!
    const [x, y] = ou(e)
    if (!g) return void (e.pointerType === 'mouse' && viser(c.sous(x, y)))
    if (e.pointerId !== g.id) return
    if (!g.glisse && Math.hypot(x - g.x0, y - g.y0) < GLISSE) return
    g.glisse = true
    viser(-1)
    c.pousser(x - g.x, y - g.y, (e.timeStamp - g.le) / 1000)
    Object.assign(g, { x, y, le: e.timeStamp })
    if (immobile) {
      c.elan = 0
      c.dessiner(0)
    }
  }
  const lache = (e: PointerEvent) => {
    const g = geste.current
    if (!g || e.pointerId !== g.id) return
    geste.current = null
    const c = ciel.current!
    if (g.glisse) {
      // Le doigt s'est arrêté avant de se lever : pas d'élan.
      if (e.timeStamp - g.le > 90) c.elan = 0
      return
    }
    if (e.type !== 'pointerup') return
    const i = c.sous(...ou(e))
    prendre(i)
    if (i >= 0) setAncre(i)
  }

  /* ---------- Le clavier et VoiceOver ---------- */
  const place = Math.min(ancre, Math.max(0, astres.length - 1))
  const touche = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && choisi >= 0) {
      e.preventDefault()
      return choisir(null)
    }
    const n = astres.length
    const vers = { ArrowRight: place + 1, ArrowDown: place + 1, ArrowLeft: place - 1, ArrowUp: place - 1, Home: 0, End: n - 1 }[e.key]
    if (vers === undefined || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    const i = (vers + n) % n
    setAncre(i)
    liste.current?.querySelectorAll('button')[i]?.focus({ preventScroll: true })
  }

  return (
    <div className="mup-scene" ref={boite}>
      <canvas ref={fond} className="mup-fond" aria-hidden="true" />
      <canvas
        ref={scene}
        className="mup-ciel"
        aria-hidden="true"
        onMouseDown={sansFocus}
        onPointerDown={(e) => {
          if (e.button || geste.current) return
          const [x, y] = ou(e)
          geste.current = { id: e.pointerId, x, y, x0: x, y0: y, le: e.timeStamp, glisse: false }
          ciel.current!.elan = 0
          e.currentTarget.setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={bouge}
        onPointerUp={lache}
        onPointerCancel={lache}
        onPointerLeave={() => geste.current || viser(-1)}
      />
      {astres.length > 0 && (
        <ul ref={liste} className="sr" aria-label="Tes artistes, du plus écouté au moins écouté" onKeyDown={touche}>
          {astres.map((a, i) => (
            <li key={a.id}>
              <button
                type="button"
                tabIndex={i === place ? 0 : -1}
                aria-pressed={i === choisi}
                onClick={() => prendre(i === choisi ? -1 : i)}
                onFocus={() => (setAncre(i), viser(i))}
                onBlur={() => viser(-1)}
              >
                {a.nom}, {motEcoutes(a)}{i === joue ? ', en lecture' : ''}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
