/** Le contenu d'un dossier, en liste ou en grille. Seules les lignes à l'écran existent : 10 000 fichiers restent fluides. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Icon } from '@orbite/core'
import { joindre, type Entree } from '../server/types.ts'
import { ICONE, poids, quand, vignette } from './api.ts'

export type Vue = 'liste' | 'grille'
const IMAGES = new Set(['image', 'raw', 'video'])
/** Où on en était dans chaque dossier : revenir en arrière garde sa place. */
const places = new Map<string, number>()

export function Mini({ chemin, e }: { chemin: string; e: Entree }) {
  const [rate, setRate] = useState(false)
  if (!IMAGES.has(e.genre) || rate) return <Icon name={ICONE[e.genre]} />
  return (
    <>
      <img src={vignette(chemin, 360, e.mtime)} alt="" decoding="async" draggable={false} onError={() => setRate(true)} />
      {e.genre !== 'image' && <small className="fi-sorte">{e.genre === 'raw' ? 'RAW' : 'Vidéo'}</small>}
    </>
  )
}

export function Rayons(props: {
  dossier: string
  entrees: Entree[]
  vue: Vue
  onOuvrir: (e: Entree) => void
  onParent?: () => void
  choisis: Set<string>
  /** Toucher = choisir (téléphone, sélecteur). Les dossiers s'ouvrent quand même si `dossiersOuvrent`. */
  modeChoix?: boolean
  dossiersOuvrent?: boolean
  onChoisir?: (noms: Set<string>) => void
  /** Suppr, F2 sur l'élément du curseur (ou le choix). */
  onTouche?: (touche: 'jeter' | 'renommer', nom: string) => void
}) {
  const { dossier, entrees, vue, onOuvrir, onParent, choisis, modeChoix, dossiersOuvrent, onChoisir, onTouche } = props
  const boite = useRef<HTMLDivElement>(null)
  const [dim, setDim] = useState({ w: 800, h: 600 })
  const [haut, setHaut] = useState(0)
  const [curseur, setCurseur] = useState(0)
  const ancre = useRef(0)
  const appui = useRef<{ t: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  const tenu = useRef(false)

  const cols = vue === 'grille' ? Math.max(2, Math.floor((dim.w - 16) / (dim.w < 600 ? 112 : 168))) : 1
  const cellule = (dim.w - 16) / cols
  const rang = vue === 'grille' ? Math.round(cellule * 0.72) + 46 : dim.w < 600 ? 58 : 42
  const premier = Math.max(0, Math.floor(haut / rang) - 3)
  const dernier = Math.min(Math.ceil(entrees.length / cols), Math.ceil((haut + dim.h) / rang) + 3)

  useLayoutEffect(() => {
    const el = boite.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(() => el.clientWidth && setDim({ w: el.clientWidth, h: el.clientHeight }))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = boite.current
    if (el) el.scrollTop = places.get(dossier) ?? 0
    setHaut(el?.scrollTop ?? 0)
    setCurseur(0)
    ancre.current = 0
  }, [dossier])

  const aller = (i: number) => {
    const n = Math.max(0, Math.min(entrees.length - 1, i))
    setCurseur(n)
    const el = boite.current
    if (!el) return n
    const y = Math.floor(n / cols) * rang
    if (y < el.scrollTop) el.scrollTop = y
    else if (y + rang > el.scrollTop + el.clientHeight) el.scrollTop = y + rang - el.clientHeight
    return n
  }
  const plage = (a: number, b: number) => new Set(entrees.slice(Math.min(a, b), Math.max(a, b) + 1).map((e) => e.nom))
  const basculer = (nom: string) => {
    const s = new Set(choisis)
    if (!s.delete(nom)) s.add(nom)
    onChoisir?.(s)
  }
  const lacher = () => {
    if (appui.current) clearTimeout(appui.current.t)
    appui.current = null
  }
  useEffect(() => lacher, [])
  /** Clic droit, ou un doigt qui reste posé : choisir cet élément. */
  const saisir = (nom: string) => onChoisir && !choisis.has(nom) && onChoisir(modeChoix ? new Set([...choisis, nom]) : new Set([nom]))
  const cliquer = (i: number, ev: MouseEvent) => {
    if (tenu.current) return void (tenu.current = false)
    const e = entrees[i]
    setCurseur(i)
    if (onChoisir && ev.shiftKey) return onChoisir(plage(ancre.current, i))
    ancre.current = i
    if (onChoisir && (ev.metaKey || ev.ctrlKey)) return basculer(e.nom)
    if (onChoisir && modeChoix && !(dossiersOuvrent && e.genre === 'dossier')) return basculer(e.nom)
    onOuvrir(e)
  }
  const touche = (ev: KeyboardEvent) => {
    const e = entrees[curseur]
    const pas: Record<string, number> = { ArrowDown: cols, ArrowUp: -cols, ArrowRight: 1, ArrowLeft: -1, PageDown: cols * 8, PageUp: -cols * 8, Home: -1e9, End: 1e9 }
    if ((ev.metaKey && ev.key === 'ArrowUp') || ev.key === 'Backspace') onParent?.()
    else if (ev.key === 'a' && (ev.metaKey || ev.ctrlKey) && onChoisir) onChoisir(new Set(entrees.map((x) => x.nom)))
    else if (ev.metaKey || ev.ctrlKey || ev.altKey) return
    else if (e && onTouche && (ev.key === 'Delete' || ev.key === 'F2')) onTouche(ev.key === 'F2' ? 'renommer' : 'jeter', e.nom)
    else if (pas[ev.key]) {
      const n = aller(curseur + pas[ev.key])
      if (ev.shiftKey && onChoisir) onChoisir(plage(ancre.current, n))
      else ancre.current = n
    } else if (e && ev.key === ' ' && modeChoix) basculer(e.nom)
    else if (e && (ev.key === 'Enter' || ev.key === ' ')) onOuvrir(e)
    else return
    ev.preventDefault()
  }
  // La liste raccourcie par la recherche : le curseur reste dedans.
  useEffect(() => setCurseur((c) => Math.min(c, Math.max(0, entrees.length - 1))), [entrees.length])

  return (
    <div
      ref={boite}
      className={`fi-rayons ${vue}${modeChoix ? ' choix' : ''}`}
      role="listbox"
      aria-label="Fichiers"
      aria-multiselectable={!!onChoisir}
      aria-activedescendant={entrees[curseur] ? `fi-${curseur}` : undefined}
      tabIndex={0}
      onKeyDown={touche}
      onScroll={(ev) => {
        const y = ev.currentTarget.scrollTop
        places.set(dossier, y)
        if (Math.floor(y / rang) !== Math.floor(haut / rang)) setHaut(y)
      }}
    >
      <div className="fi-long" style={{ height: Math.ceil(entrees.length / cols) * rang }}>
        {entrees.slice(premier * cols, dernier * cols).map((e, k) => {
          const i = premier * cols + k
          const pris = choisis.has(e.nom)
          return (
            <div
              key={e.nom}
              id={`fi-${i}`}
              role="option"
              aria-selected={pris}
              aria-label={e.nom}
              className={`fi-item${i === curseur ? ' ici' : ''}`}
              style={{ top: Math.floor(i / cols) * rang, left: 8 + (i % cols) * cellule, width: cellule, height: rang }}
              title={e.nom}
              onClick={(ev) => cliquer(i, ev)}
              onContextMenu={(ev) => {
                if (!onChoisir) return
                ev.preventDefault()
                setCurseur(i)
                saisir(e.nom)
              }}
              onTouchStart={(ev) => {
                lacher()
                tenu.current = false
                const d = ev.touches[0]
                if (onChoisir && ev.touches.length === 1) appui.current = { x: d.clientX, y: d.clientY, t: setTimeout(() => ((tenu.current = true), saisir(e.nom)), 450) }
              }}
              onTouchMove={(ev) => {
                const a = appui.current
                if (a && Math.hypot(ev.touches[0].clientX - a.x, ev.touches[0].clientY - a.y) > 8) lacher()
              }}
              onTouchEnd={lacher}
              onTouchCancel={lacher}
            >
              <span className={`fi-mini ${e.genre}`}>
                <Mini chemin={joindre(dossier, e.nom)} e={e} />
                {modeChoix && !(dossiersOuvrent && e.genre === 'dossier') && <span className="fi-coche">{pris && <Icon name="check" />}</span>}
              </span>
              <b>{e.nom}</b>
              <span className="fi-date">{quand(e.mtime)}</span>
              <span className="fi-poids">{e.genre === 'dossier' ? 'Dossier' : poids(e.taille)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
