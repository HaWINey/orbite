import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from 'react'
import { Icon } from '@orbite/core'
import type { Photo } from '../types.ts'

/** Attente avant de lancer une vidéo : en défilant vite, on n'en charge aucune. */
const DEPART = 350
/** Le choix de l’utilisateur (son ou muet) vaut pour les vidéos suivantes, jusqu'au prochain rechargement. */
let avecSon = false

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const Trait = ({ children }: { children: ReactNode }) => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    {children}
  </svg>
)

/** Vrai quand l'élément est à l'écran et l'onglet visible. */
function useEnVue(ref: { current: Element | null }): boolean {
  const [vu, setVu] = useState(() => typeof IntersectionObserver === 'undefined')
  const [onglet, setOnglet] = useState(() => !document.hidden)
  useEffect(() => {
    const f = () => setOnglet(!document.hidden)
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !ref.current) return
    const o = new IntersectionObserver((l) => setVu(l[l.length - 1].isIntersecting), { threshold: 0.4 })
    o.observe(ref.current)
    return () => o.disconnect()
  }, [ref])
  return vu && onglet
}

export type LecteurProps = {
  p: Photo
  poster: string
  /** « vidéo du 20 décembre 2025 » */
  nom: string
  /** auto : part seule, muette. clic : attend ▶. tout-de-suite : l’utilisateur vient de toucher la vidéo, donc avec le son. */
  depart: 'auto' | 'clic' | 'tout-de-suite'
  boucle?: boolean
  /** L'aperçu est chargé : sa forme donne celle du cadre. */
  onApercu?: (e: SyntheticEvent<HTMLImageElement>) => void
  onDebut?: () => void
  onFin?: () => void
}

export function Lecteur({ p, poster, nom, depart, boucle = false, onApercu, onDebut, onFin }: LecteurProps) {
  const film = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  // Figée au départ : si la version légère arrive pendant la lecture, on ne change pas de fichier en route.
  const [src, setSrc] = useState<string | null>(null)
  const [joue, setJoue] = useState(false)
  const [muet, setMuet] = useState(depart === 'tout-de-suite' ? false : !avecSon)
  const [t, setT] = useState(0)
  const [duree, setDuree] = useState(0)
  const [rate, setRate] = useState(false)
  /** Faux quand l’utilisateur a mis sur pause : revenir à l'écran ne relance rien. */
  const voulu = useRef(true)
  const vue = useEnVue(film)

  const demarre = () => {
    setSrc(`/api/b/souvenirs/video/${encodeURIComponent(p.id)}${p.leger ? '?leger=1' : ''}`)
    onDebut?.()
  }
  const lance = async () => {
    const v = video.current
    if (!v) return
    try {
      await v.play()
    } catch (e) {
      // Le navigateur refuse le son sans un toucher : on repart muet. Refusé quand même (iPhone en économie d'énergie) : ▶ reste là.
      if ((e as Error)?.name !== 'NotAllowedError' || v.muted) return
      v.muted = true
      setMuet(true)
      await v.play().catch(() => {})
    }
  }

  useEffect(() => {
    if (src || depart === 'clic' || !vue) return
    if (depart === 'tout-de-suite') return demarre()
    const h = setTimeout(demarre, DEPART)
    return () => clearTimeout(h)
  }, [vue, src, depart])
  useEffect(() => {
    if (!src) return
    if (!vue) video.current?.pause()
    else if (voulu.current) void lance()
  }, [src, vue])
  useEffect(() => {
    const v = video.current
    // Quitter la vidéo arrête aussi son téléchargement.
    return () => {
      v?.pause()
      v?.removeAttribute('src')
      v?.load()
    }
  }, [])

  const bascule = () => {
    voulu.current = !joue
    if (joue) video.current?.pause()
    else if (src) void lance()
    else demarre()
  }
  const son = () => {
    avecSon = muet
    if (video.current) video.current.muted = !muet
    setMuet(!muet)
  }
  const plein = () => {
    const v = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (film.current?.requestFullscreen) void film.current.requestFullscreen().catch(() => {})
    else v?.webkitEnterFullscreen?.() // l'iPhone n'ouvre en plein écran que la vidéo elle-même
  }

  if (rate) {
    return (
      <div className="souv-rate" role="alert">
        <span>La vidéo n’a pas pu jouer ici.</span>
        <a href={p.lien} target="_blank" rel="noopener noreferrer">
          L’ouvrir dans Immich
        </a>
      </div>
    )
  }
  return (
    <div ref={film} className="souv-film">
      <div className="souv-ecran" onClick={bascule}>
        <img className="souv-flou" src={poster} alt="" draggable={false} onLoad={onApercu} />
        <video
          ref={video}
          src={src ?? undefined}
          poster={poster}
          aria-label={nom}
          muted={muet}
          loop={boucle}
          playsInline
          onPlay={() => setJoue(true)}
          onPause={() => setJoue(false)}
          onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
          onDurationChange={(e) => setDuree(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
          onEnded={onFin}
          onError={() => src && setRate(true)}
        />
        {!joue && (
          <span className="souv-jouer" aria-hidden="true">
            <Icon name="play" />
          </span>
        )}
      </div>
      <div className="souv-cmd">
        <button type="button" aria-label={joue ? 'Mettre en pause' : `Lire la ${nom}`} onClick={bascule}>
          {joue ? <Trait><path d="M8 5v14M16 5v14" /></Trait> : <Icon name="play" />}
        </button>
        <input
          type="range"
          className="souv-barre"
          min={0}
          max={duree || 1}
          step={0.05}
          value={Math.min(t, duree || 1)}
          disabled={!duree}
          style={{ '--p': duree ? t / duree : 0 } as CSSProperties}
          aria-label="Avancer dans la vidéo"
          aria-valuetext={`${mmss(t)} sur ${mmss(duree)}`}
          onChange={(e) => {
            const s = Number(e.target.value)
            if (video.current) video.current.currentTime = s
            setT(s)
          }}
        />
        <span className="souv-temps">
          {mmss(t)}/{mmss(duree)}
        </span>
        <button type="button" aria-label={muet ? 'Mettre le son' : 'Couper le son'} onClick={son}>
          <Trait>
            <path d="M4 9.5v5h4l5 4v-13l-5 4z" />
            {muet ? <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" /> : <path d="M16.5 9a4 4 0 010 6M19 6.5a8 8 0 010 11" />}
          </Trait>
        </button>
        <button type="button" aria-label="Plein écran" onClick={plein}>
          <Trait><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></Trait>
        </button>
      </div>
    </div>
  )
}
