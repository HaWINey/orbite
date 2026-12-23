/** Word, Excel et PowerPoint dans la visionneuse (Collabora, voir server/bureau.ts), et leurs anciennes versions. */
import { useEffect, useId, useRef, useState, type MutableRefObject } from 'react'
import { Btn, EmptyState, formatHour, getLink, useAct } from '@orbite/core'
import type { Ouvert, Version } from '../server/types.ts'
import { lire, poids, quand } from './api.ts'
import { Fenetre } from './Fenetre.tsx'

export type EtatDoc = 'charge' | 'lecture' | 'pret' | 'modifie' | 'enregistre'
/** Enregistre ce qui reste avant de quitter. Faux : ça n'a pas marché. */
export type Quitter = () => Promise<boolean>
const ATTENTE = 45_000
const DELAI = 8000
/** Le temps que Collabora se rebranche de lui-même. */
const REPRISE = 2500

export function Bureau({ chemin, nom, version, onEtat, quitter }: { chemin: string; nom: string; version?: string; onEtat: (e: EtatDoc) => void; quitter: MutableRefObject<Quitter | null> }) {
  const act = useAct()
  const cadre = useId()
  const [essai, setEssai] = useState(0)
  const [o, setO] = useState<Ouvert | null>(null)
  const [cadreLa, setCadreLa] = useState(false)
  const [pret, setPret] = useState(false)
  const [err, setErr] = useState('')
  const iframe = useRef<HTMLIFrameElement>(null)
  const forme = useRef<HTMLFormElement>(null)
  const dire = useRef(onEtat)
  dire.current = onEtat

  useEffect(() => {
    let vivant = true
    setO(null)
    setPret(false)
    setCadreLa(false)
    setErr('')
    dire.current('charge')
    act<Ouvert>('fichiers', 'ouvrir', { chemin, version, origine: location.origin }).then(
      (x) => vivant && setO(x),
      (e: Error) => vivant && setErr(e.message),
    )
    return () => void (vivant = false)
  }, [act, chemin, version, essai])

  useEffect(() => {
    if (!o) return
    const origine = new URL(o.action).origin
    const envoyer = (MessageId: string, Values?: unknown) => iframe.current?.contentWindow?.postMessage(JSON.stringify({ MessageId, SendTime: Date.now(), Values }), origine)
    let ouvert = false
    let change = false
    let fini: ((ok: boolean) => void) | null = null
    const recu = (e: MessageEvent) => {
      if (e.origin !== origine || e.source !== iframe.current?.contentWindow || typeof e.data !== 'string') return
      let m: { MessageId?: string; Values?: { Status?: string; Modified?: boolean; success?: boolean; result?: string } }
      try {
        m = JSON.parse(e.data)
      } catch {
        return
      }
      const v = m.Values ?? {}
      if (m.MessageId === 'App_LoadingStatus') {
        if (v.Status === 'Frame_Ready') {
          setCadreLa(true)
          envoyer('Host_PostmessageReady')
        } else if (v.Status === 'Document_Loaded') {
          ouvert = true
          setPret(true)
          dire.current(o.ecriture ? 'pret' : 'lecture')
        } else if (v.Status === 'Failed') setErr('Ce document ne s’ouvre pas. Télécharge-le, ou donne-le à Claude.')
      } else if (m.MessageId === 'Doc_ModifiedStatus' && v.Modified) {
        change = true
        dire.current('modifie')
      } else if (m.MessageId === 'Doc_LastModifiedTime' && change) {
        // Le fichier est vraiment écrit sur le disque.
        change = false
        dire.current('enregistre')
        fini?.(true)
      } else if (m.MessageId === 'Action_Save_Resp') {
        if (v.success === false && v.result !== 'unmodified') fini?.(false)
        else if (!change) fini?.(true)
      }
    }
    // Orbite a redémarré, ou l'appareil a dormi : le document encore ouvert chez Collabora est rouvert s'il n'est plus branché.
    let coupe = false
    let reprise: ReturnType<typeof setTimeout> | undefined
    const sansStatut = getLink().onStatus((s) => {
      clearTimeout(reprise)
      if (s !== 'online') coupe = true
      else if (coupe) {
        reprise = setTimeout(() => {
          coupe = false
          if (!ouvert || fini) return
          act<{ branche: boolean }>('fichiers', 'branche', { jeton: o.jeton }).then((r) => !r.branche && setEssai((n) => n + 1), () => {})
        }, REPRISE)
      }
    })
    addEventListener('message', recu)
    forme.current?.submit()
    const lent = setTimeout(() => !ouvert && setErr('Le document met trop de temps à s’ouvrir. Réessaie.'), ATTENTE)
    quitter.current = () => {
      if (!ouvert || !o.ecriture) return Promise.resolve(true)
      return new Promise<boolean>((ok) => {
        const t = setTimeout(() => fini?.(!change), change ? DELAI : 4000)
        fini = (r) => {
          clearTimeout(t)
          fini = null
          ok(r)
        }
        envoyer('Action_Save', { DontTerminateEdit: false, DontSaveIfUnmodified: true, Notify: true })
      })
    }
    return () => {
      removeEventListener('message', recu)
      clearTimeout(lent)
      clearTimeout(reprise)
      sansStatut()
      quitter.current = null
    }
  }, [act, o, quitter])

  if (err) {
    return (
      <div className="fi-rate">
        <EmptyState icon="file">{err}</EmptyState>
        <Btn icon="restart" onClick={() => setEssai(essai + 1)}>
          Réessayer
        </Btn>
      </div>
    )
  }
  return (
    <>
      {o && (
        <>
          {/* Toujours clair : en sombre, Collabora change aussi les couleurs du document (le jaune devient olive). */}
          <form ref={forme} hidden method="post" target={cadre} action={`${o.action}&darkTheme=false`}>
            <input name="access_token" defaultValue={o.jeton} />
            <input name="access_token_ttl" defaultValue={o.exp} />
          </form>
          <iframe ref={iframe} name={cadre} title={nom} data-pret={pret} allow="clipboard-read *; clipboard-write *; fullscreen *" />
        </>
      )}
      {!cadreLa && (
        <span className="fi-attente fi-ouvre" role="status">
          Ouverture du document…
        </span>
      )}
    </>
  )
}

export const moment = (at: number) => (/\d{4}/.test(quand(at)) ? `${quand(at)}, ${formatHour(at)}` : `aujourd’hui, ${formatHour(at)}`)

export function Versions({ chemin, onVoir, onFermer }: { chemin: string; onVoir: (v: Version) => void; onFermer: () => void }) {
  const [l, setL] = useState<Version[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let vivant = true
    lire<{ versions: Version[] }>('versions', { chemin }).then((r) => vivant && setL(r.versions), (e: Error) => vivant && setErr(e.message))
    return () => void (vivant = false)
  }, [chemin])
  return (
    <Fenetre titre="Anciennes versions" className="fi-petite" onFermer={onFermer}>
      {err ? (
        <p role="alert" className="acterr fi-mot">
          {err}
        </p>
      ) : !l ? (
        <p className="fi-mot">Lecture des versions…</p>
      ) : l.length ? (
        <ul className="fi-versions">
          {l.map((v) => (
            <li key={v.v}>
              <button type="button" onClick={() => onVoir(v)}>
                <b>{moment(v.at)}</b>
                <span>{poids(v.taille)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fi-mot">Aucune pour l’instant. La version d’avant est gardée chaque fois que tu enregistres ici.</p>
      )}
    </Fenetre>
  )
}
