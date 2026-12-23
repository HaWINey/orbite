import { afterEach, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'
import { cielDuJour } from '../prevision.ts'

let t: TestContext
afterEach(() => t?.close())

const T0 = Date.parse('2026-12-21T17:00:00-05:00') / 1000
const h = (i: number) => T0 + i * 3600
const zeros = (n: number) => Array(n).fill(0)
/** Neige lue à 20 h, 21 h et 23 h : elle tombe de 19 h à 23 h (une heure sèche au milieu). */
function reponse(prob = 60) {
  const p = zeros(12)
  p[3] = p[4] = p[6] = 0.5
  return {
    current: { temperature_2m: -4.6, apparent_temperature: -8.1, weather_code: 3, wind_speed_10m: 4.4 },
    hourly: {
      time: p.map((_, i) => h(i)), temperature_2m: zeros(12), precipitation: p, snowfall: p, rain: zeros(12), showers: zeros(12),
      precipitation_probability: Array(12).fill(prob), weather_code: p.map((x) => (x ? 73 : 3)),
    },
    daily: { time: [T0 - 17 * 3600], weather_code: [73], temperature_2m_max: [-4], temperature_2m_min: [-8.6], sunrise: [T0 - 34200], sunset: [T0 - 3600], rain_sum: [0], showers_sum: [0], snowfall_sum: [1.5], precipitation_probability_max: [60] },
  }
}
const monter = async (fetch: any) => {
  t = makeTestContext('meteo', { fetch, now: () => T0 * 1000 })
  await register(t.ctx)
  const c = t.client()
  c.sub('meteo:etat')
  await tick(20)
  return c.value('meteo:etat')
}

it('annonce la neige à la bonne heure (le service donne l’heure écoulée)', async () => {
  const e = await monter(async () => new Response(JSON.stringify(reponse())))
  expect(e.actuel).toEqual({ temp: -5, ressenti: -8, vent: 4, ciel: 'nuages' })
  expect(e.episodes).toEqual([{ type: 'neige', de: h(2) * 1000, a: h(6) * 1000, mm: 0, cm: 1.5, prob: 60 }])
  expect(e.jours[0].coucher).toBe((T0 - 3600) * 1000)
})

it('n’annonce pas une chance trop faible', async () => {
  expect((await monter(async () => new Response(JSON.stringify(reponse(10))))).episodes).toEqual([])
})

it('dit que la météo ne répond pas, sans planter', async () => {
  const e = await monter(async () => new Response('', { status: 503 }))
  expect(e).toMatchObject({ actuel: null, lu: null, erreur: 'code 503' })
})

it('nomme la journée d’après ce qui tombe le plus', () => {
  expect(cielDuJour(73, 20, 0.4)).toBe('pluie')
  expect(cielDuJour(73, 3.9, 8)).toBe('melange')
  expect(cielDuJour(73, 0, 1)).toBe('neige')
  expect(cielDuJour(66, 5, 0)).toBe('verglas')
})
