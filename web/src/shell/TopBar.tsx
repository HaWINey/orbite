import { useEffect, useState, type ReactNode } from 'react'
import { setSessionStatusSlot } from '../core/session.ts'
import { Icon, Logo } from '../core/icons.tsx'
import { navigate } from '../core/route.ts'
import { useLinkStatus, useTopic } from '../core/runtime.ts'
import { formatSpan } from '../core/time.ts'
import type { AToiEntry, HostInfo } from '../core/types.ts'
import { Dot, Porthole } from '../core/ui.tsx'

/** « reconnexion… » discret, seulement si la coupure dure plus d'une seconde. */
function Reco() {
  const status = useLinkStatus()
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (status === 'online') return setShow(false)
    const t = setTimeout(() => setShow(true), 1200)
    return () => clearTimeout(t)
  }, [status])
  return show ? (
    <span className="reco" role="status">
      <Dot tone="warn" />
      reconnexion…
    </span>
  ) : null
}

function Host() {
  const host = useTopic<HostInfo>('core:host')
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000)
    return () => clearInterval(t)
  }, [])
  if (!host) return <span className="host" />
  return (
    <span className="host">
      <Dot tone="ok" />
      <strong>{host.name}</strong>
      {host.dev ? 'mode dev' : `en ligne depuis ${formatSpan(Date.now() - host.bootAt)}`}
    </span>
  )
}

function Search({ onOpen, small }: { onOpen: () => void; small?: boolean }) {
  return (
    <>
      <button type="button" className={small ? 'cmd sm' : 'cmd'} onClick={onOpen}>
        <Icon name="search" />
        <span>{small ? 'Chercher…' : 'Chercher, lancer, ouvrir…'}</span>
        <kbd>⌘K</kbd>
      </button>
      <button type="button" className="ib" aria-label="Chercher" onClick={onOpen}>
        <Icon name="search" />
      </button>
    </>
  )
}

export function MaisonBar({ onSearch, ranger, onRanger, haut }: { haut?: ReactNode; onSearch: () => void; ranger: boolean; onRanger: () => void }) {
  return (
    <header className="top">
      <a className="brand" href="#/" aria-label="Orbite, Maison">
        <Logo />
        {'ORBITE'}
      </a>
      <Host />
      <Reco />
      <Search onOpen={onSearch} />
      {haut}
      <button type="button" className="ranger" aria-pressed={ranger} aria-label={ranger ? 'Terminer le rangement' : 'Réarranger la Maison'} title="Déplacer, cacher ou montrer des blocs" onClick={onRanger}>
        <Icon name={ranger ? 'check' : 'grid'} />
        <span>{ranger ? 'Terminé' : 'Réarranger'}</span>
      </button>
    </header>
  )
}

export function SessionBar({ title, icon, where, onSearch, haut }: { haut?: ReactNode; title: string; icon?: string; where?: string; onSearch: () => void }) {
  const atoi = useTopic<AToiEntry[]>('core:atoi') ?? []
  const here = location.hash
  const others = atoi.filter((e) => e.href !== here).length
  return (
    <header className="top">
      <button type="button" className="back" onClick={() => navigate('#/')}>
        <Icon name="back" />
        Maison
      </button>
      <Porthole size="small" />
      <span className="title">
        {icon && <Icon name={icon} />}
        <b>{title}</b>
        {where && <span className="where">{where}</span>}
        {/* La pastille d'état de la vue (SessionStatus du bloc) vient se poser ici. */}
        <span className="status" ref={setSessionStatusSlot} />
      </span>
      <Reco />
      {others > 0 && (
        <a className="others" href="#/" style={{ textDecoration: 'none' }}>
          <span className="n">{others}</span>
          <span>
            <span className="lbl-long">{others > 1 ? 'autres choses' : 'autre chose'} </span>à toi
          </span>
        </a>
      )}
      <span style={{ marginLeft: others > 0 ? 0 : 'auto' }} />
      <Search onOpen={onSearch} small />
      {haut}
    </header>
  )
}
