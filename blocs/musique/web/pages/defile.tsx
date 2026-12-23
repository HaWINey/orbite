/** Le défilement : une seule zone par page, sa position gardée, et seulement les rangées visibles dans la page. */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import { navigate } from '@orbite/core'
import { vers } from '../api.ts'

const Zone = createContext<RefObject<HTMLDivElement>>({ current: null })
export const useZone = () => useContext(Zone)

/* ---------- Les positions ---------- */

/** Une position par passage dans l'historique (retour), et la dernière de chaque page (menu du bloc). */
const parPassage = new Map<string, number>()
const parPage = new Map<string, number>()
let passage = 0
let garder: string | null = null

type Marque = { muPassage?: string; muAvant?: boolean }
const marque = (): Marque => (history.state as Marque | null) ?? {}

/** À appeler quand une page s'ouvre : dit où elle était, et si on peut revenir en arrière dans la musique. */
function arriver(id: string): { cle: string; haut: number } {
  const m = marque()
  const connu = m.muPassage?.endsWith(`|${id}`) ? m.muPassage : undefined
  const cle = connu ?? `${++passage}-${Math.random().toString(36).slice(2, 7)}|${id}`
  if (!connu) history.replaceState({ ...m, muPassage: cle, muAvant: passage > 1 }, '')
  const haut = connu ? (parPassage.get(cle) ?? 0) : garder === id ? (parPage.get(id) ?? 0) : 0
  garder = null
  return { cle, haut }
}
/** Le menu du bloc : revient à la liste là où on l'avait laissée. */
export function ouvrirPage(id: string) {
  garder = id
  navigate(vers(id))
}
/** Retour : la page d'avant si elle est dans la musique, sinon la liste parente. */
export function revenir(parent: string) {
  if (marque().muAvant) history.back()
  else ouvrirPage(parent)
}

export function Defile({ id, children, classe, pret = true, repartir }: { id: string; children: ReactNode; classe?: string; /** Les données sont là : on peut retrouver la position. */ pret?: boolean; /** Commencer en haut quand même. */ repartir?: boolean }) {
  const zone = useRef<HTMLDivElement>(null)
  const but = useRef<{ cle: string; haut: number } | null>(null)
  const reste = useRef(0)
  if (!but.current) {
    but.current = arriver(id)
    reste.current = repartir ? 0 : but.current.haut
  }
  // La page grandit quand ses données arrivent : on essaie jusqu'à atteindre la position, ou jusqu'à ce que l’utilisateur défile.
  useLayoutEffect(() => {
    const el = zone.current
    if (!el || !reste.current || !pret) return
    el.scrollTop = reste.current
    if (Math.abs(el.scrollTop - reste.current) < 2) reste.current = 0
  })
  const laisser = () => void (reste.current = 0)
  return (
    <Zone.Provider value={zone}>
      <div
        ref={zone}
        className={`mu-defile ${classe ?? ''}`}
        onWheel={laisser}
        onTouchStart={laisser}
        onScroll={(e) => {
          if (e.target !== e.currentTarget || reste.current) return
          const h = e.currentTarget.scrollTop
          parPassage.set(but.current!.cle, h)
          parPage.set(id, h)
        }}
      >
        {children}
      </div>
    </Zone.Provider>
  )
}

/* ---------- Les rangées visibles ---------- */

const EN_PLUS = 5
export type Prise = { viser: (i: number, comment?: 'haut' | 'voir') => void }

/**
 * `total` éléments en rangées de `colonnes`, toutes de la même hauteur : la page garde sa vraie longueur
 * (barre de défilement stable), mais seules les rangées à l'écran existent.
 */
export function Virtuel(props: {
  total: number
  hauteur: number
  colonnes?: number
  classe?: string
  /** `haut` : hors de la suite, à placer soi-même à cette hauteur (voir `garder`). */
  rendre: (i: number, haut?: number) => ReactNode
  /** Un rang qui reste dans la page même loin de l'écran (la ligne tenue pendant un glissement). */
  garder?: number
  /** Les rangs à l'écran ont changé. */
  onVoir?: (de: number, a: number) => void
  /** Le premier rang vraiment visible (pour la lettre en cours). */
  onPremier?: (i: number) => void
  prise?: MutableRefObject<Prise | null>
  attrs?: Record<string, string | number | undefined>
}) {
  const { total, hauteur, colonnes = 1, classe, rendre, onVoir, onPremier, prise, attrs, garder = -1 } = props
  const zone = useZone()
  const long = useRef<HTMLDivElement>(null)
  const rangees = Math.ceil(total / colonnes)
  const [[de, a], setPlage] = useState<[number, number]>([0, 20])

  /** Où commence la liste dans la zone qui défile (un en-tête peut être au-dessus). */
  const depart = useCallback(() => {
    const [z, l] = [zone.current, long.current]
    return z && l ? l.getBoundingClientRect().top - z.getBoundingClientRect().top + z.scrollTop : 0
  }, [zone])

  const mesurer = useCallback(() => {
    const z = zone.current
    if (!z) return
    const haut = z.scrollTop - depart()
    const vue = z.clientHeight || 800
    const d = Math.max(0, Math.floor(haut / hauteur) - EN_PLUS)
    const f = Math.min(rangees, Math.ceil((haut + vue) / hauteur) + EN_PLUS)
    setPlage((p) => (p[0] === d && p[1] === f ? p : [d, Math.max(d, f)]))
    onPremier?.(Math.max(0, Math.ceil(haut / hauteur - 0.3)) * colonnes)
  }, [zone, depart, hauteur, rangees, colonnes, onPremier])

  useLayoutEffect(mesurer, [mesurer])
  useEffect(() => {
    const z = zone.current
    if (!z) return
    let im = 0
    const f = () => {
      cancelAnimationFrame(im)
      im = requestAnimationFrame(mesurer)
    }
    z.addEventListener('scroll', f, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(f)
    ro?.observe(z)
    // Un en-tête qui grandit (image, texte) déplace la liste.
    if (long.current?.parentElement) ro?.observe(long.current.parentElement)
    return () => {
      cancelAnimationFrame(im)
      z.removeEventListener('scroll', f)
      ro?.disconnect()
    }
  }, [zone, mesurer])

  const [premier, dernier] = [de * colonnes, Math.min(total, a * colonnes)]
  useEffect(() => {
    if (dernier > premier) onVoir?.(premier, dernier - 1)
  }, [premier, dernier, onVoir])

  useEffect(() => {
    if (!prise) return
    prise.current = {
      viser(i, comment = 'voir') {
        const z = zone.current
        if (!z) return
        const y = depart() + Math.floor(i / colonnes) * hauteur
        // La barre collée en haut de la zone cache les premières lignes.
        const marge = parseFloat(getComputedStyle(z).scrollPaddingTop) || 0
        if (comment === 'haut') z.scrollTop = y - marge
        else if (y - marge < z.scrollTop) z.scrollTop = y - marge
        else if (y + hauteur > z.scrollTop + z.clientHeight) z.scrollTop = y + hauteur - z.clientHeight
        mesurer()
      },
    }
    return () => void (prise.current = null)
  }, [prise, zone, depart, colonnes, hauteur, mesurer])

  const items: ReactNode[] = []
  // Toujours dans l'ordre des rangs : l'élément gardé n'est jamais déplacé dans la page, donc le doigt ne le perd pas.
  const loin = garder >= 0 && garder < total && (garder < premier || garder >= dernier)
  if (loin && garder < premier) items.push(rendre(garder, (garder - de) * hauteur))
  for (let i = premier; i < dernier; i++) items.push(rendre(i))
  if (loin && garder >= dernier) items.push(rendre(garder, (garder - de) * hauteur))
  return (
    <div ref={long} className="mu-long" style={{ height: rangees * hauteur }} {...attrs}>
      <div className={classe} role="presentation" style={{ transform: `translateY(${de * hauteur}px)`, ...(colonnes > 1 ? { gridTemplateColumns: `repeat(${colonnes}, minmax(0, 1fr))` } : {}) }}>
        {items}
      </div>
    </div>
  )
}

/** La largeur d'un élément, suivie. */
export function useLargeur<T extends HTMLElement>(defaut = 1000): [RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [l, setL] = useState(defaut)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const f = () => el.clientWidth && setL(el.clientWidth)
    f()
    const ro = new ResizeObserver(f)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, l]
}
