/** La grille des heures. On glisse un bloc pour le déplacer, son bas pour l'allonger ; sur l'iPhone, on garde le doigt dessus. */
import { useEffect, useMemo, useRef, useState, type PointerEvent as PE } from 'react'
import { H, J, MIN, instant, jourDe, plus } from '../temps.ts'
import { colonnes, heure, jourCourt, type Item } from './outils.ts'

const PX = 48 // une heure
const PAS = 15 * MIN
type Geste = { it: Item; sorte: 'bouge' | 'etire'; x: number; y: number; debut: number; fin: number; actif: boolean }

export function Semaine(p: { jours: string[]; items: Item[]; now: number; ouvrir: (i: Item) => void; creer: (debut: number) => void; deplacer: (i: Item, debut: number, fin: number) => void; versJour: (j: string) => void }) {
  const { jours, items, now, ouvrir, creer, deplacer, versJour } = p
  const defile = useRef<HTMLDivElement>(null)
  const cols = useRef<HTMLDivElement>(null)
  const [g, setG] = useState<Geste | null>(null)
  const geste = useRef<Geste | null>(null)
  const glisse = useRef(false)
  const attente = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pose = (x: Geste | null) => setG((geste.current = x))

  useEffect(() => {
    if (defile.current) defile.current.scrollTop = 7 * PX - 8
  }, [])
  // Pendant un glissé au doigt, la page ne doit pas défiler (l'écouteur doit être non passif).
  useEffect(() => {
    const el = defile.current
    const f = (e: TouchEvent) => geste.current?.actif && e.preventDefault()
    el?.addEventListener('touchmove', f, { passive: false })
    return () => {
      el?.removeEventListener('touchmove', f)
      if (attente.current) clearTimeout(attente.current)
    }
  }, [])

  const debuts = useMemo(() => jours.map((j) => instant(j)), [jours.join()])
  const haut = (ms: number, j0: number) => Math.max(0, Math.min(24, (ms - j0) / H)) * PX

  const prendre = (e: PE<HTMLElement>, it: Item, sorte: Geste['sorte']) => {
    if (e.button !== 0 || !it.bouge) return
    e.stopPropagation()
    const el = e.currentTarget
    const id = e.pointerId
    pose({ it, sorte, x: e.clientX, y: e.clientY, debut: it.debut, fin: it.fin, actif: false })
    glisse.current = false
    if (e.pointerType === 'touch') {
      attente.current = setTimeout(() => {
        if (!geste.current) return
        pose({ ...geste.current, actif: true })
        glisse.current = true
        navigator.vibrate?.(10)
        try { el.setPointerCapture(id) } catch { /* doigt déjà levé */ }
      }, 320)
    } else el.setPointerCapture?.(id)
  }
  const bouger = (e: PE<HTMLElement>) => {
    const x = geste.current
    if (!x) return
    const dx = e.clientX - x.x, dy = e.clientY - x.y
    if (!x.actif) {
      if (Math.hypot(dx, dy) < 5) return
      if (e.pointerType === 'touch') return lacher() // il fait défiler
      glisse.current = true
    }
    const larg = (cols.current?.clientWidth || 1) / jours.length
    const dm = Math.round(((dy / PX) * H) / PAS) * PAS
    if (x.sorte === 'etire') return pose({ ...x, actif: true, fin: Math.max(x.debut + PAS, x.it.fin + dm) })
    // D'un jour à l'autre, l'heure affichée reste la même (changement d'heure compris).
    const j = jourDe(x.it.debut), i = jours.indexOf(j)
    const vers = i < 0 ? 0 : Math.max(0, Math.min(jours.length - 1, i + Math.round(dx / larg))) - i
    const debut = x.it.debut + dm + (instant(plus(j, vers)) - instant(j))
    pose({ ...x, actif: true, debut, fin: debut + x.it.fin - x.it.debut })
  }
  const lacher = () => {
    if (attente.current) clearTimeout(attente.current)
    pose(null)
  }
  const finir = () => {
    const x = geste.current
    lacher()
    if (x?.actif && (x.debut !== x.it.debut || x.fin !== x.it.fin)) deplacer(x.it, x.debut, x.fin)
  }

  // L'original reste monté pendant le geste (sinon le doigt perd sa cible) ; un fantôme montre où il ira.
  const fantome = g?.actif ? g : null
  const journees = items.filter((i) => i.journee)
  return (
    <div className="agenda-sem" style={{ ['--n' as string]: jours.length }}>
      <div className="tetes">
        <span />
        {jours.map((j) => (
          <button key={j} type="button" className={j === jourDe(now) ? 'auj' : undefined} onClick={() => versJour(j)}>{jourCourt(j)}</button>
        ))}
      </div>
      {journees.length > 0 && (
        <div className="journees">
          <span />
          {jours.map((j, i) => (
            <div key={j}>
              {journees.filter((x) => x.debut < debuts[i] + J && x.fin > debuts[i]).map((x) => (
                <button key={x.cle} type="button" className={`agenda-bloc plat ${x.sorte}`} title={[x.titre, x.sous].filter(Boolean).join(' · ')} onClick={() => ouvrir(x)} disabled={x.sorte === 'chantier'}>{x.titre}</button>
              ))}
            </div>
          ))}
        </div>
      )}
      <div className="defile" ref={defile} tabIndex={0} role="group" aria-label="Heures">
        <div className="heures" aria-hidden="true">{Array.from({ length: 23 }, (_, h) => <span key={h} style={{ top: (h + 1) * PX }}>{h + 1} h</span>)}</div>
        <div className="cols" ref={cols}>
          {jours.map((j, i) => {
            const j0 = debuts[i]
            const l = items.filter((x) => !x.journee && x.debut < j0 + J && x.fin > j0)
            const ou = colonnes(l)
            return (
              <div key={j} className={j === jourDe(now) ? 'col auj' : 'col'} onClick={(e) => {
                if (e.target !== e.currentTarget) return
                creer(j0 + Math.floor(((e.clientY - e.currentTarget.getBoundingClientRect().top) / PX) * 2) * 30 * MIN)
              }}>
                {l.map((x) => {
                  const c = ou.get(x.cle)!
                  const t = haut(x.debut, j0), h = Math.max(18, haut(x.fin, j0) - t)
                  return (
                    <button key={x.cle} type="button" className={`agenda-bloc ${x.sorte}${fantome?.it.cle === x.cle ? ' pris' : ''}${x.mien ? '' : ' autre'}${x.fin < now ? ' passe' : ''}`}
                      style={{ top: t, height: h, left: `${(c.c / c.n) * 100}%`, width: `calc(${100 / c.n}% - 3px)` }}
                      onPointerDown={(e) => prendre(e, x, 'bouge')} onPointerMove={bouger} onPointerUp={finir} onPointerCancel={lacher}
                      onContextMenu={(e) => e.preventDefault()}
                      onClick={() => {
                        const vientDeGlisser = glisse.current && x.bouge
                        glisse.current = false
                        if (!vientDeGlisser) ouvrir(x)
                      }}
                      aria-label={`${heure(x.debut)} à ${heure(x.fin)}, ${x.titre}`}>
                      <b>{x.titre}</b>
                      {h > 30 && <span>{heure(x.debut)}{x.sous ? ` · ${x.sous}` : ''}</span>}
                      {x.bouge && x.sorte !== 'tache' && <i className="bas" onPointerDown={(e) => prendre(e, x, 'etire')} />}
                    </button>
                  )
                })}
                {fantome && fantome.debut < j0 + J && fantome.fin > j0 && (
                  <div className={`agenda-bloc fantome ${fantome.it.sorte}`} style={{ top: haut(fantome.debut, j0), height: Math.max(18, haut(fantome.fin, j0) - haut(fantome.debut, j0)), left: 0, width: 'calc(100% - 3px)' }}>
                    <b>{heure(fantome.debut)} à {heure(fantome.fin)}</b>
                    <span>{fantome.it.titre}</span>
                  </div>
                )}
                {now >= j0 && now < j0 + J && <div className="ligne" style={{ top: haut(now, j0) }} />}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
