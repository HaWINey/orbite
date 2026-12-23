/** Sur l'iPhone, les prochaines chansons sont dans le téléphone avant la fin de celle qui joue. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeLink } from '@orbite/core/testing.ts'
import { FauxAudio, pistes, souffle } from './lecteur-faux.ts'

const album = { type: 'album', id: 'b1' } as const
let m: typeof import('../lecteur/moteur.ts')
let demandes: string[]
let reseau: boolean
let taille: number
let jetees: string[]
const son = () => FauxAudio.tous[0]
const attend = () => souffle(40)

beforeEach(async () => {
  vi.resetModules()
  FauxAudio.tous = []
  FauxAudio.casse = () => false
  FauxAudio.refus = null
  demandes = []
  jetees = []
  reseau = true
  taille = 1000
  localStorage.clear()
  vi.stubGlobal('Audio', FauxAudio)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone')
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    demandes.push(u.replace('/api/b/musique/flux/', ''))
    if (!reseau) throw new TypeError('Load failed')
    return { ok: true, status: 200, headers: new Headers({ 'content-length': String(taille) }), blob: async () => u } as unknown as Response
  }))
  URL.createObjectURL = vi.fn((b: unknown) => `blob:${String(b).split('/').pop()}`) as never
  URL.revokeObjectURL = vi.fn((u: string) => void jetees.push(u)) as never
  const core = await import('@orbite/core')
  core.setLink(new FakeLink())
  m = await import('../lecteur/moteur.ts')
  m.jouer(pistes(6), { index: 0, source: album })
  await attend()
})
afterEach(() => {
  m.recommencer()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const remplit = async () => {
  for (const t of [6, 7, 8]) (son().avance(t), await attend())
}

describe('la réserve de l’iPhone', () => {
  it('prend les deux prochaines, une à la fois, et enchaîne sans réseau', async () => {
    son().avance(2)
    expect(demandes).toEqual([])
    son().avance(6)
    expect(demandes).toEqual(['p1'])
    await attend()
    await remplit()
    expect(demandes).toEqual(['p1', 'p2'])
    reseau = false
    son().finit()
    expect(son().src).toBe('blob:p1')
    await attend()
    m.suivant()
    expect(son().src).toBe('blob:p2')
    await attend()
    expect(m.lireEtat()).toMatchObject({ enLecture: true, index: 2 })
    expect(FauxAudio.tous).toHaveLength(1)
  })
  it('jette ce qui ne sert plus, jamais celle qui joue', async () => {
    await remplit()
    m.suivant()
    await attend()
    await remplit()
    expect(jetees).toEqual([])
    m.allerA(4)
    await attend()
    await remplit()
    expect(jetees.sort()).toEqual(['blob:p1', 'blob:p2', 'blob:p3'])
  })
  it('réseau coupé : réessaie plus tard, pas à chaque seconde', async () => {
    reseau = false
    await remplit()
    expect(demandes).toEqual(['p1'])
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000)
    reseau = true
    await remplit()
    expect(demandes).toEqual(['p1', 'p1', 'p2'])
  })
  it('très gros fichier : la version légère', async () => {
    taille = 200e6
    son().avance(6)
    await attend()
    expect(demandes).toEqual(['p1', 'p1?q=leger'])
  })
  it('copie illisible : la même chanson repart du serveur', async () => {
    await remplit()
    FauxAudio.casse = (s) => s.startsWith('blob:')
    m.suivant()
    await attend()
    expect(son().src).toBe('/api/b/musique/flux/p1')
    expect(m.lireEtat()).toMatchObject({ index: 1, enLecture: true, erreur: null })
  })
  it('écran verrouillé : « prochaine » rebranchée à chaque départ, jamais les 10 secondes', async () => {
    const touches = new Map<string, any>()
    const pose = vi.fn((a: string, f: any) => void (f ? touches.set(a, f) : touches.delete(a)))
    Object.defineProperty(navigator, 'mediaSession', { value: { metadata: null, playbackState: 'none', setActionHandler: pose, setPositionState: vi.fn() }, configurable: true })
    try {
      m.suivant()
      await attend()
      pose.mockClear()
      touches.get('nexttrack')()
      await attend()
      expect(m.lireEtat().index).toBe(2)
      expect(pose.mock.calls.filter(([a, f]) => a === 'nexttrack' && f)).toHaveLength(1)
      expect([...touches.keys()].sort()).toEqual(['nexttrack', 'pause', 'play', 'previoustrack', 'seekto'])
    } finally {
      delete (navigator as any).mediaSession
    }
  })
  it('écran éteint et chanson bloquée : la suivante part', async () => {
    await remplit()
    vi.useFakeTimers()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    son().readyState = 2
    son().dispatchEvent(new Event('waiting'))
    await vi.advanceTimersByTimeAsync(7000)
    expect(son().src).toBe('blob:p1')
    expect(m.lireEtat().index).toBe(1)
  })
})
