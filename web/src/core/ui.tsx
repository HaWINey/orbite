/**
 * Le kit d'Orbite. Les blocs n'utilisent que ces composants et les jetons du thème : aucune couleur à eux.
 */
import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon } from './icons.tsx'
import { frozenPhase } from './phase.ts'
import { drawMeter, drawPorthole, drawTide, drawWaves, readTokens, useCanvasLoop, type Tokens } from './pixels.ts'
import { useAct } from './runtime.ts'
import { drawTraversee, dureeDe, piger, type Traversee } from './traversees.ts'
import { isPhase, quebecNow, type Phase } from './time.ts'

type Tone = 'ok' | 'bad' | 'warn' | 'flag' | 'idle'
const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ')

/** Fenêtre Mac : barre de titre rayée, titre au centre, ombre d'un pixel. */
export function Pane(props: {
  title: string
  aside?: ReactNode
  /** Lien ou bouton discret à droite du titre. */
  action?: { label: string; onClick?: () => void; href?: string }
  tone?: 'bad'
  flush?: boolean
  className?: string
  children?: ReactNode
}) {
  const { title, aside, action, tone, flush, className, children } = props
  return (
    <section className={cx('pane', tone, flush && 'flush', className)} aria-label={title}>
      <div className="pane-h">
        <h3>{title}</h3>
        {aside !== undefined && <span className="aside">{aside}</span>}
        {action &&
          (action.href ? (
            <a className="plink" href={action.href}>{action.label}</a>
          ) : (
            <button type="button" className="plink" onClick={action.onClick}>{action.label}</button>
          ))}
      </div>
      {children}
    </section>
  )
}

export function Dot({ tone = 'ok', label }: { tone?: Tone; label?: string }) {
  return <span className={cx('dot', tone)} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
}

export function Chip({ tone, children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="chip">
      {tone && <Dot tone={tone} />}
      {children}
    </span>
  )
}

export type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; ghost?: boolean; danger?: boolean; icon?: string }

/** Bouton. `primary` = corail : seulement pour l'action que l’utilisateur doit faire. */
export const Btn = forwardRef<HTMLButtonElement, BtnProps>(function Btn(
  { primary, ghost, danger, icon, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={cx('btn', primary && 'primary', ghost && 'ghost', danger && 'danger', className)} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  )
})

/** Ligne de liste (téléphone, listes simples) : icône ou point, titre, sous-titre, chevron. */
export function Row(props: {
  title: ReactNode
  sub?: ReactNode
  icon?: string
  dot?: Tone
  tone?: 'flag' | 'bad'
  onClick?: () => void
  href?: string
  right?: ReactNode
  /** Ligne qui ouvre et ferme un détail : aria-expanded, et le chevron tourne. */
  expanded?: boolean
  /** Attributs en plus sur la ligne : title (bulle), data-*, aria-*. */
  attrs?: { title?: string } & { [k: `data-${string}`]: string | undefined } & { [k: `aria-${string}`]: string | undefined }
  className?: string
}) {
  const { title, sub, icon, dot, tone, onClick, href, right, expanded, attrs, className } = props
  const cls = cx('row', tone, expanded && 'open', className)
  const inner = (
    <>
      {dot && <Dot tone={dot} />}
      {icon && <Icon name={icon} />}
      <span className="tx">
        <b>{title}</b>
        {sub !== undefined && <span>{sub}</span>}
      </span>
      {right}
      {(onClick || href) && <Icon name="chev" className="i chev" />}
    </>
  )
  if (href) return <a {...attrs} className={cls} href={href} style={{ textDecoration: 'none' }}>{inner}</a>
  if (onClick) return <button {...attrs} type="button" className={cls} onClick={onClick} aria-expanded={expanded}>{inner}</button>
  return <div {...attrs} className={cls}>{inner}</div>
}

/** Tuile de session dans « En cours » : nom, méta, état (corail si elle attend l’utilisateur), dernières lignes. */
export function Tile(props: {
  title: string
  icon?: string
  meta?: ReactNode
  status?: ReactNode
  needs?: boolean
  onClick?: () => void
  children?: ReactNode
}) {
  const { title, icon = 'term', meta, status, needs, onClick, children } = props
  return (
    <button type="button" className={cx('run', needs && 'needs')} onClick={onClick}>
      <div className="h">
        <Icon name={icon} />
        <b>{title}</b>
        {meta !== undefined && <span>{meta}</span>}
      </div>
      {status !== undefined && <div className="st">{status}</div>}
      {children}
    </button>
  )
}

export function EmptyState({ icon = 'check', children }: { icon?: string; children: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <span>{children}</span>
    </div>
  )
}

/**
 * Bouton qui demande confirmation dans la page (jamais de fenêtre du navigateur).
 * Premier clic : la question et « Oui » / « Annuler ». Sans réponse, la question disparaît après 8 s.
 */
export function ConfirmButton(props: {
  confirm: string
  onConfirm: () => unknown | Promise<unknown>
  children: ReactNode
  primary?: boolean
  ghost?: boolean
  icon?: string
  yes?: string
}) {
  const { confirm, onConfirm, children, primary, ghost, icon, yes = 'Oui' } = props
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)
  useEffect(() => {
    if (!asking) return
    const t = setTimeout(() => setAsking(false), 8000)
    return () => clearTimeout(t)
  }, [asking])
  // Quand la question se referme (Annuler, délai, fait), le focus revient au bouton de départ.
  useEffect(() => {
    if (wasAsking.current && !asking) trigger.current?.focus()
    wasAsking.current = asking
  }, [asking])
  if (!asking) {
    return (
      <Btn ref={trigger} primary={primary} ghost={ghost} icon={icon} onClick={() => setAsking(true)} disabled={busy}>
        {children}
      </Btn>
    )
  }
  // Le focus va sur « Annuler », jamais sur « Oui » : un Entrée répété ou en double ne confirme pas.
  return (
    <span className="confirm" role="group" aria-label={confirm}>
      <span>{confirm}</span>
      <Btn
        danger
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onConfirm()
          } finally {
            setBusy(false)
            setAsking(false)
          }
        }}
      >
        {yes}
      </Btn>
      <Btn ghost autoFocus onClick={() => setAsking(false)}>
        Annuler
      </Btn>
    </span>
  )
}

/** Bouton qui envoie une action au serveur (avec confirmation si `confirm`), et affiche l'erreur s'il y en a une. */
export function ActButton(props: {
  topic: string
  action: string
  data?: unknown
  confirm?: string
  primary?: boolean
  ghost?: boolean
  icon?: string
  children: ReactNode
  onDone?: (result: unknown) => void
}) {
  const { topic, action, data, confirm, primary, ghost, icon, children, onDone } = props
  const act = useAct()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      // (pas « onDone?.(await act(…)) » : un appel optionnel n'évalue pas ses arguments si onDone manque)
      const result = await act(topic, action, data)
      onDone?.(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {confirm ? (
        <ConfirmButton confirm={confirm} onConfirm={run} primary={primary} ghost={ghost} icon={icon}>
          {children}
        </ConfirmButton>
      ) : (
        <Btn primary={primary} ghost={ghost} icon={icon} onClick={run} disabled={busy} aria-busy={busy}>
          {children}
        </Btn>
      )}
      {error && (
        <span role="alert" className="acterr">
          {error === 'déconnecté' ? 'Pas de lien avec le serveur. Réessaie dans un instant.' : error}
        </span>
      )}
    </>
  )
}

/* ---------- Dessins en pixels ---------- */

export type PixelDraw = (cv: HTMLCanvasElement, t: number, k: Tokens) => void

/**
 * Un canevas en pixels animé par la boucle partagée (12 i/s, figé si moins de mouvement).
 * `width`/`height` : taille en pixels du dessin (le CSS l'agrandit). `scale` : la largeur suit l'élément (1 pixel = scale px).
 */
export function PixelCanvas(props: {
  draw: PixelDraw
  width?: number
  height: number
  scale?: number
  className?: string
  label?: string
}) {
  const { draw, width = 60, height, scale, className, label } = props
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!scale || !cv || typeof ResizeObserver === 'undefined') return
    const fit = () => {
      const w = Math.max(1, Math.ceil(cv.clientWidth / scale))
      if (cv.width !== w) cv.width = w
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(cv)
    return () => ro.disconnect()
  }, [scale])
  useCanvasLoop((t) => {
    const cv = ref.current
    if (cv) draw(cv, t, readTokens())
  })
  return (
    <canvas
      ref={ref}
      className={className}
      width={width}
      height={height}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  )
}

/** Jauge remplie d'eau (0 à 100). `tone` : 'bad' (rouge, ex. disque presque plein) ou 'warn' (jaune). */
export function Meter({ pct, label, tone }: { pct: number; label?: string; tone?: 'bad' | 'warn' }) {
  return (
    <PixelCanvas
      className={cx('meter', tone)}
      width={60}
      height={4}
      label={label ?? `${Math.round(pct)} %`}
      draw={(cv, t, k) => drawMeter(cv, t, k, pct, tone)}
    />
  )
}

/** La marée : une série dessinée en eau, avec la ligne de marée haute `cap` et une bouée à « maintenant ». */
export function Tide(props: {
  load: number[]
  cap: number
  max?: number
  onsetIndex?: number
  hot?: number
  label: string
  className?: string
  /** Taille du dessin en pixels (défaut 120×34) : plus grand = marée plus fine (ex. vue pleine page). */
  width?: number
  height?: number
}) {
  const { load, label, className = 'tide', width = 120, height = 34, ...o } = props
  return <PixelCanvas className={className} width={width} height={height} label={label} draw={(cv, t, k) => drawTide(cv, t, k, load, o)} />
}

/** La bande de vagues (sous l'accueil). */
export function Waves({ className = 'waves' }: { className?: string }) {
  return <PixelCanvas className={className} scale={3} height={12} draw={drawWaves} />
}

/**
 * Quelque chose réfléchit ou travaille : voilier, surfeur, kayak, baleine… traversent chacun leur tour (core/traversees.ts).
 * Arrêté hors de l'écran. Si l'appareil demande moins de mouvement : un seul personnage, immobile au milieu.
 */
export function Thinking({ width = 72, height = 14, className = 'thinkc' }: { width?: number; height?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const passe = useRef<{ qui: Traversee; depuis: number } | null>(null)
  const vu = useRef(true)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    // Autant de points par pixel du dessin que l'écran peut en montrer : net et fluide.
    const fit = () => {
      const z = Math.max(1, Math.min(6, Math.round((cv.clientWidth * (window.devicePixelRatio || 1)) / width) || 3))
      if (cv.width !== width * z) {
        cv.width = width * z
        cv.height = height * z
      }
    }
    fit()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    ro?.observe(cv)
    const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((e) => (vu.current = e.at(-1)!.isIntersecting))
    io?.observe(cv)
    return () => {
      ro?.disconnect()
      io?.disconnect()
    }
  }, [width, height])
  useCanvasLoop((t) => {
    const cv = ref.current
    if (!cv || !vu.current) return
    if (!passe.current || (t > 0 && t - passe.current.depuis > dureeDe(passe.current.qui, width))) passe.current = { qui: piger(), depuis: t }
    const { qui, depuis } = passe.current
    drawTraversee(cv, t, readTokens(), qui, t === 0 ? dureeDe(qui, width) / 2 : t - depuis, width, height)
  }, true)
  return <canvas ref={ref} className={className} width={width * 3} height={height * 3} aria-hidden />
}

function currentPhase(): Phase {
  const p = document.documentElement.dataset.phase
  return isPhase(p) ? p : 'midi'
}

/** L'horloge hublot à l'heure du Québec. big : 144 px sur la Maison ; small : 34 px dans les sessions. */
export function Porthole({ size = 'big' }: { size?: 'big' | 'small' }) {
  const n = size === 'big' ? 72 : 36
  const [label, setLabel] = useState(() => clockLabel())
  useEffect(() => {
    const t = setInterval(() => setLabel(clockLabel()), 15_000)
    return () => clearInterval(t)
  }, [])
  return (
    <PixelCanvas
      className={size === 'big' ? 'clock' : 'minic'}
      width={n}
      height={n}
      label={label}
      draw={(cv, t, k) => drawPorthole(cv, t, k, quebecNow(), currentPhase(), frozenPhase() !== null)}
    />
  )
}

function clockLabel() {
  const q = quebecNow()
  return `Horloge : ${q.h} h ${String(q.m).padStart(2, '0')}, heure du Québec`
}
