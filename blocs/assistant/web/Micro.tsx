/** Le bouton de dictée, offert aux autres blocs : on touche, on parle, on touche ; le texte revient. */
import { useEffect, useId, useRef, useState } from 'react'
import { Icon, useTopic, type Outils } from '@orbite/core'
import type { Etat } from '../types.ts'
import { annuler, arreter, ecouter, usePrise } from './enregistre.ts'
import './assistant.css'

export const Micro: Outils['Micro'] = ({ onTexte, disabled, className = '' }) => {
  const pour = useId()
  const p = usePrise()
  const voix = useTopic<Etat>('assistant:etat')?.voix
  const [err, setErr] = useState<string | null>(null)
  // Le texte peut revenir après plusieurs rendus : toujours la dernière fonction.
  const rendre = useRef(onTexte)
  rendre.current = onTexte
  useEffect(() => {
    if (!err) return
    const t = setTimeout(() => setErr(null), 6000)
    return () => clearTimeout(t)
  }, [err])
  const mien = p.pour === pour && p.phase !== 'repos'
  const vu = useRef(mien)
  vu.current = mien
  useEffect(() => () => void (vu.current && annuler()), [])
  if (!voix) return null
  const lit = mien && p.phase === 'lit'
  const ecoute = mien && !lit
  return (
    <span className="as-micro">
      <button
        type="button"
        className={`${className}${ecoute ? ' as-on' : ''}`}
        aria-label={ecoute ? 'Arrêter la dictée' : lit ? 'J’écris ce que tu as dit' : 'Dicter'}
        title={ecoute ? 'Arrêter' : 'Dicter'}
        aria-pressed={ecoute}
        disabled={!ecoute && (disabled || p.phase !== 'repos')}
        onClick={() => {
          if (ecoute) return arreter()
          setErr(null)
          void ecouter({ pour, onTexte: (t) => rendre.current(t), onErreur: setErr })
        }}
      >
        {ecoute ? <Icon name="stop" /> : lit ? <span className="as-points" aria-hidden="true">…</span> : <Icon name="mic" />}
        {ecoute && <i className="as-jauge" style={{ transform: `scaleY(${p.niveau})` }} aria-hidden="true" />}
      </button>
      {err && <span role="alert" className="as-bulle">{err}</span>}
    </span>
  )
}
