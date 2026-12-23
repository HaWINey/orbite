import { useEffect, useRef, useState } from 'react'
import type { WebBloc } from '../core/blocs.ts'
import { Icon } from '../core/icons.tsx'
import { navigate, type Route } from '../core/route.ts'

/** Au-delà de quatre onglets de blocs, trois restent dans la barre et les autres vont sous « Plus » : rien ne déborde. */
const PLACES = 4

/** Onglets du bas (téléphone) : Maison, les blocs qui déclarent `tab`, Chercher, et « Plus » s'il y en a trop. */
export function TabBar({ blocs, route, atoi, onSearch }: { blocs: WebBloc[]; route: Route; atoi: number; onSearch: () => void }) {
  const [ouvert, setOuvert] = useState(false)
  const nav = useRef<HTMLElement>(null)
  const plus = useRef<HTMLButtonElement>(null)
  const tabs = blocs.filter((b) => b.tab)
  const barre = tabs.length <= PLACES ? tabs : tabs.filter((b) => !b.tab!.plus).slice(0, PLACES - 1)
  const reste = tabs.filter((b) => !barre.includes(b))
  const onMaison = route.view === 'maison'
  const ici = (b: WebBloc) => (route.view === 'tab' && route.name === b.name) || (route.view === 'session' && route.kind === b.sessionKind)

  useEffect(() => setOuvert(false), [route])
  useEffect(() => {
    if (!ouvert) return
    const dehors = (e: Event) => !nav.current?.contains(e.target as Node) && setOuvert(false)
    document.addEventListener('pointerdown', dehors)
    return () => document.removeEventListener('pointerdown', dehors)
  }, [ouvert])

  const onglet = (b: WebBloc) => (
    <button key={b.name} type="button" aria-current={ici(b) ? 'page' : undefined} onClick={() => { setOuvert(false); navigate(`#/t/${b.name}`) }}>
      <Icon name={b.tab!.icon} />
      {b.tab!.label}
    </button>
  )
  return (
    <nav
      className="tabbar"
      aria-label="Onglets"
      ref={nav}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !ouvert) return
        e.preventDefault()
        setOuvert(false)
        plus.current?.focus()
      }}
    >
      {ouvert && reste.length > 0 && <div className="tabplus" id="tabplus" role="group" aria-label="Plus d’onglets">{reste.map(onglet)}</div>}
      <button type="button" aria-current={onMaison ? 'page' : undefined} onClick={() => { setOuvert(false); navigate('#/') }}>
        <Icon name="home" />
        Maison
        {!onMaison && atoi > 0 && <span className="bd">{atoi}</span>}
      </button>
      {barre.map(onglet)}
      <button type="button" onClick={() => { setOuvert(false); onSearch() }}>
        <Icon name="search" />
        Chercher
      </button>
      {reste.length > 0 && (
        <button ref={plus} type="button" aria-expanded={ouvert} aria-controls="tabplus" aria-current={reste.some(ici) ? 'true' : undefined} onClick={() => setOuvert(!ouvert)}>
          <Icon name="grid" />
          Plus
        </button>
      )}
    </nav>
  )
}
