/** Le menu d'un titre (fenêtre près du bouton sur Mac, feuille du bas sur téléphone) et le petit mot qui confirme. */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@orbite/core'
import { Icone } from './icones.tsx'

export type Choix = { nom: string; icone?: string; icon?: string; faire: () => unknown } | 'trait'
export type Geste = { nom: string; faire: () => unknown }
type Ouvert = { x: number; y: number; droite: boolean; titre: string; sous?: string; image?: ReactNode; choix: Choix[]; retour: HTMLElement | null }
type Outils = {
  ouvrir: (ev: MouseEvent, o: { titre: string; sous?: string; image?: ReactNode; choix: Choix[] }) => void
  /** Un petit mot en bas de l'écran ; `geste` y ajoute un bouton (« Annuler »). Un mot vide efface le dernier. */
  dire: (mot: string, mauvais?: boolean, geste?: Geste) => void
  /** Ouvre une fenêtre (web/pages/Fenetre.tsx) par-dessus la page. */
  montrer: (rendu: (fermer: () => void) => ReactNode) => void
}
const Contexte = createContext<Outils>({ ouvrir: () => {}, dire: () => {}, montrer: () => {} })
export const useMenu = () => useContext(Contexte)

/** Lance quelque chose et montre l'erreur, s'il y en a une, dans le petit mot. */
export function useFaire() {
  const { dire } = useMenu()
  return useCallback(
    async (f: () => unknown, bon?: string) => {
      try {
        await f()
        if (bon) dire(bon)
        return true
      } catch (e) {
        dire(e instanceof Error ? e.message : String(e), true)
        return false
      }
    },
    [dire],
  )
}

export function AvecMenu({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<Ouvert | null>(null)
  const [mot, setMot] = useState<{ t: string; mauvais?: boolean; geste?: Geste; n: number } | null>(null)
  const [fenetre, setFenetre] = useState<{ rendu: (fermer: () => void) => ReactNode; retour: HTMLElement | null } | null>(null)
  const n = useRef(0)
  useEffect(() => {
    if (!mot) return
    const t = setTimeout(() => setMot(null), mot.geste ? 10_000 : mot.mauvais ? 6000 : 2600)
    return () => clearTimeout(t)
  }, [mot])
  const outils = useMemo<Outils>(
    () => ({
      ouvrir: (ev, o) => {
        ev.preventDefault()
        ev.stopPropagation()
        const el = ev.currentTarget as HTMLElement
        const clic = ev.type === 'contextmenu' && ev.clientX > 0
        const r = el.getBoundingClientRect()
        setMenu({ ...o, x: clic ? ev.clientX : r.right, y: clic ? ev.clientY : r.bottom + 4, droite: !clic, retour: document.activeElement as HTMLElement | null })
      },
      dire: (t, mauvais, geste) => setMot(t ? { t, mauvais, geste, n: ++n.current } : null),
      montrer: (rendu) => setFenetre({ rendu, retour: document.activeElement as HTMLElement | null }),
    }),
    [],
  )
  return (
    <Contexte.Provider value={outils}>
      {children}
      {menu && createPortal(<Menu m={menu} fermer={() => (setMenu(null), menu.retour?.focus?.())} />, document.body)}
      {fenetre && createPortal(fenetre.rendu(() => (setFenetre(null), fenetre.retour?.focus?.())), document.body)}
      {mot &&
        createPortal(
          <div key={mot.n} className={`mu-mot ${mot.mauvais ? 'mauvais' : ''}`} role={mot.mauvais ? 'alert' : 'status'}>
            <Icon name={mot.mauvais ? 'alert' : 'check'} />
            <span>{mot.t}</span>
            {mot.geste && (
              <button type="button" onClick={() => (setMot(null), void mot.geste!.faire())}>
                {mot.geste.nom}
              </button>
            )}
          </div>,
          document.body,
        )}
    </Contexte.Provider>
  )
}

function Menu({ m, fermer }: { m: Ouvert; fermer: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: m.x, top: m.y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width: w, height: h } = el.getBoundingClientRect()
    setPos({
      left: Math.max(8, Math.min(m.droite ? m.x - w : m.x, innerWidth - w - 8)),
      top: m.y + h > innerHeight - 8 ? Math.max(8, m.y - h - (m.droite ? 36 : 0)) : m.y,
    })
    el.querySelector<HTMLElement>('button')?.focus()
  }, [m])
  const touche = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      return fermer()
    }
    const pas = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!pas) return
    e.preventDefault()
    const l = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
    l[(l.indexOf(document.activeElement as HTMLElement) + pas + l.length) % l.length]?.focus()
  }
  return (
    <div className="mu-voile" onClick={fermer} onContextMenu={(e) => (e.preventDefault(), fermer())}>
      <div ref={ref} className="mu-menu" role="menu" aria-label={m.titre} style={pos} onKeyDown={touche} onClick={(e) => e.stopPropagation()}>
        <div className="mu-menu-tete" role="presentation">
          {m.image}
          <span>
            <b>{m.titre}</b>
            {m.sous && <small>{m.sous}</small>}
          </span>
        </div>
        {m.choix.map((c, i) =>
          c === 'trait' ? (
            <hr key={i} />
          ) : (
            <button key={i} type="button" role="menuitem" onClick={() => (fermer(), void c.faire())}>
              {c.icone ? <Icone nom={c.icone} /> : <Icon name={c.icon ?? 'chev'} />}
              {c.nom}
            </button>
          ),
        )}
      </div>
    </div>
  )
}
