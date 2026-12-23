import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { setSessionStatusSlot } from '@orbite/core/session.ts'
import { setUpload, withPieces } from '../attach.ts'
import { matchCommands } from '../QuickBar.tsx'
import type { AgentInfo, Item, LiveMsg, LiveState, SessionSummary } from '../../server/types.ts'
import bloc from '../index.tsx'
import { setLiveSocket } from '../live.ts'

class FakeWS {
  static all: FakeWS[] = []
  readyState = 0
  sent: any[] = []
  onopen: ((e: any) => void) | null = null
  onmessage: ((e: { data: any }) => void) | null = null
  onclose: ((e: any) => void) | null = null
  constructor(public url: string) {
    FakeWS.all.push(this)
  }
  send(d: string) {
    this.sent.push(JSON.parse(d))
  }
  close() {
    this.readyState = 3
    this.onclose?.({})
  }
  open() {
    this.readyState = 1
    this.onopen?.({})
  }
  msg(m: LiveMsg) {
    this.onmessage?.({ data: JSON.stringify(m) })
  }
}

let link: FakeLink
beforeEach(() => {
  setLink((link = new FakeLink()))
  FakeWS.all = []
  setLiveSocket(FakeWS as any)
  location.hash = '#/'
})
afterEach(() => {
  cleanup()
  setLink(null)
  setLiveSocket(null)
})

const T = Date.parse('2026-12-20T23:56:00.000Z')
const PROMPT = {
  title: 'Bash command',
  body: ['npm test', 'Lance la suite de tests'],
  question: 'Do you want to proceed?',
  options: [
    { n: 1, label: 'Yes' },
    { n: 2, label: "Yes, and don't ask again for npm test commands in /docker/crm" },
    { n: 3, label: 'No, and tell Claude what to do differently (esc)' },
  ],
  cursor: 1,
  key: 'abc123abc123',
}
const ITEMS: Item[] = [
  { id: 'u1', kind: 'user', ts: T, text: 'Ajoute le champ téléphone au formulaire de lead.' },
  { id: 'a1', kind: 'text', ts: T + 1, text: "J'ajoute un champ **telephone**.\n\n| Indicatif | Région |\n|---|---|\n| 418 | Québec |\n\n<script>alert(1)</script>\n\n```ts\nconst x = 1\n```" },
  { id: 'r1', kind: 'tool', ts: T + 2, name: 'Read', input: { file_path: '/docker/crm/src/leads/LeadForm.tsx' }, status: 'ok' },
  { id: 'r2', kind: 'tool', ts: T + 2, name: 'Read', input: { file_path: '/docker/crm/src/leads/schema.ts' }, status: 'ok' },
  {
    id: 'e1',
    kind: 'tool',
    ts: T + 3,
    name: 'Edit',
    input: { file_path: '/docker/crm/src/leads/LeadForm.tsx' },
    status: 'ok',
    file: '/docker/crm/src/leads/LeadForm.tsx',
    patch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: ['  <Field name="nom" />', '-<Field name="courriel" />', '+<Field name="courriel" type="email" />'] }],
    added: 1,
    removed: 1,
    created: false,
  },
  { id: 'b1', kind: 'tool', ts: T + 4, name: 'Bash', input: { command: 'npm test', description: 'Lance la suite' }, status: 'pending' },
]
const META = { id: 'claude-crm', pane: '%1', cwd: '/docker/crm', branch: 'main', model: 'claude-opus-5-5', startedAt: T, journal: '/x.jsonl' }
const FILES = [{ path: '/docker/crm/src/leads/LeadForm.tsx', added: 1, removed: 1, created: false, ts: T + 3 }]

function openFull(state: LiveState = { kind: 'idle', since: T }) {
  const Full = bloc.Full!
  render(
    <>
      <span className="status" ref={setSessionStatusSlot} />
      <Full id="claude-crm" />
    </>,
  )
  const ws = FakeWS.all.at(-1)!
  act(() => {
    ws.open()
    ws.msg({ t: 'hello', meta: META, items: ITEMS, state, files: FILES })
  })
  return ws
}

describe('carte « En cours »', () => {
  const sessions: SessionSummary[] = [
    { id: 'claude', cwd: '/docker/crm', state: { kind: 'working', since: Date.now() - 14_000, secs: 14 }, lines: ['→ lit src/rapports/semaine.ts'] },
    {
      id: 'claude-crm',
      cwd: '/docker/crm',
      state: { kind: 'permission', since: Date.now() - 360_000, prompt: PROMPT, tool: { name: 'Bash', summary: 'npm test' } },
      lines: ['✓ Modifié schema.ts · +6', '? exécuter npm test'],
    },
  ]

  it('une tuile par session, celle qui attend en premier et en corail', () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() => link.emit('claude:sessions', sessions))
    const tiles = [...document.querySelectorAll<HTMLElement>('button.run')]
    expect(tiles.map((b) => b.querySelector('b')?.textContent)).toEqual(['claude-crm', 'claude'])
    expect(tiles[0].className).toContain('needs')
    expect(within(tiles[0]).getByText('Attend ta réponse : exécuter npm test ?')).toBeTruthy()
    expect(within(tiles[0]).getByText('/docker/crm · 6 min')).toBeTruthy()
    expect(tiles[1].className).not.toContain('needs')
    expect(within(tiles[1]).getByText('Réfléchit…')).toBeTruthy()
    expect(within(tiles[1]).getByText('/docker/crm · 14 s')).toBeTruthy()
    fireEvent.click(tiles[0])
    expect(location.hash).toBe('#/s/claude/claude-crm')
  })

  it('supprimer se fait depuis la tuile, après confirmation, sans ouvrir la session', async () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() => link.emit('claude:sessions', sessions))
    const zone = within(screen.getByRole('group', { name: 'Session claude-crm' }))
    fireEvent.click(zone.getByRole('button', { name: 'Supprimer' }))
    expect(link.acts).toEqual([])
    await act(async () => fireEvent.click(zone.getByRole('button', { name: 'Oui' })))
    expect(link.acts).toEqual([{ topic: 'projets', action: 'supprimer', data: { session: 'claude-crm' } }])
    expect(location.hash).toBe('#/')
  })

  it('pas de bouton Supprimer dans la conversation', () => {
    openFull()
    expect(screen.getByRole('toolbar', { name: 'Réglages rapides' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Supprimer' })).toBeNull()
  })

  it('sans session : un message calme', () => {
    const Card = bloc.Card!
    render(<Card />)
    act(() => link.emit('claude:sessions', []))
    expect(screen.getByText('Aucune session Claude en cours.')).toBeTruthy()
  })
})

describe('colonne « Session »', () => {
  it('se cache, reste cachée à la prochaine ouverture, et revient', () => {
    localStorage.removeItem('orbite:claude:infos')
    openFull()
    expect(document.querySelector('.sinfo')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cacher les infos' }))
    expect(document.querySelector('.sinfo')).toBeNull()
    cleanup()
    openFull()
    expect(document.querySelector('.sinfo')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Voir les infos' }))
    expect(document.querySelector('.sinfo')).toBeTruthy()
  })
})

describe('où regarder dans la conversation', () => {
  const say = (id: string, text: string): Item => ({ id, kind: 'text', ts: T + 9, text })
  const show = (state: LiveState, items: Item[]) => {
    const ws = openFull(state)
    act(() => ws.msg({ t: 'hello', meta: META, items, state, files: FILES }))
  }

  it('fini : seule la dernière réponse est en évidence, le travail est replié', () => {
    show({ kind: 'idle', since: T }, [...ITEMS, say('fin', 'Voilà, c’est en ligne.')])
    const a = document.querySelectorAll('.cl-answer')
    expect(a).toHaveLength(1)
    expect(a[0].textContent).toContain('c’est en ligne')
    const d = document.querySelector<HTMLDetailsElement>('.cl-steps')!
    expect(d.open).toBe(false)
    expect(d.querySelector('summary')!.textContent).toBe('4 étapes · 1 fichier modifié')
  })

  it('au travail : les étapes en cours sont ouvertes, aucune réponse finale encore', () => {
    show({ kind: 'working', since: T, secs: 3 }, ITEMS)
    expect(document.querySelector<HTMLDetailsElement>('.cl-steps')!.open).toBe(true)
    expect(document.querySelector('.cl-answer')).toBeNull()
  })
})

describe('session pleine page', () => {
  it('se branche sur /b/claude/live/<session> et met la conversation en page', () => {
    const ws = openFull()
    expect(ws.url).toMatch(/\/b\/claude\/live\/claude-crm$/)
    expect(screen.getByText('Ajoute le champ téléphone au formulaire de lead.')).toBeTruthy()
    expect(screen.getByRole('table')).toBeTruthy()
    expect(document.querySelector('script')).toBeNull()
    expect(document.querySelector('.cl-code .hljs-keyword')?.textContent).toBe('const')
    expect(screen.getByText('Lu src/leads/LeadForm.tsx, src/leads/schema.ts')).toBeTruthy()
    const diff = document.querySelector('.diff')!
    expect(diff.querySelector('.file')!.textContent).toBe('src/leads/LeadForm.tsx')
    expect([...diff.querySelectorAll('pre span')].map((s) => s.className)).toEqual(['c', 'r', 'a'])
    expect(screen.getByText('$ npm test')).toBeTruthy()
    // colonne d'infos
    expect(screen.getByText('opus-5-5')).toBeTruthy()
    expect(screen.getByText('main')).toBeTruthy()
  })

  it('permission : Approuver (corail), Toujours pour npm test, Refuser, avec l’empreinte de la demande', async () => {
    openFull({ kind: 'permission', since: T, prompt: PROMPT, tool: { name: 'Bash', summary: 'npm test' } })
    const ask = screen.getByRole('group', { name: 'Claude attend ta permission' })
    expect(within(ask).getByText('Lancer cette commande ?')).toBeTruthy()
    expect(within(ask).getByText('npm test').tagName).toBe('CODE')
    const approve = within(ask).getByRole('button', { name: 'Approuver' })
    expect(approve.className).toContain('primary')
    expect(within(ask).getByRole('button', { name: 'Toujours pour npm test' }).className).not.toContain('primary')
    await act(async () => fireEvent.click(approve))
    await act(async () => fireEvent.click(within(ask).getByRole('button', { name: 'Refuser' })))
    expect(link.acts).toEqual([
      { topic: 'claude', action: 'answer', data: { session: 'claude-crm', choice: 'yes', key: 'abc123abc123' } },
      { topic: 'claude', action: 'answer', data: { session: 'claude-crm', choice: 'no', key: 'abc123abc123' } },
    ])
    // Pendant la demande, on n'écrit pas à Claude.
    expect((screen.getByLabelText('Message à Claude') as HTMLTextAreaElement).disabled).toBe(true)
    expect(document.querySelector('.pill')!.className).toBe('pill')
  })

  it('Claude réfléchit : bateau, durée, étape, texte en cours ; Interrompre et Échap', async () => {
    const ws = openFull()
    act(() => ws.msg({ t: 'state', state: { kind: 'working', since: T, verb: 'Pondering…', secs: 14, tool: { name: 'Bash', summary: 'npm test' }, live: ['⏺ Je lance les tests.'] } }))
    const think = document.querySelector('.think')!
    expect(think.textContent).toContain('Claude réfléchit… 14 s')
    expect(think.textContent).toContain('Pondering… · npm test')
    expect(think.querySelector('canvas')).toBeTruthy()
    expect(document.querySelector('.ask')).toBeNull()
    expect(document.querySelector('.cl-live')!.textContent).toBe('⏺ Je lance les tests.')
    expect(document.querySelector('.pill')!.className).toBe('pill calm')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Interrompre/ })))
    await act(async () => fireEvent.keyDown(document.body, { key: 'Escape' }))
    expect(link.acts).toEqual([
      { topic: 'claude', action: 'interrupt', data: { session: 'claude-crm' } },
      { topic: 'claude', action: 'interrupt', data: { session: 'claude-crm' } },
    ])
  })

  it('Écris à Claude : Entrée envoie, Maj+Entrée va à la ligne', async () => {
    openFull()
    const box = screen.getByLabelText('Message à Claude') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'Lance les tests' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(link.acts).toEqual([])
    await act(async () => fireEvent.keyDown(box, { key: 'Enter' }))
    expect(link.acts).toEqual([{ topic: 'claude', action: 'send', data: { session: 'claude-crm', text: 'Lance les tests' } }])
    expect(box.value).toBe('')
  })

  it('Claude travaille : le choix du moment, et il est retenu', async () => {
    localStorage.clear()
    const ws = openFull()
    expect(screen.queryByRole('group', { name: 'Quand envoyer le message' })).toBeNull()
    act(() => ws.msg({ t: 'state', state: { kind: 'working', since: T } }))
    const box = screen.getByLabelText('Message à Claude')
    const ecris = async (value: string) => {
      fireEvent.change(box, { target: { value } })
      await act(async () => fireEvent.keyDown(box, { key: 'Enter' }))
    }
    await ecris('en direct')
    fireEvent.click(screen.getByRole('button', { name: 'Quand il a fini' }))
    await ecris('après')
    expect(link.acts.map((a: any) => a.data)).toEqual([
      { session: 'claude-crm', text: 'en direct' },
      { session: 'claude-crm', text: 'après', quand: 'fini' },
    ])
    expect(localStorage.getItem('orbite:claude:quand')).toBe('fini')
    // Au repos, le message part normalement, quel que soit le choix.
    act(() => ws.msg({ t: 'state', state: { kind: 'idle', since: T } }))
    await ecris('salut')
    expect((link.acts.at(-1) as any).data).toEqual({ session: 'claude-crm', text: 'salut' })
    localStorage.clear()
  })

  it('messages en attente : visibles, à envoyer, modifier ou retirer', async () => {
    const ws = openFull({ kind: 'working', since: T })
    act(() => ws.msg({ t: 'attente', attente: [{ id: 'f1', text: 'déjà chez Claude', ts: T, ou: 'file' }, { id: 'g1', text: 'pour après', ts: T, ou: 'fini' }] }))
    const zone = within(screen.getByRole('region', { name: 'Messages en attente' }))
    expect(zone.getByText('Envoyé, Claude le lira à sa prochaine étape')).toBeTruthy()
    expect(zone.getByText('Partira quand Claude aura fini')).toBeTruthy()
    await act(async () => fireEvent.click(zone.getByRole('button', { name: 'Envoyer maintenant' })))
    await act(async () => fireEvent.click(zone.getByRole('button', { name: 'Modifier ce message' })))
    expect(link.acts.map((a: any) => [a.action, a.data.id, a.data.faire])).toEqual([['attente', 'g1', 'maintenant'], ['attente', 'g1', 'retirer']])
    expect((screen.getByLabelText('Message à Claude') as HTMLTextAreaElement).value).toBe('pour après')
    act(() => ws.msg({ t: 'attente', attente: [] }))
    expect(screen.queryByRole('region', { name: 'Messages en attente' })).toBeNull()
  })

  it('les ajouts du journal arrivent en direct (un outil se met à jour)', () => {
    const ws = openFull()
    act(() => ws.msg({ t: 'items', items: [{ ...(ITEMS[5] as any), status: 'ok', output: '41 passed', byUser: true }, { id: 'a9', kind: 'text', ts: T + 9, text: 'Les **41** tests passent.' }] }))
    expect(screen.getByText('approuvé par toi')).toBeTruthy()
    expect(screen.getByText('sortie · 1 ligne')).toBeTruthy()
    expect(screen.getByText('41').tagName).toBe('STRONG')
  })

  it('terminal brut : demande l’écran, l’affiche, envoie des touches permises', async () => {
    const ws = openFull()
    fireEvent.click(screen.getByRole('tab', { name: /Terminal/ }))
    expect(ws.sent).toContainEqual({ t: 'mode', term: true })
    act(() => ws.msg({ t: 'screen', text: '❯ bonjour' }))
    expect(screen.getByLabelText('Écran de la session').textContent).toBe('❯ bonjour')
    expect(screen.getByLabelText('Écran de la session').hasAttribute('data-keep-esc')).toBe(true)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Maj+Tab (change de mode)' })))
    expect(link.acts).toEqual([{ topic: 'claude', action: 'keys', data: { session: 'claude-crm', keys: ['BTab'] } }])
    fireEvent.click(screen.getByRole('tab', { name: /Conversation/ }))
    expect(ws.sent).toContainEqual({ t: 'mode', term: false })
  })

  it('aperçu : s’ouvre tout seul quand Claude crée une page HTML, dans un iframe sandboxé', () => {
    const ws = openFull()
    expect(document.querySelector('.cl-preview')).toBeNull()
    act(() => ws.msg({ t: 'files', files: [{ path: '/docker/crm/rapport.html', added: 2, removed: 0, created: true, ts: T + 20 }, ...FILES] }))
    const frame = document.querySelector('.cl-preview iframe') as HTMLIFrameElement
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame.getAttribute('src')).toBe(`/api/b/claude/file?session=claude-crm&path=${encodeURIComponent('/docker/crm/rapport.html')}&v=${T + 20}`)
    fireEvent.click(screen.getByRole('button', { name: 'Fermer l’aperçu' }))
    expect(document.querySelector('.cl-preview')).toBeNull()
    // Onglet Fichiers : le compte et la liste.
    fireEvent.click(screen.getByRole('tab', { name: /Fichiers/ }))
    expect(screen.getByRole('tab', { name: /Fichiers/ }).textContent).toContain('2')
    fireEvent.click(within(document.querySelector('.cl-files') as HTMLElement).getByText('rapport.html'))
    expect(document.querySelector('.cl-preview iframe')).toBeTruthy()
  })

  it('session absente, puis reconnexion après une coupure', () => {
    vi.useFakeTimers()
    try {
      const ws = openFull()
      act(() => ws.msg({ t: 'absent' }))
      expect(screen.getByText("Cette session Claude n'est pas ouverte en ce moment.")).toBeTruthy()
      act(() => ws.close())
      expect(FakeWS.all).toHaveLength(1)
      act(() => vi.advanceTimersByTime(600))
      expect(FakeWS.all).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('socket à moitié ouvert (iPhone qui dort) : ping au réveil, sans réponse → reconnexion…, puis rebranché', () => {
    vi.useFakeTimers()
    try {
      const ws = openFull({ kind: 'working', since: T, verb: 'Pondering…', secs: 3 })
      act(() => document.dispatchEvent(new Event('visibilitychange')))
      expect(ws.sent).toContainEqual({ t: 'ping' })
      act(() => vi.advanceTimersByTime(3_900))
      expect(screen.queryByText('reconnexion…')).toBeNull()
      act(() => vi.advanceTimersByTime(200))
      expect(screen.getByText('reconnexion…')).toBeTruthy()
      act(() => vi.advanceTimersByTime(600))
      expect(FakeWS.all).toHaveLength(2)
      const back = FakeWS.all[1]
      act(() => {
        back.open()
        back.msg({ t: 'hello', meta: META, items: ITEMS, state: { kind: 'idle', since: T }, files: FILES })
      })
      expect(screen.queryByText('reconnexion…')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ping toutes les 20 s ; un pong garde le socket, le silence le ferme', () => {
    vi.useFakeTimers()
    try {
      const ws = openFull()
      act(() => vi.advanceTimersByTime(20_000))
      expect(ws.sent.filter((m) => m.t === 'ping')).toHaveLength(1)
      act(() => ws.msg({ t: 'pong' } as LiveMsg))
      act(() => vi.advanceTimersByTime(20_000))
      expect(ws.sent.filter((m) => m.t === 'ping')).toHaveLength(2)
      expect(FakeWS.all).toHaveLength(1)
      act(() => vi.advanceTimersByTime(10_100))
      expect(screen.getByText('reconnexion…')).toBeTruthy()
      act(() => vi.advanceTimersByTime(600))
      expect(FakeWS.all).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('commandes ⌘K', () => {
  it('ouvre la session qui attend', () => {
    link.emit('claude:sessions', [
      { id: 'claude', cwd: '/x', state: { kind: 'idle', since: 0 }, lines: [] },
      { id: 'claude-crm', cwd: '/x', state: { kind: 'permission', since: 0, prompt: PROMPT }, lines: [] },
    ])
    bloc.commands![0].run()
    expect(location.hash).toBe('#/s/claude/claude-crm')
    expect(bloc.commands![1].run()).toBe('claude : au repos · claude-crm : attend ta réponse : exécuter npm test ?')
  })

  it('« Ouvrir <session> » pour chaque session, celle qui attend en premier', () => {
    link.emit('claude:sessions', [
      { id: 'claude', cwd: '/x', state: { kind: 'idle', since: 0 }, lines: [] },
      { id: 'claude-crm', cwd: '/x', state: { kind: 'permission', since: 0, prompt: PROMPT }, lines: [] },
    ])
    const cmds = bloc.dynamicCommands!()
    expect(cmds.map((c) => c.label)).toEqual(['Ouvrir claude-crm', 'Ouvrir claude'])
    expect(cmds[0].hint).toBe('Claude · attend ta réponse : exécuter npm test ?')
    cmds[1].run()
    expect(location.hash).toBe('#/s/claude/claude')
  })
})

describe('boutons, commandes et pièces jointes', () => {
  const menu = {
    body: ['Quels fruits ?'],
    options: [{ label: 'Pomme', checked: true }, { label: 'Type something else', checked: false, free: true }, { label: 'Next' }],
    cursor: 0,
    hints: [{ key: 'Up', does: 'navigate' }, { key: 'Enter', does: 'confirm' }, { key: 'Escape', does: 'cancel' }],
    key: 'k1',
  }
  it('une question à choix devient des boutons, avec réponse libre et Annuler', () => {
    openFull({ kind: 'menu', since: T, menu })
    expect(screen.getByRole('button', { name: /Pomme/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Suivant' })).toBeTruthy()
    expect(screen.getByLabelText('Autre réponse')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull()
    expect((screen.getByLabelText('Message à Claude') as HTMLTextAreaElement).disabled).toBe(true)
  })
  it('déposer une photo l’envoie, et son chemin part avec le message', async () => {
    setUpload(async () => '/envois/plan.jpg')
    openFull()
    const ev = new Event('drop', { bubbles: true, cancelable: true })
    Object.assign(ev, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'plan.jpg')] } })
    await act(async () => void document.dispatchEvent(ev))
    expect(screen.getByLabelText('Retirer plan.jpg')).toBeTruthy()
    expect((screen.getByLabelText('Envoyer') as HTMLButtonElement).disabled).toBe(false)
    expect(withPieces('Regarde', [{ id: 1, name: 'a', pct: 100, path: '/envois/plan.jpg' }])).toBe('Regarde\n\nFichier joint :\n/envois/plan.jpg')
    setUpload(null)
  })
  it('« / » propose les commandes', () => {
    const l = [{ name: 'model', desc: '' }, { name: 'sales:mode-x', desc: '' }, { name: 'autre', desc: '' }]
    expect(matchCommands(l, '/mod').map((c) => c.name)).toEqual(['model', 'sales:mode-x'])
    expect(matchCommands(l, 'mod')).toEqual([])
  })
})

describe('nouvelle version de Claude Code', () => {
  it('propose de redémarrer seulement quand une version plus récente est prête', () => {
    const ws = openFull()
    expect(screen.queryByText('Redémarrer')).toBeNull()
    act(() => ws.msg({ t: 'meta', meta: { ...META, version: '2.1.353', update: '2.1.354' } }))
    expect(screen.getByText('Redémarrer')).toBeTruthy()
    expect(screen.getByText(/Claude Code 2\.1\.354 est prêt/)).toBeTruthy()
  })
})

describe('fichiers du serveur', () => {
  it('un fichier donné par un autre bloc attend dans le message, sans doublon ni envoi', async () => {
    const { donner } = await import('@orbite/core')
    const { usePieces, withPieces } = await import('../attach.ts')
    donner('don', [{ nom: 'a.pdf', path: '/mnt/nas/a.pdf' }])
    let texte = ''
    function Boite() {
      texte = withPieces('Regarde', usePieces('don').pieces)
      return null
    }
    render(<Boite />)
    expect(texte).toBe('Regarde\n\nFichier joint :\n/mnt/nas/a.pdf')
    act(() => donner('don', [{ nom: 'a.pdf', path: '/mnt/nas/a.pdf' }]))
    expect(texte).toBe('Regarde\n\nFichier joint :\n/mnt/nas/a.pdf')
  })
})

describe('notes à côté de la conversation', () => {
  it('le bouton n’est là que si le bloc notes est allumé ; la conversation reste affichée', async () => {
    const { offrirOutils } = await import('@orbite/core')
    offrirOutils({ NotesProjet: ({ session }) => <p>notes de {session}</p> })
    openFull()
    expect(screen.queryByRole('button', { name: 'Notes' })).toBeNull()
    act(() => link.emit('notes:liste', []))
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
    expect(screen.getByText('notes de claude-crm')).toBeTruthy()
    expect(screen.getByText(/Ajoute le champ téléphone/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fermer les notes' }))
    expect(screen.queryByText('notes de claude-crm')).toBeNull()
  })
})

describe('sous-agents', () => {
  const A: AgentInfo = { id: 'a1', tool: 'ag1', desc: 'Serveur bibliothèque', state: 'working', startedAt: Date.now() - 120_000, at: Date.now(), doing: '→ npm test' }
  const outil: Item = { id: 'ag1', kind: 'tool', ts: T + 9, name: 'Agent', input: { description: 'Serveur bibliothèque' }, status: 'ok' }

  it('Claude au repos : l’encadré montre l’agent au travail ; un toucher ouvre sa conversation en direct', () => {
    const ws = openFull()
    expect(screen.queryByLabelText('Sous-agents au travail')).toBeNull()
    act(() => {
      ws.msg({ t: 'items', items: [outil] })
      ws.msg({ t: 'agents', agents: [A] })
    })
    const box = screen.getByLabelText('Sous-agents au travail')
    expect(within(box).getByText('1 sous-agent au travail')).toBeTruthy()
    expect(within(box).getByText('→ npm test')).toBeTruthy()
    expect(within(box).getByText('2 min')).toBeTruthy()
    expect(document.querySelector('.status')!.textContent).toBe('1 sous-agent au travail')

    fireEvent.click(within(box).getByRole('button'))
    expect(ws.sent.at(-1)).toEqual({ t: 'agent', id: 'a1' })
    act(() => ws.msg({ t: 'agent', id: 'a1', all: true, items: [{ id: 'p', kind: 'user', ts: T, text: 'Fais la partie A.' }, { id: 'x', kind: 'text', ts: T, text: 'Je commence.' }] }))
    act(() => ws.msg({ t: 'agent', id: 'a1', items: [{ id: 'y', kind: 'text', ts: T, text: 'La suite.' }] }))
    const p = screen.getByLabelText('Sous-agent : Serveur bibliothèque')
    for (const x of ['Ce que Claude lui a demandé', 'Je commence.', 'La suite.']) expect(within(p).getByText(x)).toBeTruthy()

    act(() => ws.msg({ t: 'agents', agents: [{ ...A, state: 'done', doing: undefined }] }))
    expect(screen.queryByLabelText('Sous-agents au travail')).toBeNull()
    fireEvent.click(within(p).getByLabelText('Fermer le sous-agent'))
    expect(ws.sent.at(-1)).toEqual({ t: 'agent', id: null })
    expect(screen.queryByLabelText('Sous-agent : Serveur bibliothèque')).toBeNull()
  })
})
