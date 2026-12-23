import { join } from 'node:path'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Piste } from '../types.ts'
import type { Acquis, Jellyfin } from './jellyfin.ts'
import { ErreurJellyfin, lireId } from './jellyfin.ts'
import { makeClaude } from './claude.ts'
import { makeEcoutes } from './ecoutes.ts'
import { makeIa } from './ia.ts'
import { Refus } from './manifestes.ts'
import type { Rng } from './melange.ts'
import { makeMix } from './mix.ts'
import { makeParoles } from './paroles.ts'
import { makePlanete } from './planete.ts'
import type { Playlists } from './playlists.ts'
import { makeRadio } from './radio.ts'
import type { Fiche, Repertoire } from './repertoire.ts'

/** Le lot 4 (CONTRAT.md) : branche l'IA, la radio, le mix, les paroles et la planète. */

export const ACTIONS_IA = ['iaSuggerer', 'iaJuger', 'iaPlaylist']

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>
type Deps = {
  ctx: BlocContext
  jf: Jellyfin
  rep: Repertoire
  playlists: Playlists
  rng: Rng
  claude: string
  lit(chemin: string, fn: (req: Req, reply: FastifyReply) => Promise<unknown>): void
  erreur(reply: FastifyReply, e: unknown): FastifyReply
  piste(id: string): Promise<Piste | null>
  dePistes(l: readonly Fiche[]): Promise<Piste[]>
  /** Le fichier d'une piste, vu de l'hôte. */
  chemin(id: string): Promise<string>
  catalogue(): Acquis['catalogue'] | null
}

export function makeLot4(d: Deps) {
  const { ctx, jf, rep, rng, dePistes } = d
  const { now, log } = ctx
  const dir = join(ctx.dataDir, 'ia')
  const ecoutes = makeEcoutes({ jf, now })
  const claude = makeClaude({ run: ctx.run, now, log, dossier: join(dir, 'vide'), programme: d.claude })
  const ia = makeIa({ dir, claude, playlists: d.playlists, rep, ecoutes, dePistes, now, log })
  const mix = makeMix({ dir, claude, rep, ecoutes, dePistes, now, log, rng })
  const radio = makeRadio({ jf, rep, ecoutes, dePistes, catalogue: d.catalogue, rng })
  const paroles = makeParoles({ dir: join(ctx.dataDir, 'paroles'), fetch: ctx.fetch, run: ctx.run, now, log })
  const planete = makePlanete({ jf, ecoutes, now })
  ctx.app.addHook('onClose', async () => mix.arrete())

  d.lit('/ia/suggestions/:id', (req) => ia.suggestions(req.params.id))
  // send(null) enverrait un corps vide : la page attend du JSON.
  d.lit('/mix', async (_req, reply) => reply.type('application/json; charset=utf-8').send(JSON.stringify(await mix.lis())))
  d.lit('/planete', () => planete.lis())
  d.lit('/paroles/:id', async (req) => {
    const id = lireId(req.params.id)
    if (!id) throw new Refus('Id invalide.')
    const f = rep.fiche(id) ?? (await d.piste(id))
    if (!f) throw new ErreurJellyfin('Cette piste n’est pas dans la bibliothèque.', 404)
    return paroles.lis(id, await d.chemin(id), f)
  })
  ctx.app.post('/api/b/musique/radio', async (req, reply) => {
    try {
      return await radio(req.body)
    } catch (e) {
      return d.erreur(reply, e)
    }
  })

  type Data = Record<string, unknown> | null | undefined
  const actions: Record<string, [(x: Data) => Promise<unknown>, string]> = {
    iaSuggerer: [ia.suggerer, 'Les suggestions n’ont pas pu être faites.'],
    iaJuger: [ia.juger, 'Ton choix n’a pas pu être gardé.'],
    iaPlaylist: [ia.playlist, 'La playlist n’a pas pu être faite.'],
  }
  for (const [nom, [fn, phrase]] of Object.entries(actions)) {
    ctx.hub.onAction('musique', nom, async (x: Data) => {
      try {
        return await fn(x)
      } catch (e) {
        throw d.playlists.refus(nom, e, phrase)
      }
    })
  }

  return {
    /** Une écoute ou un cœur de plus : la planète et le profil se referont derrière. */
    vieillis() {
      ecoutes.vieillis()
      planete.vieillis()
    },
    /** Pour les tests. */
    matin: mix.matin,
  }
}
