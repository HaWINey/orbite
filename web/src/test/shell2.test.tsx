import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineBloc, type WebBloc } from '../core/blocs.ts'
import { SessionStatus, useSessionTitle } from '../core/session.ts'
import { setLink } from '../core/runtime.ts'
import { FakeLink } from '../core/testing.ts'
import type { AToiEntry, BlocStatus } from '../core/types.ts'
import { formatHour } from '../core/time.ts'
import { Row, Meter, Tide } from '../core/ui.tsx'
import { App } from '../shell/App.tsx'

let link: FakeLink
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  link = new FakeLink()
  setLink(link)
  localStorage.clear()
  location.hash = '#/'
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  setLink(null)
})

const status = (name: string): BlocStatus => ({ name, title: name, icon: 'spark', status: 'ok', server: true })
const go = async (hash: string) =>
  act(async () => {
    location.hash = hash
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })

function NoteFull({ id }: { id: string }) {
  useSessionTitle(id === 'n1' ? 'Idées Orbite' : undefined)
  return (
    <div>
      note {id}
      <SessionStatus>
        <span className="pill">en direct</span>
      </SessionStatus>
    </div>
  )
}

const blocs: WebBloc[] = [
  defineBloc({ name: 'notes', title: 'Notes', place: 'bas', sessionKind: 'note', Full: NoteFull }),
  defineBloc({ name: 'perm', title: 'Permanentes', place: 'bas', sessionKind: 'perm', sessionTitle: (id) => (id === 'plex' ? 'Plex' : id), Full: ({ id }) => <div>perm {id}</div> }),
  defineBloc({ name: 'term', title: 'Terminal', place: 'encours', sessionKind: 'term', immersive: true, tab: { label: 'Sessions', icon: 'term' }, Full: ({ id }) => <div>terminal {id}</div> }),
]
const boot = (emit = true) => {
  render(<App all={blocs} />)
  if (emit) act(() => link.emit('core:blocs', blocs.map((b) => status(b.name))))
}

describe('Maison', () => {
  it('maison: false : pas de carte sur la Maison, mais l’onglet reste', () => {
    const tous = [
      ...blocs,
      defineBloc({ name: 'dk', title: 'Docker', place: 'serveur', maison: false, Card: () => <div>carte dk</div>, sessionKind: 'dk', Full: () => <div>dk plein</div>, tab: { label: 'Docker', icon: 'box' } }),
    ]
    render(<App all={tous} />)
    act(() => link.emit('core:blocs', tous.map((b) => status(b.name))))
    expect(screen.queryByText('carte dk')).toBeNull()
    expect(within(screen.getByRole('navigation', { name: 'Onglets' })).getByText('Docker')).toBeTruthy()
  })
})

describe('barre de session : titre et état fournis par le bloc', () => {
  it('useSessionTitle donne le titre, SessionStatus et une pastille d’état ; sessionTitle(id) sinon ; l’id en dernier recours', async () => {
    boot()
    await go('#/s/note/n1')
    expect(document.querySelector('.top .title b')!.textContent).toBe('Idées Orbite')
    expect(within(document.querySelector('.top') as HTMLElement).getByText('en direct')).toBeTruthy()
    await go('#/s/note/n2')
    expect(document.querySelector('.top .title b')!.textContent).toBe('n2')
    await go('#/s/perm/plex')
    expect(document.querySelector('.top .title b')!.textContent).toBe('Plex')
    expect(screen.queryByText('en direct')).toBeNull()
  })
})

describe('session sur un appareil neuf', () => {
  it('avant core:blocs : « Chargement… », jamais « n’existe pas »', async () => {
    location.hash = '#/s/note/n1'
    boot(false)
    expect(screen.queryByText(/n'existe pas/)).toBeNull()
    expect(screen.getByText(/Chargement/)).toBeTruthy()
    act(() => link.emit('core:blocs', blocs.map((b) => status(b.name))))
    expect(screen.getByText('note n1')).toBeTruthy()
  })
})

describe('bloc immersif (plein écran sans onglets sur téléphone)', () => {
  it('.app.immersive dans une session d’un bloc immersive, pas ailleurs', async () => {
    boot()
    expect(document.querySelector('.app')!.classList.contains('immersive')).toBe(false)
    await go('#/s/term/crm')
    expect(document.querySelector('.app')!.classList.contains('immersive')).toBe(true)
    await go('#/s/note/n1')
    expect(document.querySelector('.app')!.classList.contains('immersive')).toBe(false)
    // L'onglet (la liste) garde les onglets du bas : seule une session est plein écran.
    await go('#/t/term')
    expect(document.querySelector('.app')!.classList.contains('immersive')).toBe(false)
  })
})

describe('« À toi » : actions qui ouvrent une page, boutons discrets, couleurs', () => {
  const items: AToiEntry[] = [
    {
      id: 'sauvegardes:plex', bloc: 'sauvegardes', since: 1, title: 'Plex sans sauvegarde', severity: 'caution', href: '#/s/sauvegardes/nas',
      actions: [
        { label: 'Planifier', href: '#/t/calendrier' },
        { label: 'Plus tard', topic: 'sauvegardes', action: 'plusTard', ghost: true },
      ],
    },
  ]
  it('href ouvre la page sans passer par le serveur ; ghost est respecté ; pas de « Ouvrir » en double', async () => {
    boot()
    act(() => link.emit('core:atoi', items))
    const desk = document.querySelector('.hero .atoi') as HTMLElement
    const plan = within(desk).getByRole('button', { name: 'Planifier' })
    const tard = within(desk).getByRole('button', { name: 'Plus tard' })
    expect(plan.classList.contains('ghost')).toBe(false)
    expect(tard.classList.contains('ghost')).toBe(true)
    // L'élément a son propre href : « Ouvrir » reste offert (discret), car il mène ailleurs que « Planifier ».
    expect(within(desk).getByRole('button', { name: 'Ouvrir' })).toBeTruthy()
    fireEvent.click(plan)
    expect(location.hash).toBe('#/t/calendrier')
    expect(link.acts).toEqual([])
  })
  it('dit quoi faire, et « Cacher 7 jours » passe par le cœur (jamais sur une demande)', async () => {
    boot()
    act(() => link.emit('core:atoi', [{ ...items[0], detail: 'Pas de copie.', faire: 'Touche Planifier.' }, { id: 'c:1', bloc: 'c', since: 1, title: 'Permission', severity: 'ask' }]))
    const desk = document.querySelector('.hero .atoi') as HTMLElement
    expect(within(desk).getByText('Pas de copie.')).toBeTruthy()
    expect(desk.querySelector('.faire')!.textContent).toBe('À faire\u00a0: Touche Planifier.')
    await act(async () => fireEvent.click(within(desk).getByRole('button', { name: 'Cacher 7 jours' })))
    expect(link.acts).toEqual([{ topic: 'core', action: 'cacher', data: { id: 'sauvegardes:plex' } }])
  })
  it('téléphone : la grande carte d’un élément caution n’est pas corail', () => {
    boot()
    act(() => link.emit('core:atoi', items))
    const lead = document.querySelector('.atoi-phone .flagitem.lead') as HTMLElement
    expect(lead.classList.contains('caution')).toBe(true)
    expect(lead.dataset.sev).toBe('caution')
  })
})

describe('glisser depuis le bord gauche (iPhone) ramène à la Maison', () => {
  const touch = (type: string, x: number, y: number, target: EventTarget = document.body) => {
    const ev = new Event(type, { bubbles: true, cancelable: true })
    const list = type === 'touchend' ? [] : [{ clientX: x, clientY: y }]
    Object.defineProperty(ev, 'touches', { value: list })
    Object.defineProperty(ev, 'changedTouches', { value: [{ clientX: x, clientY: y }] })
    act(() => void target.dispatchEvent(ev))
  }
  const swipe = (x0: number, y0: number, x1: number, y1: number, target?: EventTarget) => {
    touch('touchstart', x0, y0, target)
    touch('touchmove', (x0 + x1) / 2, (y0 + y1) / 2, target)
    touch('touchmove', x1, y1, target)
    touch('touchend', x1, y1, target)
  }

  it('depuis une session : du bord, vers la droite, plus de 80 px → Maison', async () => {
    boot()
    await go('#/s/note/n1')
    swipe(40, 300, 200, 305) // pas du bord
    expect(location.hash).toBe('#/s/note/n1')
    swipe(8, 300, 70, 300) // trop court
    expect(location.hash).toBe('#/s/note/n1')
    swipe(8, 300, 100, 450) // plus vertical qu'horizontal
    expect(location.hash).toBe('#/s/note/n1')
    swipe(8, 300, 140, 320)
    expect(location.hash).toBe('#/')
  })

  it('depuis un onglet aussi ; jamais dans une vue qui garde ses gestes (data-keep-esc)', async () => {
    boot()
    await go('#/t/term')
    const keep = document.createElement('div')
    keep.setAttribute('data-keep-esc', '')
    document.body.appendChild(keep)
    swipe(8, 300, 160, 300, keep)
    expect(location.hash).toBe('#/t/term')
    keep.remove()
    swipe(8, 300, 160, 300)
    expect(location.hash).toBe('#/')
  })

  it('sur la Maison, rien', () => {
    boot()
    swipe(8, 300, 160, 300)
    expect(location.hash).toBe('#/')
  })
})

describe('« À toi » sur ordinateur : au-delà de 3, rien n’est hors d’atteinte', () => {
  const five: AToiEntry[] = [1, 2, 3, 4, 5].map((n) => ({
    id: `b:${n}`, bloc: 'b', since: n, title: `Élément ${n}`, detail: `détail ${n}`, severity: n === 4 ? 'fault' : 'ask',
    href: n === 5 ? '#/s/perm/plex' : undefined,
    actions: n === 4 ? [{ label: 'Redémarrer', topic: 'docker', action: 'restart', data: { id: 'crm' }, primary: true }] : undefined,
  }))
  it('« Et 2 de plus » déplie les éléments 4 et 5 en lignes, avec leurs actions', async () => {
    boot()
    act(() => link.emit('core:atoi', five))
    const desk = document.querySelector('.hero .atoi') as HTMLElement
    expect(desk.querySelectorAll('.flagitem')).toHaveLength(3)
    expect(within(desk).queryByText('Élément 4')).toBeNull()
    const more = within(desk).getByRole('button', { name: 'Et 2 de plus' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(within(desk).getByText('Élément 4')).toBeTruthy()
    expect(within(desk).getByText('Élément 5')).toBeTruthy()
    // Un élément avec des actions : la ligne les déplie, le bouton passe par le serveur.
    fireEvent.click(within(desk).getByText('Élément 4'))
    await act(async () => {
      fireEvent.click(within(desk).getByRole('button', { name: 'Redémarrer' }))
    })
    expect(link.acts.map((a: any) => [a.topic, a.action])).toEqual([['docker', 'restart']])
    // Un élément sans action mais avec href : la ligne l'ouvre.
    fireEvent.click(within(desk).getByText('Élément 5'))
    expect(location.hash).toBe('#/s/perm/plex')
  })
})

describe('kit : Row, Meter, Tide, formatHour', () => {
  it('Row : expanded (aria-expanded), title et data-* passent tels quels', () => {
    render(<Row title="crm" onClick={() => {}} expanded={true} attrs={{ title: 'Détails', 'data-x': 'y' }} />)
    const b = screen.getByRole('button')
    expect(b.getAttribute('aria-expanded')).toBe('true')
    expect(b.getAttribute('title')).toBe('Détails')
    expect(b.getAttribute('data-x')).toBe('y')
  })
  it('Meter tone et Tide width/height', () => {
    const { container } = render(
      <>
        <Meter pct={91} tone="bad" />
        <Tide load={[1, 2]} cap={12} label="charge" width={300} height={80} />
      </>,
    )
    const [m, t] = container.querySelectorAll('canvas')
    expect(m.classList.contains('bad')).toBe(true)
    expect(t.getAttribute('width')).toBe('300')
    expect(t.getAttribute('height')).toBe('80')
  })
  it('formatHour avec les secondes, à l’heure du Québec', () => {
    const ms = Date.UTC(2026, 11, 20, 19, 5, 9) // 14:05:09 à Québec (UTC-5)
    expect(formatHour(ms)).toBe('14:05')
    expect(formatHour(ms, { seconds: true })).toBe('14:05:09')
  })
})
