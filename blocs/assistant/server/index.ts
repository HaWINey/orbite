/**
 * Bloc Assistant : parler à Orbite. Le serveur écoute (dictée, sur place) et comprend (Claude, par l'abonnement) ;
 * l'écran lance les ordres, car la musique joue dans la page.
 *
 * - sujet 'assistant:etat' (Etat)
 * - actions 'assistant' : chauffer (charge la dictée), demander (Demande → Reponse)
 * - POST /api/b/assistant/ecouter?mots= (corps application/octet-stream, le son) → { texte }. Le son est effacé aussitôt lu.
 * Réglages (config.blocs.assistant) : modele (Claude). La dictée s'installe avec scripts/voix.sh.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import { makeDemande } from '../../../server/src/partage/ia.ts'
import type { Etat } from '../types.ts'
import { comprendre, lireDemande } from './comprendre.ts'
import { Voix, type Lance } from './voix.ts'

const SON_MAX = 25 * 1024 * 1024

export async function register(ctx: BlocContext, lance?: Lance) {
  const sons = join(ctx.dataDir, 'sons')
  await mkdir(sons, { recursive: true })
  // Un arrêt en pleine dictée peut en laisser un.
  for (const f of await readdir(sons)) await rm(join(sons, f), { force: true })

  const voix = new Voix(join(ctx.dataDir, 'voix'), ctx.log, lance)
  const ia = makeDemande({
    run: ctx.run, log: ctx.log, dossier: join(ctx.dataDir, 'vide'), delai: 60_000,
    modele: typeof ctx.blocConfig.modele === 'string' ? ctx.blocConfig.modele : 'claude-sonnet-5-6',
  })

  ctx.hub.provide('assistant:etat', (): Etat => ({ voix: voix.installee() }))
  ctx.hub.onAction('assistant', 'chauffer', () => (voix.chauffer(), true))
  ctx.hub.onAction('assistant', 'demander', (d) => comprendre(ia, lireDemande(d), ctx.now()))

  await ctx.app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: SON_MAX }, (_req, body, done) => done(null, body))
    scope.post<{ Querystring: { mots?: string } }>('/api/b/assistant/ecouter', { bodyLimit: SON_MAX }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ error: 'L’enregistrement est vide.' })
      const f = join(sons, randomUUID())
      try {
        await writeFile(f, req.body, { mode: 0o600 })
        return { texte: await voix.lire(f, String(req.query.mots ?? '').slice(0, 600)) }
      } catch (e) {
        // Rendu, pas envoyé d'ici : le son est effacé avant que la réponse parte.
        reply.code(500)
        return { error: e instanceof Error ? e.message : 'La dictée n’a pas marché.' }
      } finally {
        await rm(f, { force: true })
      }
    })
  })
  ctx.app.addHook('onClose', async () => voix.fermer())
}
