import webpush from 'web-push'
import type { BlocContext, Notice } from '../../../server/src/types.ts'
import { Envoyeur, nomAppareil, type Abonnement } from './envoyeur.ts'

/**
 * Bloc Notifications : Web Push vers le Mac et l'iPhone.
 * - clés VAPID créées au premier démarrage dans dataDir ; abonnements dans dataDir/abonnements.json
 * - HTTP : GET /api/b/notifications/key · POST /api/b/notifications/subscribe · POST /api/b/notifications/unsubscribe
 * - écoute ctx.events 'notify' et envoie à chaque appareil (dédoublonnage par tag, nettoyage des expirés)
 * - sujet 'notifications:etat' {appareils, journal} ; actions 'notifications' : test {id?}, oublier {id}
 * Réglages (config.blocs.notifications) : subject (mailto: ou https:), dedupeMinutes.
 * Le bloc reste dans le contrat : il ne lit aucun sujet du cœur. Sonner pour un nouvel élément « À toi »
 * (ask/fault) est le travail du cœur, qui émet alors 'notify' {tag: 'atoi:<id>'} (demande au cœur).
 */
export function register(ctx: BlocContext) {
  const cfg = ctx.blocConfig
  const subject = typeof cfg.subject === 'string' && cfg.subject ? cfg.subject : ctx.config.push?.subject ?? 'https://orbite.invalid'
  const dedupeMs = typeof cfg.dedupeMinutes === 'number' ? cfg.dedupeMinutes * 60_000 : undefined
  // Résolu à chaque envoi : les tests remplacent web-push par un faux.
  const envoyeur = new Envoyeur(ctx.dataDir, subject, (s, p, o) => webpush.sendNotification(s, p, o), { dedupeMs })

  const etat = () => ({ appareils: envoyeur.appareils(), journal: envoyeur.journal() })
  const publish = () => ctx.hub.publish('notifications:etat', etat())
  ctx.hub.provide('notifications:etat', etat)

  const send = async (n: Notice, opts?: { force?: boolean; only?: string }) => {
    const r = await envoyeur.send(n, opts)
    if (r.removed) ctx.log(`${r.removed} abonnement(s) expiré(s) retiré(s)`)
    publish()
    return r
  }

  const onNotify = (n: Notice) => {
    send(n).catch((err) => ctx.log(`envoi : ${err instanceof Error ? err.message : String(err)}`))
  }
  ctx.events.on('notify', onNotify)

  // HTTP
  ctx.app.get('/api/b/notifications/key', async () => ({ key: envoyeur.publicKey() }))
  ctx.app.post<{ Body: { subscription?: Abonnement; label?: string } & Partial<Abonnement> }>(
    '/api/b/notifications/subscribe',
    async (req, reply) => {
      const body = req.body ?? {}
      const sub = (body.subscription ?? body) as Abonnement
      try {
        const a = envoyeur.subscribe(sub, {
          label: typeof body.label === 'string' && body.label ? body.label : nomAppareil(req.headers['user-agent']),
          user: req.orbiteUser || undefined,
        })
        publish()
        return { id: a.id, label: a.label }
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message })
      }
    },
  )
  ctx.app.post<{ Body: { endpoint?: string; id?: string } }>('/api/b/notifications/unsubscribe', async (req, reply) => {
    const key = String(req.body?.id ?? req.body?.endpoint ?? '')
    if (key && envoyeur.forget(key)) publish()
    return reply.code(204).send()
  })

  // Actions (hub)
  ctx.hub.onAction('notifications', 'test', async (data: { id?: string } | undefined) => {
    const only = typeof data?.id === 'string' ? data.id : undefined
    if (!envoyeur.appareils().length) throw new Error("Aucun appareil abonné : active d'abord les notifications sur cet appareil.")
    if (only && !envoyeur.has(only)) throw new Error('Cet appareil n’est pas abonné : active les notifications ici d’abord.')
    const r = await send({ title: 'Orbite', body: 'Test : les notifications marchent sur cet appareil.', href: '#/', tag: 'notifications-test' }, { force: true, only })
    if (!r.sent && r.removed) throw new Error('L’abonnement de cet appareil avait expiré : réactive les notifications ici.')
    if (!r.sent) throw new Error("L'envoi a échoué : le service push n'a pas répondu.")
    return r
  })
  ctx.hub.onAction('notifications', 'oublier', async (data: { id?: string } | undefined) => {
    if (!data?.id || !envoyeur.forget(String(data.id))) throw new Error('Appareil introuvable (déjà oublié ?).')
    publish()
    return true
  })

  ctx.app.addHook('onClose', async () => {
    ctx.events.off('notify', onNotify)
  })
}
