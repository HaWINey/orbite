/**
 * La grille des blocs de la Maison. L’utilisateur prend un bloc par sa barre de titre (souris : glisser ; doigt : appui long, ou
 * tout de suite en mode « Réarranger ») et le pose où il veut. Chaque bloc a une taille standard (rangement.ts, TAILLES) :
 * 1 ou 2 colonnes, 1 à 4 rangs ; ce qui dépasse défile dans le bloc. Le rangement est gardé par le serveur (core:maison).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { Icon } from '../core/icons.tsx'
import { navigate } from '../core/route.ts'
import { useAct, useTopic } from '../core/runtime.ts'
import { Btn, ConfirmButton } from '../core/ui.tsx'
import { colonnesPour, cran, deplacer, ECART, estCache, places, poser, px, RANG, ranger as emboiterTout, tailler, TAILLES, type EtatMaison, type Place, type Tuile } from './rangement.ts'

const SEUIL = 6 // px avant qu'un clic de souris devienne un glissement
const APPUI = 320 // ms d'appui du doigt avant de soulever un bloc
const BORD = 90 // px du bord de l'écran où la page défile toute seule
const GARDE = 'orbite.maison'
const VIDE: EtatMaison = { caches: [], montres: [], formats: {} }

function gardee(): EtatMaison {
  try {
    const v = JSON.parse(localStorage.getItem(GARDE) ?? 'null')
    return v && Array.isArray(v.caches) && Array.isArray(v.montres) && v.formats ? v : VIDE
  } catch {
    return VIDE
  }
}

/** Le rangement : celui du serveur, la copie de l'appareil en l'attendant, et tout de suite ce que l’utilisateur vient de changer. */
function useRangement(surErreur: (m: string) => void) {
  const direct = useTopic<EtatMaison>('core:maison')
  const act = useAct()
  const [etat, setEtat] = useState<EtatMaison>(() => direct ?? gardee())
  const dernier = useRef(direct)
  useEffect(() => {
    if (!direct) return
    dernier.current = direct
    setEtat(direct)
    try {
      localStorage.setItem(GARDE, JSON.stringify(direct))
    } catch {
      /* simple confort */
    }
  }, [direct])
  const regler = useCallback(
    (patch: Partial<EtatMaison> & { depart?: true }) => {
      setEtat((e) => {
        const base = patch.depart ? VIDE : e
        return { caches: patch.caches ?? base.caches, montres: patch.montres ?? base.montres, formats: { ...base.formats, ...patch.formats } }
      })
      act('core', 'maison', patch).catch((err: unknown) => {
        setEtat(dernier.current ?? gardee())
        surErreur(`Rangement pas gardé : ${err instanceof Error ? err.message : String(err)}`)
      })
    },
    [act, surErreur],
  )
  return { etat, regler }
}

function useColonnes() {
  const [n, setN] = useState(() => colonnesPour(innerWidth))
  useEffect(() => {
    const f = () => setN(colonnesPour(innerWidth))
    addEventListener('resize', f)
    return () => removeEventListener('resize', f)
  }, [])
  return n
}

type Geste = { id: string; pid: number; el: HTMLElement; x: number; y: number; x0: number; y0: number; dx: number; dy: number; actif: boolean; appui?: ReturnType<typeof setTimeout> }

export function Grille({ tuiles, ranger }: { tuiles: Tuile[]; ranger: boolean }) {
  const n = useColonnes()
  const [avis, setAvis] = useState<{ texte: string; annuler?: () => void } | null>(null)
  const { etat, regler } = useRangement(useCallback((texte: string) => setAvis({ texte }), []))
  /** Les blocs qui ont quelque chose à montrer (une carte qui rend null n'a pas de hauteur). */
  const [pleins, setPleins] = useState('')
  const [tenu, setTenu] = useState<string | null>(null)
  const [essai, setEssai] = useState<Place[] | null>(null)
  const cadre = useRef<HTMLDivElement>(null)
  const g = useRef<Geste | null>(null)
  const avaler = useRef(false)

  const visibles = tuiles.filter((t) => !estCache(t, etat))
  const caches = tuiles.filter((t) => estCache(t, etat))
  const parId = new Map(visibles.map((t) => [t.id, t]))
  const visible = (id: string) => parId.has(id)
  const pleinsSet = new Set(pleins.split(' '))
  const vide = (id: string) => !pleinsSet.has(id)
  const forme = tuiles.map((t) => [t.id, t.colonne, t.large, t.hauteur, visible(t.id)].join()).join(' ')
  const garde = useMemo(() => places(tuiles, n, etat.formats[n], visible), [forme, n, etat])
  const liste = essai ?? garde
  const { boites, rangs } = poser(liste.filter((p) => visible(p.id)), n, vide)
  // Pendant le geste, les éléments restent à leur place dans la page : déplacer celui que le doigt tient couperait le geste.
  const ordre = garde.filter((p) => visible(p.id)).map((p) => p.id)

  const vu = useRef({ liste, garde, n, visible, vide, regler, essai })
  vu.current = { liste, garde, n, visible, vide, regler, essai }

  // Une carte vide ne laisse pas de trou ; elle prend sa place dès qu'elle montre quelque chose.
  const cle = ordre.join(' ')
  const mesurer = useCallback(() => {
    const m: string[] = []
    for (const el of cadre.current?.querySelectorAll<HTMLElement>(':scope > .casier') ?? []) if (el.offsetHeight > 0) m.push(el.dataset.bloc!)
    setPleins(m.join(' '))
  }, [])
  useLayoutEffect(() => {
    mesurer()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(mesurer)
    cadre.current?.querySelectorAll(':scope > .casier').forEach((el) => ro.observe(el))
    return () => ro.disconnect()
  }, [cle, n, mesurer])

  useEffect(() => {
    if (!avis) return
    const t = setTimeout(() => setAvis(null), 7000)
    return () => clearTimeout(t)
  }, [avis])

  const garder = (l: Place[]) => regler({ formats: { [n]: l } })
  const montrer = (t: Tuile, oui: boolean) => {
    const cleListe = t.cacheAuDepart ? 'montres' : 'caches'
    const sans = etat[cleListe].filter((x) => x !== t.id)
    regler({ [cleListe]: oui === !!t.cacheAuDepart ? [...sans, t.id] : sans })
  }
  const cacher = (t: Tuile) => {
    montrer(t, false)
    setAvis({ texte: `${t.titre} : caché. Le bouton Réarranger le ramène.`, annuler: () => montrer(t, true) })
  }

  // ---------- Glisser ----------
  const suivre = useCallback(() => {
    const a = g.current
    const r = cadre.current?.getBoundingClientRect()
    if (!a?.actif || !r) return
    const { garde: l, n: cols, visible: v, vide: h } = vu.current
    const x = a.x - r.left - a.dx
    const y = a.y - r.top - a.dy
    a.el.style.left = `${x}px`
    a.el.style.top = `${y}px`
    const pas = (r.width + ECART) / cols
    setEssai(deplacer(l, a.id, Math.round(x / pas), y / (RANG + ECART), cols, v, h))
  }, [])

  const lever = useCallback(() => {
    const a = g.current
    if (!a) return
    const r = a.el.getBoundingClientRect()
    a.dx = a.x0 - r.left
    a.dy = a.y0 - r.top
    a.actif = true
    try {
      a.el.setPointerCapture?.(a.pid)
    } catch {
      /* doigt déjà levé */
    }
    navigator.vibrate?.(8)
    setTenu(a.id)
    suivre()
  }, [suivre])

  const finir = useCallback((poserLa: boolean) => {
    const a = g.current
    if (!a) return
    clearTimeout(a.appui)
    g.current = null
    if (!a.actif) return
    avaler.current = true
    setTimeout(() => (avaler.current = false), 60)
    const { essai: e, garde: l, n: cols, regler: r } = vu.current
    if (poserLa && e && JSON.stringify(e) !== JSON.stringify(l)) r({ formats: { [cols]: e } })
    setEssai(null)
    setTenu(null)
  }, [])

  useEffect(() => {
    if (!tenu) return
    const stop = (e: TouchEvent) => e.cancelable && e.preventDefault()
    const echap = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && finir(false)
    addEventListener('touchmove', stop, { passive: false })
    addEventListener('keydown', echap)
    let f = requestAnimationFrame(function pas() {
      const y = g.current?.y
      const v = y === undefined ? 0 : y < BORD ? -10 : y > innerHeight - BORD ? 10 : 0
      if (v) {
        const avant = scrollY
        scrollBy(0, v)
        if (scrollY !== avant) suivre()
      }
      f = requestAnimationFrame(pas)
    })
    return () => {
      removeEventListener('touchmove', stop)
      removeEventListener('keydown', echap)
      cancelAnimationFrame(f)
    }
  }, [tenu, finir, suivre])
  useEffect(() => () => clearTimeout(g.current?.appui), [])

  const prendre = (ev: PointerEvent<HTMLElement>, id: string) => {
    const cible = ev.target as HTMLElement
    if (ev.button !== 0 || g.current || cible.closest('a, button, input, textarea, select')) return
    const barre = !!cible.closest('.pane-h')
    if (!barre && !ranger) return
    g.current = { id, pid: ev.pointerId, el: ev.currentTarget, x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY, dx: 0, dy: 0, actif: false }
    if (ev.pointerType === 'mouse') return
    if (barre && ranger) lever()
    else g.current.appui = setTimeout(lever, APPUI)
  }
  const bouger = (ev: PointerEvent) => {
    const a = g.current
    if (!a || ev.pointerId !== a.pid) return
    a.x = ev.clientX
    a.y = ev.clientY
    if (!a.actif) {
      if (Math.hypot(a.x - a.x0, a.y - a.y0) < SEUIL) return
      if (ev.pointerType !== 'mouse') return finir(false) // le doigt fait défiler la page
      return lever()
    }
    suivre()
  }
  const lacher = (ev: PointerEvent, garderLa: boolean) => {
    if (g.current?.pid === ev.pointerId) finir(garderLa)
  }
  const clic = (ev: MouseEvent) => {
    if (!avaler.current) return
    avaler.current = false
    ev.preventDefault()
    ev.stopPropagation()
  }
  /** Un clic sur la barre de titre ouvre le bloc en grand (pas après un glissement, ni pendant le rangement). */
  const ouvrir = (ev: MouseEvent, t: Tuile) => {
    const barre = (ev.target as HTMLElement).closest('.pane-h')
    if (ranger || !barre || (ev.target as HTMLElement).closest('a, button')) return
    const lien = barre.querySelector<HTMLAnchorElement>('a.plink')?.getAttribute('href') ?? t.ouvre
    if (lien) navigate(lien)
  }
  const touche = (ev: KeyboardEvent, id: string) => {
    const sens = ({ ArrowLeft: 'gauche', ArrowRight: 'droite', ArrowUp: 'haut', ArrowDown: 'bas' } as const)[ev.key]
    if (!sens) return
    ev.preventDefault()
    const l = cran(garde, id, sens, n, visible, vide)
    if (l !== garde) garder(l)
  }

  const place = (c: number, w: number) => ({
    left: `calc((100% + ${ECART}px) / ${n} * ${c})`,
    width: `calc((100% + ${ECART}px) / ${n} * ${w} - ${ECART}px)`,
  })
  const boite = new Map(boites.map((b) => [b.id, b]))
  const cible = tenu ? boite.get(tenu) : undefined

  return (
    <section className="grille" aria-label="Blocs">
      {ranger && (
        <div className="plateau">
          <p>Glisse un bloc par sa barre de titre pour le déplacer, choisis sa taille en dessous. Le X le cache.</p>
          {n > 1 && (
            <Btn icon="grid" title="Replace les blocs pour qu’il ne reste aucun trou" onClick={() => garder(emboiterTout(garde, n, visible))}>
              Tout emboîter
            </Btn>
          )}
          <ConfirmButton confirm="Tout remettre comme au départ, sur tous tes appareils ?" onConfirm={() => regler({ depart: true })} ghost>
            Remettre comme au départ
          </ConfirmButton>
          <div className="caches" role="group" aria-label="Blocs cachés">
            <span>{caches.length ? 'Cachés :' : 'Aucun bloc caché.'}</span>
            {caches.map((t) => (
              <Btn key={t.id} icon="plus" aria-label={`Montrer ${t.titre}`} onClick={() => montrer(t, true)}>
                {t.titre}
              </Btn>
            ))}
          </div>
        </div>
      )}
      {visibles.length === 0 && !ranger && <p>Tous les blocs sont cachés. « Réarranger », en haut, les ramène.</p>}
      <div ref={cadre} className={['casiers', ranger && 'ranger', (tenu || ranger) && 'bouge'].filter(Boolean).join(' ')} style={{ height: px(rangs) }} onClickCapture={clic}>
        {cible && <div className="fantome" style={{ ...place(cible.c, cible.w), top: cible.r * (RANG + ECART), height: px(cible.h) }} />}
        {ordre.map((id) => {
          const t = parId.get(id)!
          const b = boite.get(id)!
          const pris = tenu === id
          const style: CSSProperties & { '--h': string } = {
            '--h': `${px(b.h)}px`,
            ...(pris ? { width: place(b.c, b.w).width, left: g.current?.el.style.left, top: g.current?.el.style.top } : { ...place(b.c, b.w), top: b.r * (RANG + ECART) }),
          }
          return (
            <div
              key={id}
              data-bloc={id}
              data-h={b.h}
              data-w={b.w}
              className={pris ? 'casier tenu' : 'casier'}
              style={style}
              onClick={(ev) => ouvrir(ev, t)}
              onPointerDown={(ev) => prendre(ev, id)}
              onPointerMove={bouger}
              onPointerUp={(ev) => lacher(ev, true)}
              onPointerCancel={(ev) => lacher(ev, false)}
            >
              {t.rendu}
              {!b.vide && (
                <div className="casier-outils">
                  <button type="button" aria-label={`Cacher ${t.titre}`} title="Cacher ce bloc" onClick={() => cacher(t)}>
                    <Icon name="x" />
                  </button>
                  {ranger && (
                    <button type="button" aria-label={`Déplacer ${t.titre} avec les flèches`} title="Déplacer avec les flèches du clavier" onKeyDown={(ev) => touche(ev, id)}>
                      <Icon name="grip" />
                    </button>
                  )}
                </div>
              )}
              {ranger && !b.vide && (
                <div className="casier-tailles" role="group" aria-label={`Taille de ${t.titre}`}>
                  {TAILLES.map((x) => (
                    <button key={x.h} type="button" aria-pressed={b.h === x.h} aria-label={x.nom} title={x.nom} onClick={() => garder(tailler(garde, id, n, { h: x.h }))}>
                      {x.court}
                    </button>
                  ))}
                  {n > 1 && (
                    <button type="button" className="large" aria-pressed={b.w > 1} aria-label="Deux colonnes de large" title="Deux colonnes de large" onClick={() => garder(tailler(garde, id, n, { w: b.w > 1 ? 1 : 2 }))}>
                      <Icon name="wide" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {avis && (
        <div className="toast annulable" role="status">
          {avis.texte}
          {avis.annuler && (
            <Btn onClick={() => (avis.annuler!(), setAvis(null))}>Annuler</Btn>
          )}
        </div>
      )}
    </section>
  )
}
