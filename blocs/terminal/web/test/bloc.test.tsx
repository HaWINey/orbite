import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import bloc from '../index.tsx'
import { KeyBar } from '../KeyBar.tsx'
import { applyCtrl, arrowSeq, ctrlCode, pinchFont } from '../keys.ts'
import { shortPath, statusLine, type TermSession } from '../sessions.tsx'
import { shellQuote, uploadToTerminal } from '../upload.ts'
import { xtermTheme } from '../theme.ts'

const Card = bloc.Card!
let link: FakeLink
beforeEach(() => {
  link = new FakeLink()
  setLink(link)
  location.hash = '#/'
})
afterEach(() => {
  cleanup()
  setLink(null)
})

const s = (o: Partial<TermSession>): TermSession => ({
  name: 'x',
  windows: 1,
  attached: 0,
  createdAt: Date.now() - 2 * 3600_000 - 4 * 60_000,
  command: 'bash',
  path: '/home/alex',
  idle: true,
  tail: [],
  orbite: false,
  hidden: false,
  ...o,
})

describe('bloc terminal (web) : déclaration', () => {
  it('va dans « En cours », s’ouvre en #/s/term/<nom>, onglet Sessions sur téléphone', () => {
    expect(bloc).toMatchObject({ name: 'terminal', place: 'encours', sessionKind: 'term', tab: { label: 'Sessions', icon: 'term' } })
    expect(bloc.commands?.map((c) => c.label)).toEqual(['Nouveau Claude', 'Nouveau terminal'])
  })

  it('⌘K : « Ouvrir <nom> » pour chaque session tmux, sauf celles de Claude, relu à chaque fois', () => {
    expect(bloc.dynamicCommands!()).toEqual([])
    link.emit('terminal:sessions', [s({ name: 'crm-dev', path: '/home/alex/crm' }), s({ name: 'claude-crm' })])
    link.emit('claude:sessions', [{ id: 'claude-crm', cwd: '/docker/crm', state: { kind: 'idle', since: 0 }, lines: [] }])
    const cmds = bloc.dynamicCommands!()
    expect(cmds.map((c) => [c.label, c.hint])).toEqual([['Ouvrir crm-dev', 'terminal · Prêt · ~/crm']])
    cmds[0].run()
    expect(location.hash).toBe('#/s/term/crm-dev')
  })
})

describe('carte « En cours »', () => {
  it('une tuile par session : nom, commande en cours, dossier, dernières lignes ; les masquées n’y sont pas', () => {
    render(<Card />)
    expect(link.subscribed.has('terminal:sessions')).toBe(true)
    act(() =>
      link.emit('terminal:sessions', [
        s({ name: 'crm-dev', command: 'node', idle: false, path: '/home/alex/crm', tail: ['GET /leads 200 18ms', 'POST /leads 201 41ms'] }),
        s({ name: 'serveur' }),
        s({ name: 'claude', hidden: true }),
      ]),
    )
    expect(screen.getByText('crm-dev')).toBeTruthy()
    expect(screen.getByText('node · ~/crm')).toBeTruthy()
    expect(screen.getByText('Prêt · ~')).toBeTruthy()
    expect(screen.getByText('POST /leads 201 41ms').className).toBe('hi')
    expect(screen.getAllByText('2 h 04')).toHaveLength(2)
    expect(screen.queryByText('claude')).toBeNull()
  })

  it('une session où tourne Claude (claude:sessions) n’a pas de tuile terminal en double', () => {
    render(<Card />)
    act(() => {
      link.emit('terminal:sessions', [s({ name: 'claude-crm' }), s({ name: 'serveur' })])
      link.emit('claude:sessions', [{ id: 'claude-crm' }])
    })
    expect(screen.queryByText('claude-crm')).toBeNull()
    expect(screen.getByText('serveur')).toBeTruthy()
  })

  it('toutes les sessions sont à Claude : ne dit pas « aucune session tmux »', () => {
    render(<Card />)
    act(() => {
      link.emit('terminal:sessions', [s({ name: 'claude' }), s({ name: 'claude-crm' })])
      link.emit('claude:sessions', [{ id: 'claude' }, { id: 'claude-crm' }])
    })
    expect(screen.queryByText("Aucune session tmux pour l'instant.")).toBeNull()
    expect(screen.queryByText('Aucun autre terminal ouvert.')).toBeNull()
  })

  it('un toucher ouvre la session en plein écran', () => {
    render(<Card />)
    act(() => link.emit('terminal:sessions', [s({ name: 'crm dev' })]))
    fireEvent.click(screen.getByText('crm dev'))
    expect(location.hash).toBe('#/s/term/crm%20dev')
  })

  it('« Terminal » : nom, dossier, puis create, et la session s’ouvre', async () => {
    render(<Card />)
    act(() => link.emit('terminal:sessions', []))
    expect(screen.getByText("Aucune session tmux pour l'instant.")).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Mon projet' } })
    fireEvent.change(screen.getByLabelText('Dossier'), { target: { value: '/docker/crm' } })
    link.respond = () => ({ name: 'Mon-projet' })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' })))
    expect(link.acts).toEqual([{ topic: 'terminal', action: 'create', data: { name: 'Mon projet', cwd: '/docker/crm' } }])
    expect(location.hash).toBe('#/s/term/Mon-projet')
  })

  it('« Nouveau Claude » : le dossier suffit, create avec claude: true, et la session s’ouvre', async () => {
    render(<Card />)
    fireEvent.click(screen.getByRole('button', { name: 'Nouveau Claude' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Dossier'))
    fireEvent.change(screen.getByLabelText('Dossier'), { target: { value: '/docker/crm' } })
    link.respond = () => ({ name: 'claude-crm' })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Lancer Claude' })))
    expect(link.acts).toEqual([{ topic: 'terminal', action: 'create', data: { name: '', cwd: '/docker/crm', claude: true } }])
    expect(location.hash).toBe('#/s/term/claude-crm')
  })

  it('montre l’erreur du serveur telle quelle', async () => {
    render(<Card />)
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: ';;' } })
    link.respond = () => {
      throw new Error('Nom invalide')
    }
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' })))
    expect(screen.getByRole('alert').textContent).toBe('Nom invalide')
    expect(location.hash).toBe('#/')
  })
})

describe('onglet Sessions (Full sans id)', () => {
  it('liste toutes les sessions ; fermer demande une confirmation dans la page, seulement pour celles d’Orbite', async () => {
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => link.emit('terminal:sessions', [s({ name: 'claude', hidden: true }), s({ name: 'jetable', orbite: true })]))
    expect(screen.getByText('claude')).toBeTruthy()
    const fermer = screen.getAllByRole('button', { name: 'Fermer' })
    expect(fermer).toHaveLength(1)
    fireEvent.click(fermer[0])
    expect(link.acts).toEqual([])
    expect(document.activeElement?.textContent).toBe('Annuler')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Fermer' })))
    expect(link.acts).toEqual([{ topic: 'terminal', action: 'kill', data: { name: 'jetable' } }])
  })

  it('les sessions Claude s’ouvrent en conversation (#/s/claude/…), celle qui attend en premier et en corail', () => {
    const Full = bloc.Full!
    render(<Full id="" />)
    act(() => {
      link.emit('terminal:sessions', [s({ name: 'claude', hidden: true }), s({ name: 'claude-crm' }), s({ name: 'crm-dev', path: '/home/alex/crm' })])
      link.emit('claude:sessions', [
        { id: 'claude', cwd: '/docker/crm', state: { kind: 'working', since: 0 }, lines: [] },
        { id: 'claude-crm', cwd: '/docker/crm', state: { kind: 'permission', since: 0 }, lines: [] },
      ])
    })
    const rows = Array.from(document.querySelectorAll('.termlist .row')) as HTMLElement[]
    expect(rows.map((r) => r.querySelector('b')!.textContent)).toEqual(['claude-crm', 'claude', 'crm-dev'])
    expect(rows[0].classList.contains('flag')).toBe(true)
    expect(rows[0].querySelector('.dot.flag')).toBeTruthy()
    expect(rows[0].textContent).toContain('Attend ta réponse')
    expect(rows[1].classList.contains('flag')).toBe(false)
    expect(rows[1].textContent).toContain('Réfléchit…')
    expect(rows[2].textContent).toContain('Prêt · ~/crm')
    fireEvent.click(rows[0])
    expect(location.hash).toBe('#/s/claude/claude-crm')
    fireEvent.click(rows[2])
    expect(location.hash).toBe('#/s/term/crm-dev')
  })

  it('la commande de la palette ouvre l’onglet avec le formulaire', () => {
    act(() => void bloc.commands![0].run())
    expect(location.hash).toBe('#/t/terminal')
    const Full = bloc.Full!
    render(<Full id="" />)
    expect(screen.getByRole('form', { name: 'Nouveau Claude' })).toBeTruthy()
  })
})

describe('touches', () => {
  it('ctrl collant : la prochaine lettre devient un code de contrôle, puis ctrl se relâche', () => {
    expect(ctrlCode('c')).toBe('\x03')
    expect(ctrlCode('A')).toBe('\x01')
    expect(ctrlCode('[')).toBe('\x1b')
    expect(ctrlCode('é')).toBeNull()
    expect(applyCtrl('d', true)).toEqual({ data: '\x04', armed: false })
    expect(applyCtrl('d', false)).toEqual({ data: 'd', armed: false })
    expect(applyCtrl('\x1b[A', true)).toEqual({ data: '\x1b[A', armed: false })
  })

  it('flèches normales ou en mode application (vim, less)', () => {
    expect(arrowSeq('A')).toBe('\x1b[A')
    expect(arrowSeq('D', true)).toBe('\x1bOD')
  })

  it('pincer : de 10 à 22 px', () => {
    expect(pinchFont(14, 100, 200)).toBe(22)
    expect(pinchFont(14, 100, 10)).toBe(10)
    expect(pinchFont(14, 100, 115)).toBe(16)
  })

  it('la barre envoie les séquences et ne vole jamais le focus', () => {
    const keys: string[] = []
    let ctrl = false
    const { rerender } = render(<KeyBar ctrl={ctrl} onCtrl={(b) => (ctrl = b)} onKey={(k) => keys.push(k)} />)
    for (const name of ['Échap', 'Tabulation', 'Flèche haut', 'Flèche bas', 'Flèche gauche', 'Flèche droite', 'Interrompre (Ctrl+C)', 'Tilde']) {
      fireEvent.click(screen.getByRole('button', { name }))
    }
    expect(keys).toEqual(['\x1b', '\t', '\x1b[A', '\x1b[B', '\x1b[D', '\x1b[C', '\x03', '~'])
    fireEvent.click(screen.getByRole('button', { name: 'Contrôle (la prochaine lettre)' }))
    expect(ctrl).toBe(true)
    rerender(<KeyBar ctrl={ctrl} onCtrl={(b) => (ctrl = b)} onKey={(k) => keys.push(k)} />)
    expect(screen.getByRole('button', { name: 'Contrôle (la prochaine lettre)' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('button').every((b) => b.tabIndex === -1)).toBe(true)
  })
})

describe('thème du terminal', () => {
  it('ne lit que des jetons : fond --panel, texte --ink, curseur --flag', () => {
    const asked: string[] = []
    const theme = xtermTheme((t) => (asked.push(t), `[${t}]`))
    expect(theme).toMatchObject({ background: '[--panel]', foreground: '[--ink]', cursor: '[--flag]', red: '[--fault]' })
    expect(asked.every((t) => t.startsWith('--'))).toBe(true)
    // le corail ne sert qu'au curseur
    expect(Object.entries(theme).filter(([, v]) => v === '[--flag]').map(([k]) => k)).toEqual(['cursor'])
  })
})

describe('vue plein écran (xterm simulé)', () => {
  it('se monte avec data-keep-esc et ouvre le WebSocket du terminal', async () => {
    const opened: string[] = []
    const OrigWS = globalThis.WebSocket
    globalThis.WebSocket = class {
      readyState = 0
      binaryType = 'blob'
      onopen = null
      onclose = null
      onmessage = null
      onerror = null
      constructor(url: string) {
        opened.push(url)
      }
      send() {}
      close() {}
    } as unknown as typeof WebSocket
    try {
      vi.resetModules()
      vi.doMock('@xterm/xterm', () => ({ Terminal: FakeTerminal }))
      vi.doMock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
      vi.doMock('@xterm/addon-search', () => ({ SearchAddon: class { findNext() {} findPrevious() {} clearDecorations() {} } }))
      vi.doMock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }))
      vi.doMock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss() {} dispose() {} } }))
      const { TerminalView } = await import('../TerminalView.tsx')
      const { container } = render(<TerminalView name="crm-dev" />)
      expect(container.querySelector('[data-keep-esc]')).toBeTruthy()
      expect(opened[0]).toMatch(/\/b\/terminal\/term\/crm-dev\?cols=80&rows=24$/)
      expect(screen.getByRole('status').textContent).toContain('connexion')
      expect(screen.getByRole('button', { name: 'Envoyer un fichier' })).toBeTruthy()
      expect((screen.getByLabelText('Fichier à envoyer') as HTMLInputElement).type).toBe('file')
    } finally {
      globalThis.WebSocket = OrigWS
      vi.doUnmock('@xterm/xterm')
      vi.resetModules()
    }
  })
})

class FakeTerminal {
  cols = 80
  rows = 24
  options: Record<string, unknown>
  modes = { applicationCursorKeysMode: false }
  constructor(o: Record<string, unknown>) {
    this.options = { ...o }
  }
  loadAddon() {}
  open() {}
  focus() {}
  write() {}
  dispose() {}
  onData() {
    return { dispose() {} }
  }
  onBinary() {
    return { dispose() {} }
  }
  onResize() {
    return { dispose() {} }
  }
}

describe('envoyer un fichier ou une photo', () => {
  it('poste le fichier brut à la route du bloc et renvoie le chemin', async () => {
    const calls: Array<[string, RequestInit]> = []
    const f = (async (url: string, init: RequestInit) => {
      calls.push([url, init])
      return new Response(JSON.stringify({ path: '/home/alex/crm/IMG 1.jpg' }), { status: 200 })
    }) as unknown as typeof fetch
    const file = new File([new Uint8Array([1, 2, 3])], 'IMG 1.jpg', { type: 'image/jpeg' })
    expect(await uploadToTerminal('crm-dev', file, f)).toBe('/home/alex/crm/IMG 1.jpg')
    expect(calls[0][0]).toBe('/api/b/terminal/upload?session=crm-dev&name=IMG+1.jpg')
    expect(calls[0][1]).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file })
  })

  it('l’erreur du serveur remonte telle quelle ; 413 → trop gros', async () => {
    const say = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
    const file = new File(['x'], 'a.txt')
    await expect(uploadToTerminal('x', file, say(404, { error: 'Session introuvable' }))).rejects.toThrow('Session introuvable')
    await expect(uploadToTerminal('x', file, say(413, {}))).rejects.toThrow('Fichier trop gros.')
  })

  it('le chemin collé est sûr pour le shell', () => {
    expect(shellQuote('/home/alex/crm/photo.jpg')).toBe('/home/alex/crm/photo.jpg')
    expect(shellQuote('/home/alex/IMG 1.jpg')).toBe("'/home/alex/IMG 1.jpg'")
    expect(shellQuote("/tmp/l'été;rm -rf.txt")).toBe("'/tmp/l'\\''été;rm -rf.txt'")
  })
})

describe('petits textes', () => {
  it('raccourcit le dossier personnel', () => {
    expect(shortPath('/home/alex')).toBe('~')
    expect(shortPath('/home/alex/crm')).toBe('~/crm')
    expect(shortPath('/docker/crm')).toBe('/docker/crm')
    expect(statusLine(s({ command: 'vim', idle: false, path: '/etc' }))).toBe('vim · /etc')
  })
})
