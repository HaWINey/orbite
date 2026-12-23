import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { Btn, Dot } from '@orbite/core'
import type { LogMsg } from '../types.ts'
import { heureQc } from './format.ts'

const MAX = 2000
type Ligne = [0 | 1, number, string]
type Statut = 'connexion' | 'direct' | 'fin' | 'coupe' | 'erreur'

/** L'adresse du WebSocket des logs, sur le même hôte que la page. */
export function urlLogs(id: string, tail = 300): string {
  const u = new URL(`/b/docker/logs/${encodeURIComponent(id)}?tail=${tail}`, location.href)
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  return u.toString()
}

/** Les logs d'un conteneur, en direct (les 300 dernières lignes, puis la suite). */
export function Logs({ id }: { id: string }) {
  const lignes = useRef<Ligne[]>([])
  const [, rendre] = useReducer((n: number) => n + 1, 0)
  const [statut, setStatut] = useState<Statut>('connexion')
  const [erreur, setErreur] = useState('')
  const [essai, setEssai] = useState(0)
  const boite = useRef<HTMLPreElement>(null)
  const colle = useRef(true)
  // Le dernier défilement fait par le code : un événement « scroll » qui y correspond ne décolle pas du bas.
  const auto = useRef(-1)

  useEffect(() => {
    lignes.current = []
    colle.current = true
    setStatut('connexion')
    rendre()
    let fin = false
    const ws = new WebSocket(urlLogs(id))
    ws.onmessage = (ev) => {
      let m: LogMsg
      try {
        m = JSON.parse(String(ev.data))
      } catch {
        return
      }
      if (m.t === 'debut') setStatut('direct')
      else if (m.t === 'l') {
        const l = lignes.current
        l.push(...m.l)
        if (l.length > MAX) l.splice(0, l.length - MAX)
        rendre()
      } else if (m.t === 'fin') {
        fin = true
        setStatut('fin')
      } else if (m.t === 'err') {
        fin = true
        setErreur(m.msg)
        setStatut('erreur')
      }
    }
    ws.onclose = () => {
      if (!fin) setStatut('coupe')
    }
    return () => {
      fin = true
      ws.close()
    }
  }, [id, essai])

  useLayoutEffect(() => {
    const b = boite.current
    if (b && colle.current) {
      b.scrollTop = b.scrollHeight
      auto.current = b.scrollTop
    }
  })

  const etiquette = {
    connexion: 'connexion…',
    direct: 'en direct',
    fin: 'fin des logs',
    coupe: 'lien coupé',
    erreur: erreur,
  }[statut]

  return (
    <div className="dk-logs">
      <div className="dk-logs-h">
        <Dot tone={statut === 'direct' ? 'ok' : statut === 'erreur' ? 'bad' : 'idle'} />
        <span role="status">{etiquette}</span>
        <span className="dk-n">{lignes.current.length ? `${lignes.current.length} lignes` : ''}</span>
        {(statut === 'coupe' || statut === 'fin') && (
          <Btn ghost onClick={() => setEssai((n) => n + 1)}>
            Reprendre
          </Btn>
        )}
      </div>
      <pre
        ref={boite}
        tabIndex={0}
        aria-label="Logs"
        onScroll={(e) => {
          const b = e.currentTarget
          if (Math.abs(b.scrollTop - auto.current) < 2) return
          colle.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24
        }}
      >
        {lignes.current.length === 0 && statut === 'direct' ? <span className="dk-vide">Aucune ligne pour l’instant.</span> : null}
        {lignes.current.map(([s, ts, txt], i) => (
          <span key={i} className={s === 1 ? 'err' : undefined}>
            {ts ? <i>{heureQc(ts)}</i> : null}
            {txt}
            {'\n'}
          </span>
        ))}
      </pre>
    </div>
  )
}
