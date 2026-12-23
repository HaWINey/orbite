/** Le bouton de la barre du haut et le panneau : on parle ou on écrit, Orbite fait. */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Btn, Icon, useRoute, useTopic } from '@orbite/core'
import type { Etat } from '../types.ts'
import { annuler, arreter, usePrise } from './enregistre.ts'
import { envoyer, fermer, lireEtat, oublier, ouvrir, parler, usePanneau, type Etape, type Tour } from './etat.ts'
import './assistant.css'

const EXEMPLES = ['Joue mes chansons aimées', 'Ajoute dans mes notes : rappeler le fournisseur', 'Qu’est-ce que j’ai demain ?', 'Dentiste mardi à 14 h']
const BARRES = [0.45, 0.7, 1, 0.8, 0.55, 0.9, 0.6]

/** ⌘J ou Ctrl+J : ouvrir pour écrire. */
function useRaccourci() {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'j' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
      // Ctrl+J appartient au terminal.
      if (!e.metaKey && (e.target as HTMLElement | null)?.closest?.('[data-keep-esc]')) return
      e.preventDefault()
      if (lireEtat().ouvert) fermer()
      else ouvrir()
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])
}

export function Haut() {
  useRaccourci()
  const { ouvert } = usePanneau()
  const voix = useTopic<Etat>('assistant:etat')?.voix
  return (
    <>
      <button type="button" className="as-haut" aria-label="Parler à Orbite" title="Parler à Orbite (⌘J pour écrire)" aria-expanded={ouvert} onClick={() => (ouvert ? fermer() : voix ? parler() : ouvrir())}>
        <Icon name="mic" />
      </button>
      {ouvert && createPortal(<Panneau voix={!!voix} />, document.body)}
    </>
  )
}

/** Sur la Maison : la grande barre, impossible à manquer. Le micro pour parler, le reste pour écrire. */
export function Accueil() {
  const voix = useTopic<Etat>('assistant:etat')?.voix
  if (useRoute().view !== 'maison') return null
  return (
    <div className="as-accueil">
      {voix && (
        <button type="button" className="as-parle" onClick={parler}>
          <Icon name="mic" />
          Parle à Orbite
        </button>
      )}
      <button type="button" className="as-ecris" aria-label="Écrire à Orbite" onClick={ouvrir}>
        Musique, notes, agenda, films…
      </button>
    </div>
  )
}

function UneEtape({ e }: { e: Etape }) {
  return (
    <div className={`as-etape ${e.etat}`}>
      <Icon name={e.etat === 'fait' ? 'check' : e.etat === 'rate' ? 'alert' : e.etat === 'non' ? 'x' : e.etat === 'attend' ? 'flag' : 'clock'} />
      <span>{e.texte}</span>
      {e.etat === 'attend' && (
        <span className="btns">
          <Btn primary onClick={e.lancer}>Oui</Btn>
          <Btn ghost onClick={e.refuser}>Non</Btn>
        </span>
      )}
    </div>
  )
}

function UnTour({ t }: { t: Tour }) {
  return (
    <div className="as-tour">
      <p className="as-moi">{t.moi}</p>
      {t.pense && <p className="as-dit as-pense">Je regarde ça…</p>}
      {t.dit && <p className="as-dit">{t.dit}</p>}
      {t.etapes.map((e) => <UneEtape key={e.id} e={e} />)}
      {t.erreur && <p className="acterr">{t.erreur}</p>}
    </div>
  )
}

function Panneau({ voix }: { voix: boolean }) {
  const { tours, erreur } = usePanneau()
  const p = usePrise()
  const [texte, setTexte] = useState('')
  const champ = useRef<HTMLTextAreaElement>(null)
  const fil = useRef<HTMLDivElement>(null)
  const mien = p.pour === 'assistant'
  const ecoute = mien && (p.phase === 'ecoute' || p.phase === 'ouvre')
  const lit = mien && p.phase === 'lit'
  const pense = tours.some((t) => t.pense)

  // Ouvert pour écrire : le curseur est prêt. Ouvert pour parler : le clavier de l'iPhone reste fermé.
  useEffect(() => {
    if (!ecoute) champ.current?.focus()
  }, [])
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      fermer()
    }
    addEventListener('keydown', f, true)
    return () => removeEventListener('keydown', f, true)
  }, [])
  useEffect(() => {
    if (fil.current) fil.current.scrollTop = fil.current.scrollHeight
  }, [tours, erreur])

  const partir = () => {
    if (!texte.trim() || pense) return
    void envoyer(texte)
    setTexte('')
  }
  return (
    <div className="as-fond" onMouseDown={(e) => e.target === e.currentTarget && fermer()}>
      <section className="as-panneau" role="dialog" aria-label="Parler à Orbite">
        <header>
          <b>Orbite</b>
          {tours.length > 0 && <button type="button" className="as-lien" onClick={oublier}>Effacer</button>}
          <button type="button" className="as-x" aria-label="Fermer" onClick={fermer}><Icon name="x" /></button>
        </header>
        <div className="as-fil" ref={fil} aria-live="polite">
          {!tours.length && !ecoute && !lit && (
            <div className="as-vide">
              <p>Demande-moi quelque chose, par exemple :</p>
              {EXEMPLES.map((x) => <button key={x} type="button" onClick={() => void envoyer(x)}>{x}</button>)}
            </div>
          )}
          {tours.map((t) => <UnTour key={t.id} t={t} />)}
          {erreur && <p className="acterr" role="alert">{erreur}</p>}
        </div>
        {ecoute || lit ? (
          <div className="as-ecoute">
            <button type="button" className="as-lien" onClick={annuler}>Annuler</button>
            <span className="as-barres" aria-hidden="true">{BARRES.map((h, i) => <i key={i} style={{ transform: `scaleY(${ecoute ? 0.12 + 0.88 * Math.min(1, p.niveau * h * 1.4) : 0.12})` }} />)}</span>
            <span role="status">{lit ? 'J’écris ce que tu as dit…' : p.phase === 'ouvre' ? 'J’ouvre le micro…' : 'Je t’écoute'}</span>
            {ecoute && <button type="button" className="as-gros as-on" aria-label="J’ai fini de parler" onClick={arreter}><Icon name="send" /></button>}
          </div>
        ) : (
          <form className="as-bas" onSubmit={(e) => (e.preventDefault(), partir())}>
            <textarea
              ref={champ} rows={Math.min(6, Math.max(1, texte.split('\n').length))} value={texte} placeholder="Joue, note, ajoute, demande…" aria-label="Demande à Orbite" enterKeyHint="send"
              onChange={(e) => setTexte(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                e.preventDefault()
                partir()
              }}
            />
            {texte.trim() || !voix
              ? <button type="submit" className="as-gros" aria-label="Envoyer" disabled={!texte.trim() || pense}><Icon name="send" /></button>
              : <button type="button" className="as-gros" aria-label="Parler" disabled={pense || p.phase !== 'repos'} onClick={parler}><Icon name="mic" /></button>}
          </form>
        )}
      </section>
    </div>
  )
}
