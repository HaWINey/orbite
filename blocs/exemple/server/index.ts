import type { BlocContext } from '../../../server/src/types.ts'

/**
 * Bloc d'exemple : il prouve le contrat du cœur.
 * - sujet 'exemple:compteur' {n} : instantané + publication à chaque tic
 * - actions 'exemple' : reset, signaler (crée un élément « À toi »), effacer
 * - route HTTP GET /api/b/exemple/compteur
 * Éteint par défaut (bloc.json "enabled": false) ; l'allumer : config.blocs.exemple.enabled = true.
 */
export function register(ctx: BlocContext) {
  let n = Number(ctx.blocConfig.depart ?? 0)
  const publish = () => ctx.hub.publish('exemple:compteur', { n })

  ctx.hub.provide('exemple:compteur', () => ({ n }))
  const timer = setInterval(() => {
    n++
    publish()
  }, Number(ctx.blocConfig.intervalle ?? 1000))
  timer.unref()
  ctx.app.addHook('onClose', async () => clearInterval(timer))

  ctx.hub.onAction('exemple', 'reset', async () => {
    n = 0
    publish()
    return { n }
  })
  ctx.hub.onAction('exemple', 'signaler', async () => {
    ctx.atoi.set('demo', {
      title: 'Le compteur veut ton attention',
      detail: `Il est rendu à ${n}.`,
      severity: 'ask',
      actions: [
        { label: 'Effacer', topic: 'exemple', action: 'effacer', primary: true },
        { label: 'Remettre à zéro', topic: 'exemple', action: 'reset', confirm: 'Remettre le compteur à zéro ?' },
      ],
    })
    ctx.notify({ title: 'Exemple', body: 'Le compteur veut ton attention.', href: '#/', tag: 'exemple' })
    return true
  })
  ctx.hub.onAction('exemple', 'effacer', async () => {
    ctx.atoi.set('demo', null)
    return true
  })

  ctx.app.get('/api/b/exemple/compteur', async () => ({ n }))
}
