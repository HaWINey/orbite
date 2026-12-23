/**
 * Un terminal xterm.js branché sur /b/terminal/term/<name> (tmux attach côté serveur).
 * Couleurs = jetons du thème (suivent la phase), Geist Mono, WebGL (repli canvas), liens, recherche,
 * pincer (ou Ctrl+molette sur le trackpad) pour zoomer de 10 à 22 px, barre de touches sur écran tactile,
 * envoyer un fichier ou une photo dans le dossier courant (le chemin obtenu est collé dans le terminal).
 */
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Btn, Dot, EmptyState, navigate, usePhase } from '@orbite/core'
import { KeyBar, useCoarsePointer } from './KeyBar.tsx'
import { applyCtrl, clampFont, pinchFont, readFont, saveFont } from './keys.ts'
import { TermSocket, termUrl, type TermStatus } from './TermSocket.ts'
import { shellQuote, uploadToTerminal } from './upload.ts'
import { xtermFont, xtermTheme } from './theme.ts'

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** WebGL si possible ; sinon le rendu canevas ; sinon le rendu DOM de base. */
async function loadRenderer(term: Terminal) {
  try {
    const { WebglAddon } = await import('@xterm/addon-webgl')
    const gl = new WebglAddon()
    gl.onContextLoss(() => {
      gl.dispose()
      void loadCanvas(term)
    })
    term.loadAddon(gl)
  } catch {
    await loadCanvas(term)
  }
}
async function loadCanvas(term: Terminal) {
  try {
    const { CanvasAddon } = await import('@xterm/addon-canvas')
    term.loadAddon(new CanvasAddon())
  } catch {
    /* rendu DOM : plus lent, mais ça marche */
  }
}

export function TerminalView({ name }: { name: string }) {
  const host = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const sockRef = useRef<TermSocket | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const ctrlRef = useRef(false)
  const [ctrl, setCtrlState] = useState(false)
  const [status, setStatus] = useState<TermStatus>('reconnecting')
  const [wasOnline, setWasOnline] = useState(false)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [font, setFont] = useState(() => readFont(14))
  const coarse = useCoarsePointer()
  const phase = usePhase()
  const fileRef = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState<{ busy?: boolean; text: string; error?: boolean } | null>(null)

  const sendFile = async (file: File | undefined) => {
    if (!file) return
    setSending({ busy: true, text: `Envoi de ${file.name || 'fichier'}…` })
    try {
      const path = await uploadToTerminal(name, file)
      // Le chemin est collé (sans Entrée) : l’utilisateur décide quoi en faire.
      const pasted = sockRef.current?.send(shellQuote(path) + ' ') ?? false
      setSending({ text: pasted ? `Envoyé : ${path}` : `Envoyé dans ${path} (terminal hors ligne : rien collé)` })
    } catch (e) {
      setSending({ text: e instanceof Error ? e.message : String(e), error: true })
    } finally {
      if (fileRef.current) fileRef.current.value = ''
      termRef.current?.focus()
    }
  }
  useEffect(() => {
    if (!sending || sending.busy) return
    const t = setTimeout(() => setSending(null), 6000)
    return () => clearTimeout(t)
  }, [sending])

  const setCtrl = (on: boolean) => {
    ctrlRef.current = on
    setCtrlState(on)
  }
  const sendKeys = (data: string) => {
    const r = applyCtrl(data, ctrlRef.current)
    if (ctrlRef.current) setCtrl(false)
    sockRef.current?.send(r.data)
  }
  const refit = () => {
    try {
      fitRef.current?.fit()
    } catch {
      /* élément caché : rien à ajuster */
    }
  }
  const applyFont = (n: number, save = true) => {
    const f = clampFont(n)
    setFont(f)
    if (termRef.current && termRef.current.options.fontSize !== f) {
      termRef.current.options.fontSize = f
      refit()
    }
    if (save) saveFont(f)
  }

  useEffect(() => {
    const el = host.current
    if (!el) return
    const term = new Terminal({
      fontFamily: xtermFont(),
      fontSize: readFont(14),
      lineHeight: 1.15,
      cursorBlink: !reducedMotion(),
      allowProposedApi: true,
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: xtermTheme(),
    })
    const fit = new FitAddon()
    const search = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(search)
    term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri, '_blank', 'noopener,noreferrer')))
    term.open(el)
    termRef.current = term
    fitRef.current = fit
    searchRef.current = search
    void loadRenderer(term)
    try {
      fit.fit()
    } catch {
      /* pas encore de taille */
    }

    const sock = new TermSocket(termUrl(name, term.cols, term.rows))
    sockRef.current = sock
    sock.resize(term.cols, term.rows)
    const offData = sock.onData((b) => term.write(b))
    const offStatus = sock.onStatus((s) => {
      setStatus(s)
      if (s === 'online') setWasOnline(true)
    })
    const d1 = term.onData((d) => sendKeys(d))
    const d2 = term.onBinary((d) => sockRef.current?.sendBinary(d))
    const d3 = term.onResize(({ cols, rows }) => sock.resize(cols, rows))
    if (!matchMedia?.('(pointer: coarse)').matches) term.focus()

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => refit()) : null
    ro?.observe(el)

    // Pincer pour zoomer (iPhone) ; Ctrl+molette = pincer sur le trackpad du Mac.
    let pinch: { d0: number; start: number } | null = null
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) pinch = { d0: dist(e), start: Number(term.options.fontSize) || 14 }
    }
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      applyFont(pinchFont(pinch.start, pinch.d0, dist(e)), false)
    }
    const onEnd = () => {
      if (!pinch) return
      pinch = null
      saveFont(Number(term.options.fontSize) || 14)
    }
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      applyFont((Number(term.options.fontSize) || 14) + (e.deltaY < 0 ? 1 : -1))
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    el.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      el.removeEventListener('wheel', onWheel)
      ro?.disconnect()
      d1.dispose()
      d2.dispose()
      d3.dispose()
      offData()
      offStatus()
      sock.close()
      term.dispose()
      termRef.current = null
      sockRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name])

  // Le moment de la journée change : xterm relit les jetons (après que data-phase est posé).
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (termRef.current) termRef.current.options.theme = xtermTheme()
    })
    return () => cancelAnimationFrame(id)
  }, [phase])

  // iPhone : le clavier ne réduit pas 100dvh ; on suit visualViewport pour garder la barre de touches au-dessus du clavier.
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    const el = root.current
    if (!coarse || !vv || !el) return
    const f = () => {
      const top = el.getBoundingClientRect().top + window.scrollY
      el.style.height = `${Math.max(160, vv.pageTop + vv.height - top)}px`
      el.style.flex = 'none'
      refit()
    }
    f()
    vv.addEventListener('resize', f)
    vv.addEventListener('scroll', f)
    return () => {
      vv.removeEventListener('resize', f)
      vv.removeEventListener('scroll', f)
      el.style.height = ''
      el.style.flex = ''
    }
  }, [coarse])

  // La barre de touches apparaît ou disparaît : le terminal se réajuste.
  useEffect(() => refit(), [coarse, searching])

  const find = (dir: 'next' | 'prev') => {
    const s = searchRef.current
    if (!s || !query) return
    if (dir === 'next') s.findNext(query)
    else s.findPrevious(query)
  }

  return (
    <div className="termfull" data-keep-esc ref={root}>
      <div className="termbar">
        <span className="termst" role="status">
          {status === 'online' && (
            <>
              <Dot tone="ok" /> en direct
            </>
          )}
          {status === 'reconnecting' && (
            <>
              <Dot tone="warn" /> {wasOnline ? 'reconnexion…' : 'connexion…'}
            </>
          )}
          {status === 'gone' && (
            <>
              <Dot tone="idle" /> terminée
            </>
          )}
        </span>
        {searching ? (
          <form
            className="termfind"
            role="search"
            onSubmit={(e) => {
              e.preventDefault()
              find('next')
            }}
          >
            <input
              autoFocus
              aria-label="Chercher dans le terminal"
              placeholder="Chercher…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setSearching(false)
                  searchRef.current?.clearDecorations()
                  termRef.current?.focus()
                }
                if (e.key === 'Enter' && e.shiftKey) {
                  e.preventDefault()
                  find('prev')
                }
              }}
            />
            <Btn ghost type="button" aria-label="Précédent" onClick={() => find('prev')}>
              ↑
            </Btn>
            <Btn ghost type="submit" aria-label="Suivant">
              ↓
            </Btn>
          </form>
        ) : (
          <span className="termtools">
            {sending && (
              <span className={sending.error ? 'termsent acterr' : 'termsent'} role={sending.error ? 'alert' : undefined}>
                {sending.text}
              </span>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*,*/*"
              hidden
              aria-label="Fichier à envoyer"
              onChange={(e) => void sendFile(e.currentTarget.files?.[0])}
            />
            <Btn ghost aria-label="Envoyer un fichier" icon="file" disabled={sending?.busy || status !== 'online'} onClick={() => fileRef.current?.click()} />
            <Btn ghost aria-label="Chercher" icon="search" onClick={() => setSearching(true)} />
            <Btn ghost aria-label="Plus petit" onClick={() => applyFont(font - 1)}>
              A−
            </Btn>
            <Btn ghost aria-label="Plus grand" onClick={() => applyFont(font + 1)}>
              A+
            </Btn>
          </span>
        )}
      </div>
      <div className="termhost" ref={host} />
      {status === 'gone' && (
        <div className="termgone">
          <EmptyState icon="term">La session « {name} » est terminée.</EmptyState>
          <Btn icon="back" onClick={() => navigate('#/')}>
            Retour à la Maison
          </Btn>
        </div>
      )}
      {coarse && status !== 'gone' && (
        <KeyBar
          ctrl={ctrl}
          onCtrl={(on) => {
            setCtrl(on)
            termRef.current?.focus()
          }}
          onKey={(seq) => {
            sendKeys(seq)
            termRef.current?.focus()
          }}
          appCursor={() => termRef.current?.modes.applicationCursorKeysMode ?? false}
        />
      )}
    </div>
  )
}
