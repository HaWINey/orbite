/** Les commandes communes au mini-lecteur et au plein écran. */
import { useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import type { Piste } from '../../types.ts'
import { mmss, useAime } from '../api.ts'
import { Icone, type NomIcone } from '../icones.tsx'
import {
  aimer, bascule, basculeMelange, basculeMuet, basculeRepete, chercherA, precedent, reglerVolume, suivant, useLecteurPart, VOLUME_REGLABLE,
} from './moteur.ts'
import { sansFocus } from './vue.ts'

type BoutonProps = { nom: NomIcone; label: string; onClick: () => void; actif?: boolean; className?: string; children?: ReactNode; disabled?: boolean }
export function Bouton({ nom, label, onClick, actif, className, children, disabled }: BoutonProps) {
  return (
    <button
      type="button"
      className={`musl-b${actif ? ' on' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={actif}
      disabled={disabled}
      onMouseDown={sansFocus}
      onClick={onClick}
    >
      <Icone nom={nom} />
      {children}
    </button>
  )
}

export function BoutonLecture() {
  const joue = useLecteurPart((e) => e.enLecture)
  const charge = useLecteurPart((e) => e.charge)
  return <Bouton nom={joue ? 'pause' : 'lire'} label={joue ? 'Pause' : 'Lecture'} onClick={bascule} className={`musl-lire${charge ? ' charge' : ''}`} />
}
export const BoutonPrecedent = () => <Bouton nom="precedent" label="Précédente" onClick={precedent} />
export const BoutonSuivant = () => <Bouton nom="suivant" label="Suivante" onClick={suivant} />
export function BoutonMelange() {
  const on = useLecteurPart((e) => e.melange)
  return <Bouton nom="melange" label={on ? 'Mélange activé' : 'Mélanger'} actif={on} onClick={() => void basculeMelange()} />
}
export function BoutonRepete() {
  const r = useLecteurPart((e) => e.repete)
  return (
    <Bouton
      nom={r === 'une' ? 'repeteUne' : 'repete'}
      label={r === 'non' ? 'Répéter' : r === 'tout' ? 'Répète toute la file' : 'Répète cette chanson'}
      actif={r !== 'non'}
      onClick={basculeRepete}
    />
  )
}

export function Coeur({ piste }: { piste: Piste }) {
  const aime = useAime(piste)
  return (
    <Bouton
      nom={aime ? 'coeurPlein' : 'coeur'}
      label={aime ? 'Retirer de tes titres aimés' : 'Ajouter à tes titres aimés'}
      actif={aime}
      className="musl-coeur"
      onClick={() => void aimer()}
    />
  )
}

export function Volume() {
  const v = useLecteurPart((e) => e.volume)
  const muet = useLecteurPart((e) => e.muet)
  if (!VOLUME_REGLABLE) return null
  const vu = muet ? 0 : v
  return (
    <span className="musl-volume">
      <Bouton nom={vu ? 'son' : 'muet'} label={muet ? 'Remettre le son' : 'Couper le son'} onClick={basculeMuet} />
      <input
        type="range" className="musl-barre" min={0} max={1} step={0.02} value={vu} aria-label="Volume"
        aria-valuetext={`${Math.round(vu * 100)} %`} style={{ '--p': vu } as CSSProperties} onChange={(e) => reglerVolume(Number(e.target.value))}
      />
    </span>
  )
}

/** Avancer ou reculer. En glissant, l'heure visée s'affiche ; la musique ne saute qu'au lâcher. */
function useAvance() {
  const position = useLecteurPart((e) => e.position)
  const duree = useLecteurPart((e) => e.duree)
  const [vise, setVise] = useState<number | null>(null)
  const doigt = useRef(false)
  const t = Math.min(vise ?? position, duree || 0)
  const lacher = (e: PointerEvent<HTMLInputElement>) => {
    doigt.current = false
    if (vise !== null) chercherA(vise)
    setVise(null)
    // Le clavier revient à la musique (espace, flèches).
    e.currentTarget.blur()
  }
  return {
    t,
    duree,
    barre: {
      type: 'range', min: 0, max: duree || 1, step: 1, value: t, disabled: !duree,
      'aria-label': 'Avancer dans la chanson', 'aria-valuetext': `${mmss(t)} sur ${mmss(duree)}`,
      style: { '--p': duree ? t / duree : 0 } as CSSProperties,
      onPointerDown: () => void (doigt.current = true),
      onPointerUp: lacher,
      onPointerCancel: lacher,
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const s = Number(e.target.value)
        if (doigt.current) setVise(s)
        else chercherA(s)
      },
    },
  }
}

export function Avancement() {
  const { t, duree, barre } = useAvance()
  return (
    <div className="musl-avance">
      <span className="musl-temps">{mmss(t)}</span>
      <input className="musl-barre" {...barre} />
      <span className="musl-temps">{mmss(duree)}</span>
    </div>
  )
}

/** Sur ordinateur, le haut de la bande : cliquer ou glisser n'importe où ; le temps visé suit la souris. */
export function Course() {
  const { duree, barre } = useAvance()
  const [souris, setSouris] = useState<number | null>(null)
  return (
    <div
      className="musl-course"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        setSouris(r.width ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : null)
      }}
      onPointerLeave={() => setSouris(null)}
    >
      <input {...barre} />
      {souris !== null && duree > 0 && <span className="musl-temps" style={{ left: `clamp(28px, ${souris * 100}%, 100% - 28px)` }} aria-hidden="true">{mmss(souris * duree)}</span>}
    </div>
  )
}
