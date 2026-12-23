/** Petites aides d'affichage : ce qui est à l'écran, la boucle d'animation, les mots de la qualité et des téléchargements. */
import { useEffect, useRef, useState, type MouseEvent as SourisReact, type RefObject } from 'react'
import type { Demande, Qualite, Source } from '../../types.ts'

export const calme = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Vrai quand l'élément est à l'écran et l'onglet visible. */
export function useEnVue(ref: RefObject<Element>): boolean {
  const [vu, setVu] = useState(() => typeof IntersectionObserver === 'undefined')
  const [onglet, setOnglet] = useState(() => !document.hidden)
  useEffect(() => {
    const f = () => setOnglet(!document.hidden)
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !ref.current) return
    const o = new IntersectionObserver((l) => setVu(l[l.length - 1].isIntersecting))
    o.observe(ref.current)
    return () => o.disconnect()
  }, [ref])
  return vu && onglet
}

/** Appelle dessine(dt en secondes) à chaque image de l'écran (60 par seconde ou plus) tant que `actif` ; `dessine` rend faux pour s'arrêter d'elle-même. */
export function useBoucle(actif: boolean, dessine: (dt: number, t: number) => boolean | void) {
  const f = useRef(dessine)
  f.current = dessine
  useEffect(() => {
    if (!actif || typeof requestAnimationFrame === 'undefined') return
    let id = 0
    let avant = -1
    const image = (ts: number) => {
      const dt = Math.min(0.1, avant < 0 ? 0.016 : (ts - avant) / 1000)
      avant = ts
      if (f.current(dt, ts / 1000) === false) return
      id = requestAnimationFrame(image)
    }
    id = requestAnimationFrame(image)
    return () => cancelAnimationFrame(id)
  }, [actif])
}

/** Un clic de souris ne garde pas le focus : l'espace reste à la musique ensuite. Au clavier, rien ne change. */
export const sansFocus = (e: SourisReact) => e.preventDefault()

export const motQualite: Record<Qualite, string> = { flac: 'FLAC', '320': '320', bas: 'MP3', youtube: 'YouTube' }
export const aideQualite: Record<Qualite, string> = {
  flac: 'Sans perte : le fichier original, pleine qualité',
  '320': 'Avec perte, 256 kbit/s et plus',
  bas: 'Avec perte, moins de 256 kbit/s',
  youtube: 'Copie YouTube, en attendant mieux',
}

const SOURCES = { soulseek: 'Soulseek', lidarr: 'Lidarr', youtube: 'YouTube' }
/** Où en est la vraie chanson pendant l'extrait. */
export function motDemande(d: Demande | null): string {
  if (!d) return '30 secondes du catalogue'
  switch (d.etat) {
    case 'attente': return d.detail ?? 'En file pour le téléchargement'
    case 'recherche': return d.detail ?? 'Je cherche la meilleure version'
    case 'telecharge': return `Téléchargement ${Math.round((d.progres ?? 0) * 100)} %${d.source ? ` · ${SOURCES[d.source]}` : ''}`
    case 'range': return 'Presque prête'
    case 'prete': return 'Prête'
    case 'annulee': return 'Téléchargement annulé'
    case 'echec': return d.detail ?? 'Introuvable pour l’instant'
  }
}

export function motSource(s: Source, melange: boolean): string {
  if (s.type === 'radio') return s.nom ? `Radio · ${s.nom}` : 'Radio'
  const nom = 'nom' in s && s.nom ? s.nom : ''
  const quoi = s.type === 'tout' ? 'toute ta musique' : s.type === 'aimes' ? 'tes titres aimés' : nom || { album: 'l’album', artiste: 'l’artiste', playlist: 'la playlist', liste: 'ta sélection' }[s.type]
  return melange ? `Mélange · ${quoi}` : quoi
}
