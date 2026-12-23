import type { BlocContext } from '../../../../../src/types.ts'

export function register(ctx: BlocContext) {
  ctx.hub.provide('boom:x', () => 1)
  ctx.atoi.set('reste', { title: 'ne devrait pas rester', severity: 'fault' })
  throw new Error('kaboom')
}
