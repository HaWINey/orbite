import type { BlocContext } from '../../../server/src/types.ts'
import type { Etat } from '../types.ts'
import { lirePrevision } from './prevision.ts'

/**
 * Bloc Météo : le temps qu'il fait, la pluie ou la neige qui s'en vient, le lever et le coucher du soleil.
 * Source : Open-Meteo (gratuit, sans clé). Seules les coordonnées de la ville sont envoyées.
 * Sujet : 'meteo:etat' (Etat).
 * Réglages (config.blocs.meteo) : lieu, latitude, longitude, intervalleMin.
 */
export function register(ctx: BlocContext) {
  const c = ctx.blocConfig
  const q = new URLSearchParams({
    latitude: String(Number(c.latitude ?? 46.81)),
    longitude: String(Number(c.longitude ?? -71.21)),
    timezone: 'America/Toronto',
    timeformat: 'unixtime',
    forecast_days: '7',
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
    hourly: 'temperature_2m,precipitation_probability,precipitation,rain,showers,snowfall,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,rain_sum,showers_sum,snowfall_sum,precipitation_probability_max',
  })
  const url = `https://api.open-meteo.com/v1/forecast?${q}`
  let etat: Etat = { lieu: String(c.lieu ?? 'Québec'), lu: null, erreur: null, actuel: null, heures: [], episodes: [], jours: [] }

  let enCours: Promise<void> | null = null
  const lire = () =>
    (enCours ??= (async () => {
      try {
        const r = await ctx.fetch(url, { signal: AbortSignal.timeout(15_000) })
        if (!r.ok) throw new Error(`code ${r.status}`)
        etat = { ...etat, ...lirePrevision(await r.json(), ctx.now()), lu: ctx.now(), erreur: null }
      } catch (e) {
        // On garde la dernière prévision : l'écran dit de quand elle date.
        const m = e instanceof Error ? e.message : String(e)
        if (m !== etat.erreur) ctx.log(`météo illisible : ${m}`)
        etat = { ...etat, erreur: m }
      }
      ctx.hub.publish('meteo:etat', etat)
      ctx.events.emit('meteo', etat) // l'agenda s'en sert pour l'heure de départ
    })().finally(() => (enCours = null)))

  ctx.hub.provide('meteo:etat', () => etat)
  const intervalle = Math.max(5, Number(c.intervalleMin) || 15) * 60_000
  let essai = 0
  const timer = setInterval(() => {
    // Après un échec, on réessaie chaque minute.
    if (etat.erreur || ctx.now() - essai >= intervalle) {
      essai = ctx.now()
      void lire()
    }
  }, 60_000)
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))
  essai = ctx.now()
  void lire() // sans attendre : Orbite démarre même si Internet est coupé
}
