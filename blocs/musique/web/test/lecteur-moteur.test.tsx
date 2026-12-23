import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { oublierTout } from '../api.ts'
import {
  ajouterFin, ajouterSuite, allerA, bascule, basculeMelange, basculeRepete, brasser, chercherA, clavier, deplacer, jouer, jouerExtrait,
  lireEtat, melanger, precedent, recommencer, reglerLeger, reglerVolume, retirer, suivant, vider,
} from '../lecteur/moteur.ts'
import { actif, cat, demande, FauxAudio, fauxFetch, piste, pistes, souffle } from './lecteur-faux.ts'

let link: FakeLink
const ids = () => lireEtat().file.map((p) => p.id)
const joue = () => link.acts.filter((a) => a.action === 'joue').map((a) => a.data as any)
const album = { type: 'album', id: 'b1' } as const

beforeEach(() => {
  FauxAudio.tous = []
  FauxAudio.casse = () => false
  FauxAudio.refus = null
  vi.stubGlobal('Audio', FauxAudio)
  setLink((link = new FakeLink()))
  localStorage.clear()
  location.hash = ''
  oublierTout()
  recommencer()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setLink(null)
})

describe('la file', () => {
  it('joue le fichier original, avance à la fin et le dit au serveur', async () => {
    jouer(pistes(3), { index: 1, source: album })
    await souffle()
    expect(actif().src).toBe('/api/b/musique/flux/p1')
    expect(lireEtat()).toMatchObject({ enLecture: true, index: 1, duree: 200, melange: false })
    actif().finit()
    await souffle()
    expect(lireEtat()).toMatchObject({ enLecture: true, index: 2 })
    expect(joue()).toEqual([
      { id: 'p1', source: album, evenement: 'debut', position: 0 },
      { id: 'p1', source: album, evenement: 'fin', position: 200 },
      { id: 'p2', source: album, evenement: 'debut', position: 0 },
    ])
    actif().finit()
    await souffle()
    expect(lireEtat()).toMatchObject({ enLecture: false, index: 2, position: 0 })
  })

  it('précède : recommence après 3 s, sinon chanson d’avant ; un saut donne la position', async () => {
    jouer(pistes(3), { index: 1, source: album })
    await souffle()
    actif().avance(40)
    precedent()
    expect(lireEtat().index).toBe(1)
    expect(actif().currentTime).toBe(0)
    actif().avance(2)
    precedent()
    expect(lireEtat().index).toBe(0)
    await souffle()
    actif().avance(33.3)
    suivant()
    expect(joue().at(-1)).toMatchObject({ id: 'p0', evenement: 'saut', position: 33.3 })
  })

  it('répète toute la file, ou la même chanson', async () => {
    jouer(pistes(2), { index: 1, source: album })
    basculeRepete()
    await souffle()
    actif().finit()
    await souffle()
    expect(lireEtat()).toMatchObject({ repete: 'tout', index: 0, enLecture: true })
    basculeRepete()
    actif().finit()
    await souffle()
    expect(lireEtat()).toMatchObject({ repete: 'une', index: 0, enLecture: true })
    suivant()
    expect(lireEtat().index).toBe(1)
  })

  it('ajoute, déplace, retire et vide sans toucher à la chanson en cours', async () => {
    jouer(pistes(4), { index: 1, source: album })
    ajouterSuite(piste(9))
    ajouterFin(piste(1))
    expect(ids()).toEqual(['p0', 'p1', 'p9', 'p2', 'p3', 'p1'])
    deplacer(5, 0)
    expect(ids()).toEqual(['p1', 'p0', 'p1', 'p9', 'p2', 'p3'])
    expect(lireEtat().index).toBe(2)
    retirer(0)
    retirer(1)
    expect(ids()).toEqual(['p0', 'p1', 'p9', 'p2', 'p3'])
    expect(lireEtat().index).toBe(1)
    vider()
    expect(ids()).toEqual(['p0', 'p1'])
    expect(FauxAudio.tous.filter((a) => a.src).length).toBe(1)
  })

  it('part tout de suite quand on ajoute à une file vide', async () => {
    ajouterFin(piste(4))
    await souffle()
    expect(lireEtat()).toMatchObject({ enLecture: true, index: 0 })
  })

  it('précharge la suivante dans le deuxième élément, puis prend cet élément', async () => {
    jouer(pistes(2), { source: album })
    await souffle()
    const a = actif()
    a.avance(100)
    const b = FauxAudio.tous.find((x) => x !== a)!
    expect(b.src).toBe('')
    a.avance(170)
    expect(b.src).toBe('/api/b/musique/flux/p1')
    a.finit()
    await souffle()
    expect(actif()).toBe(b)
    expect(a.src).toBe('')
    expect(lireEtat()).toMatchObject({ index: 1, enLecture: true })
  })

  it('change de version au même endroit, et garde le volume', async () => {
    reglerVolume(0.4)
    jouer(pistes(1), { source: album })
    await souffle()
    expect(actif().volume).toBe(0.4)
    actif().avance(50)
    reglerLeger(true)
    await souffle()
    expect(actif().src).toBe('/api/b/musique/flux/p0?q=leger')
    expect(actif().currentTime).toBe(50)
  })
})

describe('les erreurs', () => {
  it('passe à la suivante avec un message', async () => {
    FauxAudio.casse = (s) => s.endsWith('p0')
    jouer(pistes(3), { source: album })
    await souffle()
    expect(lireEtat()).toMatchObject({ index: 1, enLecture: true, erreur: '« Titre 0 » ne peut pas jouer. Je passe à la suivante.' })
  })
  it('s’arrête quand tout échoue, même en répétant', async () => {
    FauxAudio.casse = () => true
    basculeRepete()
    jouer(pistes(5), { source: album })
    await souffle(80)
    expect(lireEtat().enLecture).toBe(false)
    expect(lireEtat().erreur).toMatch(/Plusieurs chansons/)
    expect(lireEtat().index).toBe(2)
    // Le lien revenu, lecture réessaie la chanson.
    FauxAudio.casse = () => false
    bascule()
    await souffle()
    expect(lireEtat()).toMatchObject({ index: 2, enLecture: true })
  })
  it('reprend au même endroit après une coupure du réseau', async () => {
    jouer(pistes(2), { source: album })
    await souffle()
    const a = actif()
    a.avance(61)
    a.error = { code: 2 }
    a.dispatchEvent(new Event('error'))
    await souffle()
    expect(lireEtat()).toMatchObject({ index: 0, enLecture: true })
    expect(actif().currentTime).toBe(61)
  })
  it('dit quand le navigateur attend un toucher', async () => {
    FauxAudio.refus = 'NotAllowedError'
    jouer(pistes(2), { source: album })
    await souffle()
    expect(lireEtat()).toMatchObject({ enLecture: false, index: 0 })
    expect(lireEtat().erreur).toMatch(/toucher/)
  })
  it('garde les actions pour le retour du lien', async () => {
    link.respond = () => { throw new Error('déconnecté') }
    jouer(pistes(2), { source: album })
    await souffle()
    actif().finit()
    await souffle()
    link.acts = []
    link.respond = () => null
    link.setStatus('reconnecting')
    link.setStatus('online')
    expect(joue().map((d) => `${d.id} ${d.evenement}`)).toEqual(['p0 debut', 'p0 fin', 'p1 debut'])
  })
})

describe('le vrai shuffle', () => {
  it('demande 50 titres, puis un autre lot avant la fin en excluant ce qui vient', async () => {
    let n = 0
    const appels = fauxFetch(() => ({ pistes: pistes(50, 50 * n++), reste: 900 }))
    await melanger({ type: 'tout' })
    await souffle()
    expect(appels[0]).toEqual({ chemin: '/melange', corps: { source: { type: 'tout' }, n: 50, exclure: [] } })
    expect(lireEtat()).toMatchObject({ melange: true, index: 0, enLecture: true })
    expect(lireEtat().file).toHaveLength(50)
    allerA(39)
    await souffle()
    expect(appels).toHaveLength(1)
    allerA(40)
    await souffle()
    expect(appels[1].corps.exclure).toEqual(pistes(10, 40).map((p) => p.id))
    expect(lireEtat().file).toHaveLength(100)
  })
  it('ne redemande pas en boucle quand le serveur n’a plus rien', async () => {
    let premier = true
    const appels = fauxFetch(() => (premier ? ((premier = false), { pistes: pistes(3), reste: 0 }) : { pistes: [], reste: 0 }))
    await melanger({ type: 'aimes' })
    await souffle(40)
    expect(appels).toHaveLength(2)
    suivant()
    suivant()
    await souffle(40)
    actif().finit()
    await souffle(60)
    expect(lireEtat().enLecture).toBe(false)
    expect(appels.length).toBeLessThan(7)
  })
  it('mélange ce qui vient, puis revient à l’ordre d’avant', async () => {
    fauxFetch(() => ({ pistes: [piste(8), piste(0)], reste: 0 }))
    jouer(pistes(5), { index: 2, source: album })
    await basculeMelange()
    expect(ids().slice(0, 5)).toEqual(['p0', 'p1', 'p2', 'p8', 'p0'])
    expect(lireEtat()).toMatchObject({ melange: true, index: 2 })
    await basculeMelange()
    expect(ids()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4'])
    expect(lireEtat()).toMatchObject({ melange: false, index: 2 })
  })
  it('mélange sur place une liste que le serveur ne connaît pas', async () => {
    const appels = fauxFetch(() => ({}))
    jouer(pistes(12), { index: 3, source: { type: 'liste' } })
    await basculeMelange()
    expect(appels).toEqual([])
    expect(ids()[0]).toBe('p3')
    expect([...ids()].sort()).toEqual(pistes(12).map((p) => p.id).sort())
  })
  it('sépare les artistes quand c’est possible', () => {
    for (let k = 0; k < 30; k++) {
      const l = brasser([piste(0), piste(1), piste(2), piste(3)], piste(0))
      expect(l[0].artiste).not.toBe('Artiste 0')
      expect(l).toHaveLength(4)
    }
  })
  it('garde la musique si le mélange échoue', async () => {
    fauxFetch(() => { throw new Error('réseau') })
    jouer(pistes(2), { source: album })
    await melanger({ type: 'tout' })
    expect(lireEtat()).toMatchObject({ enLecture: true, charge: false, melange: false })
    expect(lireEtat().erreur).toMatch(/Pas de lien/)
  })
})

describe('un extrait, puis la vraie chanson', () => {
  it('joue 30 s, suit la demande et enchaîne quand elle est prête', async () => {
    jouer(pistes(2), { source: album })
    await souffle()
    actif().avance(80)
    jouerExtrait(cat())
    await souffle()
    expect(actif().src).toBe('/api/b/musique/catalogue/extrait/77')
    link.emit('musique:telechargements', [demande({ etat: 'telecharge', progres: 0.4 })])
    expect(lireEtat().demande?.progres).toBe(0.4)
    actif().finit()
    expect(lireEtat()).toMatchObject({ enLecture: false })
    expect(lireEtat().extrait?.cat).toBe(77)
    link.emit('musique:telechargements', [demande({ etat: 'prete', piste: piste(50) })])
    await souffle()
    expect(lireEtat()).toMatchObject({ extrait: null, enLecture: true, index: 1 })
    expect(ids()).toEqual(['p0', 'p50', 'p1'])
    expect(link.subscribed.has('musique:telechargements')).toBe(false)
    expect(joue().some((d) => d.id === 77)).toBe(false)
  })
  it('en pause, la vraie chanson attend sans partir', async () => {
    jouerExtrait(cat())
    await souffle()
    bascule()
    link.emit('musique:telechargements', [demande({ etat: 'prete', piste: piste(50) })])
    await souffle()
    expect(lireEtat()).toMatchObject({ extrait: null, enLecture: false })
    expect(lireEtat().piste?.id).toBe('p50')
  })
  it('« suivant » reprend la chanson interrompue où elle était', async () => {
    jouer(pistes(2), { source: album })
    await souffle()
    actif().avance(80)
    jouerExtrait(cat())
    await souffle()
    suivant()
    await souffle()
    expect(lireEtat()).toMatchObject({ extrait: null, index: 0, enLecture: true })
    expect(actif().currentTime).toBe(80)
  })
  it('joue la vraie si elle est déjà là', async () => {
    jouerExtrait(cat({ locale: piste(3) }))
    await souffle()
    expect(actif().src).toMatch(/flux\/p3$/)
  })
})

describe('après un rechargement', () => {
  it('retrouve la file et la position, en silence, puis reprend là', async () => {
    jouer(pistes(3), { index: 1, source: album })
    await souffle()
    actif().avance(75)
    actif().pause()
    FauxAudio.tous = []
    recommencer()
    expect(lireEtat()).toMatchObject({ enLecture: false, index: 1, position: 75, source: album })
    expect(FauxAudio.tous).toHaveLength(0)
    chercherA(90)
    bascule()
    await souffle()
    expect(actif().src).toMatch(/p1$/)
    expect(actif().currentTime).toBe(90)
  })
  it('survit à une mémoire abîmée', () => {
    localStorage.setItem('orbite:musique:lecteur', '{oups')
    recommencer()
    expect(lireEtat().piste).toBeNull()
  })
})

describe('le clavier', () => {
  const touche = (key: string, cible: Element = document.body, o: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })
    cible.dispatchEvent(e)
    return e
  }
  const pose = (html: string) => {
    document.body.innerHTML = html
    return document.body.firstElementChild!
  }
  afterEach(() => void (document.body.innerHTML = ''))

  it('espace, flèches, M, S et L', async () => {
    jouer(pistes(3), { source: { type: 'liste' } })
    await souffle()
    actif().avance(20)
    touche('ArrowRight')
    expect(actif().currentTime).toBe(25)
    touche('ArrowRight', document.body, { shiftKey: true })
    expect(lireEtat().index).toBe(1)
    touche('m')
    expect(lireEtat().muet).toBe(true)
    touche('s')
    expect(lireEtat().melange).toBe(true)
    touche('l')
    await souffle()
    expect(link.acts.find((a) => a.action === 'aimer')?.data).toEqual({ id: 'p1', aime: true })
    expect(lireEtat().piste?.aime).toBe(true)
    expect(touche(' ').defaultPrevented).toBe(true)
    expect(lireEtat().enLecture).toBe(false)
  })
  it('laisse les boutons, les champs et le terminal tranquilles', async () => {
    jouer(pistes(3), { source: album })
    await souffle()
    for (const h of ['<button>x</button>', '<input>', '<textarea></textarea>', '<div data-keep-esc></div>'])
      expect(touche(' ', pose(h)).defaultPrevented).toBe(false)
    expect(touche(' ', document.body, { metaKey: true }).defaultPrevented).toBe(false)
    expect(lireEtat().enLecture).toBe(true)
  })
  it('en pause hors de la musique, l’espace reste à la page', async () => {
    jouer(pistes(3), { source: album })
    await souffle()
    bascule()
    expect(touche(' ').defaultPrevented).toBe(false)
    location.hash = '#/s/musique/albums'
    expect(touche(' ').defaultPrevented).toBe(true)
    expect(typeof clavier).toBe('function')
  })
})

describe('écran verrouillé', () => {
  it('donne le titre et branche les touches', async () => {
    const touches = new Map<string, any>()
    const ms = { metadata: null as any, playbackState: 'none', setActionHandler: (a: string, f: any) => touches.set(a, f), setPositionState: vi.fn() }
    Object.defineProperty(navigator, 'mediaSession', { value: ms, configurable: true })
    vi.stubGlobal('MediaMetadata', class { constructor(o: any) { Object.assign(this, o) } })
    try {
      jouer([piste(0, { image: 'im' }), piste(1)], { source: album })
      await souffle()
      expect(ms.metadata).toMatchObject({ title: 'Titre 0', artist: 'Artiste 0', album: 'Album 0' })
      expect(ms.metadata.artwork).toHaveLength(3)
      expect(ms.playbackState).toBe('playing')
      touches.get('seekto')({ seekTime: 42 })
      expect(actif().currentTime).toBe(42)
      expect(ms.setPositionState).toHaveBeenLastCalledWith({ duration: 200, position: 42, playbackRate: 1 })
      touches.get('nexttrack')()
      expect(ms.metadata.title).toBe('Titre 1')
      touches.get('pause')()
      expect(ms.playbackState).toBe('paused')
    } finally {
      delete (navigator as any).mediaSession
    }
  })
})
