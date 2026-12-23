import { describe, expect, it } from 'vitest'
import { drawTraversee, dureeDe, piger, TRAVERSEES } from '../core/traversees.ts'
import { createLoop, drawMeter, drawPorthole, drawTide, drawWaves, type Tokens } from '../core/pixels.ts'

const k: Tokens = {
  deep: 'deep', mid: 'mid', light: 'light', foam: 'foam', sky: 'sky', sky2: 'sky2', night: 'night', sun: 'sun',
  rim: 'rim', rim2: 'rim2', ink: 'ink', ink2: 'ink2', ink3: 'ink3', line: 'line', caution: 'caution', fault: 'fault',
  calm: 'calm', ground: 'ground', flag: 'flag', panel: 'panel',
}

function fakeCanvas(width: number, height: number) {
  const colors = new Map<string, number>()
  let style = ''
  const g = {
    clearRect() {},
    fillRect() {
      colors.set(style, (colors.get(style) ?? 0) + 1)
    },
    set fillStyle(v: string) {
      style = v
    },
    get fillStyle() {
      return style
    },
  }
  return { cv: { width, height, getContext: () => g } as unknown as HTMLCanvasElement, colors }
}

describe('dessins en pixels', () => {
  it('les vagues ont de l’écume, du clair et du profond', () => {
    const { cv, colors } = fakeCanvas(60, 12)
    drawWaves(cv, 1, k)
    for (const c of ['foam', 'light', 'mid', 'deep']) expect(colors.get(c)).toBeGreaterThan(0)
  })

  it('la marée trace la ligne des 12 cœurs et la bouée de maintenant', () => {
    const { cv, colors } = fakeCanvas(120, 34)
    drawTide(cv, 0, k, [1, 2, 3, 10.3], { cap: 12, max: 16, onsetIndex: 2 })
    expect(colors.get('ink3')).toBeGreaterThan(10)
    expect(colors.get('caution')).toBeGreaterThan(0)
    expect(colors.get('fault')).toBe(1)
  })

  it('la jauge se remplit selon le pourcentage', () => {
    const a = fakeCanvas(60, 4)
    const b = fakeCanvas(60, 4)
    drawMeter(a.cv, 0, k, 10)
    drawMeter(b.cv, 0, k, 90)
    const water = (c: Map<string, number>) => (c.get('deep') ?? 0) + (c.get('mid') ?? 0) + (c.get('light') ?? 0)
    expect(water(b.colors)).toBeGreaterThan(water(a.colors) * 5)
  })

  it('le hublot : ciel de nuit étoilé le soir, soleil le jour', () => {
    const nuit = fakeCanvas(72, 72)
    drawPorthole(nuit.cv, 0, k, { h: 23, m: 0, s: 0 }, 'nuit')
    expect(nuit.colors.get('night')).toBeGreaterThan(100)
    expect(nuit.colors.get('sun')).toBeUndefined()
    const jour = fakeCanvas(72, 72)
    drawPorthole(jour.cv, 0, k, { h: 12, m: 0, s: 0 }, 'midi')
    expect(jour.colors.get('sun')).toBeGreaterThan(10)
    expect(jour.colors.get('rim')).toBeGreaterThan(10)
  })

  it('chaque personnage se dessine, en grand et en petit, seulement avec des jetons du thème', () => {
    for (const qui of TRAVERSEES) {
      for (const [w, h] of [[72, 14], [56, 8]]) {
        const { cv, colors } = fakeCanvas(w * 3, h * 3)
        const seul = fakeCanvas(w * 3, h * 3)
        const duree = dureeDe(qui, w)
        expect(duree, qui.nom).toBeLessThan(20)
        for (let i = 0; i <= 20; i++) drawTraversee(cv, i, k, qui, (duree * i) / 20, w, h)
        for (let i = 0; i <= 20; i++) drawTraversee(seul.cv, i, k, { nom: 'personne', largeur: qui.largeur, vitesse: qui.vitesse }, (duree * i) / 20, w, h)
        const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
        expect(total(colors), qui.nom).toBeGreaterThan(total(seul.colors) + 20)
        for (const c of colors.keys()) expect(Object.keys(k)).toContain(c)
      }
    }
  })

  it('tout le monde passe avant qu’un personnage revienne, jamais deux fois de suite', () => {
    const n = TRAVERSEES.length
    for (let i = 0; i < n; i++) piger() // vide le sac entamé par un autre test
    const tours = Array.from({ length: 40 }, () => Array.from({ length: n }, () => piger().nom))
    for (const tour of tours) expect(new Set(tour).size).toBe(n)
    const suite = tours.flat()
    suite.forEach((nom, i) => expect(suite.slice(Math.max(0, i - 3), i)).not.toContain(nom))
  })

  it('un canevas sans contexte ne plante pas', () => {
    const cv = { width: 10, height: 10, getContext: () => null } as unknown as HTMLCanvasElement
    expect(() => drawWaves(cv, 0, k)).not.toThrow()
  })
})

describe('boucle d’animation', () => {
  it('ne dépasse pas 12 images par seconde', () => {
    let cb: ((ts: number) => void) | null = null
    const loop = createLoop({ raf: (f) => ((cb = f), 1), caf: () => {}, reduced: () => false })
    let draws = 0
    const off = loop.add(() => draws++)
    for (let ts = 0; ts <= 1000; ts += 1000 / 60) cb!(ts)
    expect(draws).toBeGreaterThanOrEqual(11)
    expect(draws).toBeLessThanOrEqual(13)
    off()
  })

  it('fluide : une image à chaque rafraîchissement de l’écran', () => {
    let cb: ((ts: number) => void) | null = null
    const loop = createLoop({ raf: (f) => ((cb = f), 1), caf: () => {}, reduced: () => false, pas: 0 })
    let draws = 0
    loop.add(() => draws++)
    for (let i = 0; i < 60; i++) cb!((i * 1000) / 60)
    expect(draws).toBe(60)
  })

  it('figée si prefers-reduced-motion : t ne bouge pas', () => {
    const ticks: Array<() => void> = []
    const loop = createLoop({ raf: () => 1, caf: () => {}, reduced: () => true, every: (f) => (ticks.push(f), 1), clear: () => {} })
    const ts: number[] = []
    loop.add((t) => ts.push(t))
    ticks.forEach((f) => f())
    ticks.forEach((f) => f())
    expect(new Set(ts)).toEqual(new Set([0]))
  })
})
