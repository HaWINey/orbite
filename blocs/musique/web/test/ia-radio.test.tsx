import { setLink } from '@orbite/core'
import { FakeLink } from '@orbite/core/testing.ts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { oublierTout } from '../api.ts'
import { basculeMelange, jouer, lireEtat, radio, recommencer, suivant, vider } from '../lecteur/moteur.ts'
import { motSource } from '../lecteur/vue.ts'
import { actif, FauxAudio, fauxFetch, piste, pistes, souffle } from './lecteur-faux.ts'

beforeEach(() => {
  FauxAudio.tous = []
  FauxAudio.casse = () => false
  FauxAudio.refus = null
  vi.stubGlobal('Audio', FauxAudio)
  setLink(new FakeLink())
  localStorage.clear()
  oublierTout()
  recommencer()
})
afterEach(() => {
  vi.unstubAllGlobals()
  setLink(null)
})
const ids = () => lireEtat().file.map((p) => p.id)

it('part tout de suite, puis redemande quand il reste moins de 5 titres, sans répéter', async () => {
  let n = 10
  const appels = fauxFetch(() => ({ pistes: pistes(6, (n += 10)) }))
  radio(piste(1))
  expect(ids()).toEqual(['p1'])
  await souffle()
  expect(appels).toEqual([{ chemin: '/radio', corps: { piste: 'p1', exclure: ['p1'] } }])
  expect(ids()).toHaveLength(7)
  const e = lireEtat()
  expect(motSource(e.source, e.melange)).toBe('Radio · Titre 1')
  suivant()
  await souffle()
  expect(appels).toHaveLength(1) // il en reste 5
  const son = actif()
  suivant()
  await souffle()
  expect(appels).toHaveLength(2)
  expect(appels[1].corps).toEqual({ piste: 'p1', exclure: ['p1', 'p20', 'p21', 'p22', 'p23', 'p24', 'p25'] })
  expect(ids()).toHaveLength(13)
  expect(new Set(ids()).size).toBe(13)
  expect([actif(), lireEtat().piste?.id, lireEtat().enLecture]).toEqual([son, 'p21', true])
})
it('de la chanson en cours : le son ne coupe pas', async () => {
  fauxFetch(() => ({ pistes: pistes(25, 50) }))
  jouer(pistes(3), { index: 1, source: { type: 'album', id: 'b' } })
  await souffle()
  const son = actif()
  son.avance(42)
  radio(lireEtat().piste!)
  await souffle()
  expect([actif(), son.currentTime, son.src]).toEqual([son, 42, '/api/b/musique/flux/p1'])
  expect(ids().slice(0, 2)).toEqual(['p1', 'p50'])
})
it('à sec : essaie la dernière chanson, puis le dit', async () => {
  const appels = fauxFetch((_, corps) => ({ pistes: corps.piste === 'p1' && corps.exclure.length < 2 ? pistes(1, 20) : [] }))
  radio(piste(1))
  await souffle()
  suivant()
  await souffle(30)
  expect(appels.map((a) => a.corps.piste)).toEqual(['p1', 'p1', 'p20'])
  expect(lireEtat().erreur).toContain('ne trouve rien')
})
it('en panne : la chanson continue, le message du serveur est dit, et la suivante réessaie', async () => {
  let panne = true
  fauxFetch(() => {
    if (panne) throw new Error('coupé')
    return { pistes: pistes(5, 20) }
  })
  radio(piste(1))
  await souffle(20)
  expect(lireEtat()).toMatchObject({ enLecture: true, erreur: expect.stringContaining('Pas de lien') })
  panne = false
  actif().finit()
  await souffle(30)
  expect(lireEtat()).toMatchObject({ enLecture: true, piste: { id: 'p20' } })
})
it('se mélange sur place sans quitter la radio ; vider l’arrête', async () => {
  const appels = fauxFetch(() => ({ pistes: pistes(25, 20) }))
  radio(piste(1))
  await souffle()
  await basculeMelange()
  expect(lireEtat()).toMatchObject({ melange: true, source: { type: 'radio' } })
  expect(ids()).toHaveLength(26)
  expect(appels.every((a) => a.chemin === '/radio')).toBe(true)
  vider()
  expect(lireEtat()).toMatchObject({ source: { type: 'liste' }, file: [{ id: 'p1' }] })
})
