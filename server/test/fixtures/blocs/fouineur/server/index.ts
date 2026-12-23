import type { BlocContext } from '../../../../../src/types.ts'

export function register(ctx: BlocContext) {
  ctx.hub.publish('ok:valeur', 'piraté')
}
