import type { BlocContext } from '../../../../../src/types.ts'

export function register(ctx: BlocContext) {
  ctx.hub.provide('ok:valeur', () => ({ v: 42, reglage: ctx.blocConfig.reglage ?? null }))
  ctx.hub.onAction('ok', 'double', async (data: { n: number }) => data.n * 2)
  ctx.atoi.set('bonjour', { title: 'Le bloc ok te salue', severity: 'caution' })
  ctx.app.get('/api/b/ok/ping', async () => ({ pong: true, dataDir: ctx.dataDir }))
}
