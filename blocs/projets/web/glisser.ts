/**
 * Glisser sur le tableau : un projet (par sa poignée) change de place, une conversation change de projet.
 * Pendant le geste, la place vient de CSS `order` : l'élément tenu ne quitte jamais le DOM, sinon le doigt le perd.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react'

export type Objet = { type: 'projet'; id: string } | { type: 'conv'; id: string; de: string }

const SEUIL = 6 // px avant qu'un clic de souris devienne un glissement
const APPUI = 320 // ms d'appui du doigt avant de soulever une conversation
const BORD = 90 // px du bord de l'écran où la page défile toute seule

export const deplacer = (ids: string[], id: string, vers: string): string[] => {
  const to = ids.indexOf(vers)
  const out = ids.filter((x) => x !== id)
  out.splice(to, 0, id)
  return out
}

type Geste = {
  quoi: Objet
  el: HTMLElement
  pid: number
  x: number
  y: number
  /** Position dans la page au départ, et place de l'élément dans la mise en page. */
  px: number
  py: number
  ox: number
  oy: number
  actif: boolean
  dernier: string | null
  appui?: ReturnType<typeof setTimeout>
}

export function useGlisser(
  liste: RefObject<HTMLUListElement | null>,
  ids: string[],
  poser: (quoi: Objet, r: { ordre?: string[]; vers?: string }) => void,
) {
  const g = useRef<Geste | null>(null)
  const [tenu, setTenu] = useState<Objet | null>(null)
  const [ordre, setOrdre] = useState<string[] | null>(null)
  const [survol, setSurvol] = useState<string | null>(null)
  const vues = useRef(new Map<string, [number, number]>())
  const bloquer = useRef(false)
  const etat = useRef({ ids, ordre, survol, poser })
  etat.current = { ids, ordre, survol, poser }

  const calme = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const cartes = useCallback(() => [...(liste.current?.querySelectorAll<HTMLElement>('[data-projet]') ?? [])], [liste])

  const suivre = useCallback(() => {
    const a = g.current
    if (!a?.actif) return
    const dx = a.x + scrollX - a.px - (a.el.offsetLeft - a.ox)
    const dy = a.y + scrollY - a.py - (a.el.offsetTop - a.oy)
    a.el.style.transform = `translate(${dx}px, ${dy}px)`
  }, [])

  /** Le projet sous le doigt, d'après la mise en page (pas les animations en cours). */
  const dessous = useCallback(
    (x: number, y: number) => {
      const r = liste.current?.getBoundingClientRect()
      if (!r) return null
      const [lx, ly] = [x - r.left, y - r.top]
      return cartes().find((c) => lx >= c.offsetLeft && lx < c.offsetLeft + c.offsetWidth && ly >= c.offsetTop && ly < c.offsetTop + c.offsetHeight)?.dataset.projet ?? null
    },
    [cartes, liste],
  )

  const viser = useCallback(() => {
    const a = g.current
    if (!a?.actif) return
    const sur = dessous(a.x, a.y)
    if (a.quoi.type === 'conv') setSurvol(sur !== a.quoi.de ? sur : null)
    else if (sur === a.quoi.id) a.dernier = null
    else if (sur && sur !== a.dernier && etat.current.ids.includes(sur)) {
      a.dernier = sur // sinon deux fiches de hauteurs différentes s'échangeraient sans fin
      setOrdre(deplacer(etat.current.ordre ?? etat.current.ids, a.quoi.id, sur))
    }
    suivre()
  }, [dessous, suivre])

  // Les autres fiches glissent vers leur nouvelle place.
  useLayoutEffect(() => {
    const avant = vues.current
    const apres = new Map<string, [number, number]>()
    for (const c of cartes()) {
      const id = c.dataset.projet!
      const p: [number, number] = [c.offsetLeft, c.offsetTop]
      apres.set(id, p)
      const q = avant.get(id)
      if (!g.current?.actif || c === g.current.el || !q || (q[0] === p[0] && q[1] === p[1]) || calme()) continue
      c.animate?.([{ transform: `translate(${q[0] - p[0]}px, ${q[1] - p[1]}px)` }, { transform: 'none' }], { duration: 170, easing: 'ease-out' })
    }
    vues.current = apres
    suivre()
  })

  const lever = useCallback(() => {
    const a = g.current
    if (!a) return
    a.actif = true
    a.ox = a.el.offsetLeft
    a.oy = a.el.offsetTop
    try {
      a.el.setPointerCapture?.(a.pid)
    } catch {
      /* doigt déjà levé */
    }
    navigator.vibrate?.(8)
    setTenu(a.quoi)
  }, [])

  const finir = useCallback((garder: boolean) => {
    const a = g.current
    if (!a) return
    clearTimeout(a.appui)
    g.current = null
    if (!a.actif) return
    bloquer.current = true
    setTimeout(() => (bloquer.current = false), 60)
    const de = a.el.style.transform
    a.el.style.transform = ''
    const { ordre: o, survol: s, poser: p } = etat.current
    if (de && !calme() && !(garder && s)) a.el.animate?.([{ transform: de }, { transform: 'none' }], { duration: 150, easing: 'ease-out' })
    setTenu(null)
    setOrdre(null)
    setSurvol(null)
    if (!garder) return
    if (a.quoi.type === 'projet' && o) p(a.quoi, { ordre: o })
    if (a.quoi.type === 'conv' && s) p(a.quoi, { vers: s })
  }, [])

  useEffect(() => {
    if (!tenu) return
    // Le doigt tient quelque chose : la page ne défile plus sous lui, sauf près des bords.
    const el = liste.current
    const stop = (e: TouchEvent) => e.cancelable && e.preventDefault()
    const echap = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && finir(false)
    el?.addEventListener('touchmove', stop, { passive: false })
    addEventListener('keydown', echap)
    let f = requestAnimationFrame(function pas() {
      const y = g.current?.y
      const v = y === undefined ? 0 : y < BORD ? -8 : y > innerHeight - BORD ? 8 : 0
      if (v) {
        const avant = scrollY
        scrollBy(0, v)
        if (scrollY !== avant) viser()
      }
      f = requestAnimationFrame(pas)
    })
    return () => {
      el?.removeEventListener('touchmove', stop)
      removeEventListener('keydown', echap)
      cancelAnimationFrame(f)
    }
  }, [tenu, finir, viser, liste])
  useEffect(() => () => clearTimeout(g.current?.appui), [])

  /** À poser sur l'élément où commence le geste ; `el` est l'élément qui se soulève. */
  const prendre = (ev: PointerEvent<HTMLElement>, quoi: Objet, el: HTMLElement | null) => {
    if (ev.button !== 0 || !el || g.current) return
    g.current = { quoi, el, pid: ev.pointerId, x: ev.clientX, y: ev.clientY, px: ev.clientX + scrollX, py: ev.clientY + scrollY, ox: 0, oy: 0, actif: false, dernier: null }
    if (quoi.type === 'projet') lever()
    else if (ev.pointerType !== 'mouse') g.current.appui = setTimeout(lever, APPUI)
  }
  /** À poser sur la liste. */
  const surListe = {
    onPointerMove(ev: PointerEvent) {
      const a = g.current
      if (!a || ev.pointerId !== a.pid) return
      a.x = ev.clientX
      a.y = ev.clientY
      if (!a.actif) {
        if (Math.hypot(a.x + scrollX - a.px, a.y + scrollY - a.py) < SEUIL) return
        if (ev.pointerType !== 'mouse') return finir(false) // le doigt fait défiler la page
        lever()
      }
      viser()
    },
    onPointerUp: () => finir(true),
    onPointerCancel: () => finir(false),
    onClickCapture(ev: MouseEvent) {
      if (!bloquer.current) return
      bloquer.current = false
      ev.preventDefault()
      ev.stopPropagation()
    },
  }
  return { tenu, ordre, survol, prendre, surListe }
}
