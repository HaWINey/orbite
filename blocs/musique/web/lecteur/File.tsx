/** La file d'attente : ce qui vient, qu'on déplace en glissant (souris ou doigt) ou avec les flèches sur la poignée. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { mmss } from '../api.ts'
import { Icone } from '../icones.tsx'
import { Bouton } from './Commandes.tsx'
import { allerA, cleDe, deplacer, radio, retirer, useLecteurPart, vider } from './moteur.ts'
import { Pochette } from './Pochette.tsx'
import { motSource } from './vue.ts'

/** Hauteur d'une ligne, la même que dans lecteur.css. */
const LIGNE = 56
const PAR_LOT = 50

/** L'ancêtre qui défile (la file sur Mac, la page sur téléphone). */
function defileur(el: HTMLElement | null): HTMLElement | null {
  for (let e = el; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e
  return null
}

type Prise = { cle: number; de: number; y0: number; defile0: number; boite: HTMLElement | null }

export function File() {
  const file = useLecteurPart((e) => e.file)
  const index = useLecteurPart((e) => e.index)
  const melange = useLecteurPart((e) => e.melange)
  const source = useLecteurPart((e) => e.source)
  const seule = useLecteurPart((e) => (e.extrait ? null : e.piste))
  const [max, setMax] = useState(PAR_LOT)
  const [glisse, setGlisse] = useState<{ cle: number; de: number; dy: number } | null>(null)
  const prise = useRef<Prise | null>(null)
  const y = useRef(0)
  const [annonce, setAnnonce] = useState('')

  const suite = file.slice(index + 1)
  const vues = suite.slice(0, max)
  const total = suite.reduce((s, p) => s + p.duree, 0)
  const cible = glisse ? Math.max(0, Math.min(vues.length - 1, glisse.de + Math.round(glisse.dy / LIGNE))) : -1

  const suivre = () => {
    const p = prise.current
    if (p) setGlisse({ cle: p.cle, de: p.de, dy: y.current - p.y0 + ((p.boite?.scrollTop ?? 0) - p.defile0) })
  }
  // Près du bord, la liste défile sous le doigt.
  const tenu = glisse !== null
  useEffect(() => {
    if (!tenu) return
    let id = 0
    const pas = () => {
      const b = prise.current?.boite
      if (b) {
        const r = b.getBoundingClientRect()
        const v = y.current < r.top + 50 ? -6 : y.current > Math.min(r.bottom, innerHeight - 70) - 50 ? 6 : 0
        if (v) {
          b.scrollTop += v
          suivre()
        }
      }
      id = requestAnimationFrame(pas)
    }
    id = requestAnimationFrame(pas)
    return () => cancelAnimationFrame(id)
  }, [tenu])

  const prendre = (e: PointerEvent<HTMLElement>, i: number, cle: number) => {
    if (e.button) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const boite = defileur(e.currentTarget)
    y.current = e.clientY
    prise.current = { cle, de: i, y0: e.clientY, defile0: boite?.scrollTop ?? 0, boite }
    setGlisse({ cle, de: i, dy: 0 })
  }
  const lacher = (garde: boolean) => {
    // La file a pu avancer pendant le geste : on repart de la clé, pas de l'indice.
    const p = prise.current
    prise.current = null
    if (p && garde && glisse) {
      const de = suite.findIndex((x) => cleDe(x) === p.cle)
      if (de >= 0 && de !== cible) deplacer(index + 1 + de, index + 1 + cible)
    }
    setGlisse(null)
  }
  const auClavier = (e: KeyboardEvent, i: number, titre: string) => {
    const vers = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    if (vers < 0 || vers >= suite.length) return
    deplacer(index + 1 + i, index + 1 + vers)
    setAnnonce(`${titre}, place ${vers + 1}`)
  }

  return (
    <section className="musl-file" aria-label="File d’attente">
      <header>
        <h3>À suivre</h3>
        <span className="musl-dou">{motSource(source, melange)}</span>
        {seule && source.type !== 'radio' && (
          <button type="button" className="musl-vider" title="La suite sans fin, à partir de cette chanson" aria-label={`Radio à partir de ${seule.titre}`} onClick={() => radio(seule)}>
            Radio
          </button>
        )}
        {suite.length > 0 && (
          <button type="button" className="musl-vider" style={seule && source.type !== 'radio' ? { marginLeft: -8 } : undefined} onClick={vider}>
            Vider
          </button>
        )}
      </header>
      {suite.length === 0 ? (
        <p className="musl-rien">{source.type === 'radio' ? 'La radio cherche la suite.' : 'Rien après cette chanson. Ajoute des titres, ou lance un mélange.'}</p>
      ) : (
        <ol className={tenu ? 'tenu' : undefined}>
          {vues.map((p, i) => {
            const cle = cleDe(p)
            const moi = glisse?.cle === cle
            const dy = !glisse ? 0 : moi ? glisse.dy : i > glisse.de && i <= cible ? -LIGNE : i < glisse.de && i >= cible ? LIGNE : 0
            return (
              <li key={cle} className={moi ? 'moi' : undefined} style={dy ? { transform: `translateY(${dy}px)` } : undefined}>
                <button type="button" className="musl-choix" onClick={() => allerA(index + 1 + i)} aria-label={`Jouer ${p.titre}, ${p.artiste}`}>
                  <Pochette id={p.image} nom={p.album ?? p.titre} taille={96} />
                  <span className="tx">
                    <b>{p.titre}</b>
                    <span>{p.artiste}</span>
                  </span>
                  <span className="musl-temps">{mmss(p.duree)}</span>
                </button>
                <Bouton nom="retirer" label={`Retirer ${p.titre}`} onClick={() => retirer(index + 1 + i)} className="musl-ote" />
                <button
                  type="button" className="musl-poignee" aria-label={`Déplacer ${p.titre} (flèches haut et bas)`}
                  onPointerDown={(e) => prendre(e, i, cle)}
                  onPointerMove={(e) => {
                    if (!prise.current) return
                    y.current = e.clientY
                    suivre()
                  }}
                  onPointerUp={() => lacher(true)}
                  onPointerCancel={() => lacher(false)}
                  onKeyDown={(e) => auClavier(e, i, p.titre)}
                >
                  <Icone nom="poignee" />
                </button>
              </li>
            )
          })}
        </ol>
      )}
      {suite.length > max && (
        <button type="button" className="musl-plus" onClick={() => setMax(max + PAR_LOT)}>
          Voir la suite ({suite.length - max})
        </button>
      )}
      {suite.length > 0 && (
        <p className="musl-total">
          {suite.length} {suite.length > 1 ? 'titres' : 'titre'} · {mmss(total)}
          {source.type === 'radio' ? ' · la radio continue toute seule' : melange && source.type !== 'liste' && ' · le mélange continue tout seul'}
        </p>
      )}
      <span className="sr" role="status">{annonce}</span>
    </section>
  )
}
