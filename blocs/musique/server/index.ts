import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import { acquisition } from './acquisition.ts'
import { biblio } from './biblio.ts'
import { makeJellyfin, type Outils } from './jellyfin.ts'
import { makeLeger } from './leger.ts'
import { makeOndes } from './onde.ts'
import { ACTIONS_IA } from './lot4.ts'
import { ACTIONS } from './playlists.ts'
import { makeRepertoire } from './repertoire.ts'

/**
 * Bloc Musique : la bibliothèque de Jellyfin (./biblio.ts) et l'acquisition (./acquisition.ts).
 *
 * Réglages (config.blocs.musique, hors du dépôt) :
 *   jellyfinUrl     adresse de Jellyfin vue du serveur (défaut http://127.0.0.1:8096)
 *   utilisateur     le compte Jellyfin des favoris et des écoutes (défaut : le premier)
 *   fichierCle      un .env avec JELLYFIN_API_KEY (défaut ~/.config/orbite/jellyfin.env) ; la clé ne sort jamais du serveur
 *   racineHote      le dossier de musique sur l'hôte (défaut /mnt/nas/media/music)
 *   racineJellyfin  le même dossier vu de Jellyfin (défaut /media/music)
 *   manifestes      les playlists du majordome (défaut : dans les données du bloc)
 *   playlists       le dossier des .m3u8 (défaut racineHote/Playlists)
 *   rebatir         la commande qui refait les .m3u8 (vide = Orbite ne relance rien)
 *   claude          le programme de Claude (défaut ~/.local/bin/claude, sinon celui du PATH)
 *   spotify         le script dont l'import se sert (vide : pas d’import Spotify)
 */

const SANS_CLE = 'La clé de Jellyfin manque : la bibliothèque de musique est fermée.'
const MINUTE = 60_000

function lireCle(fichier: string): string | null {
  try {
    const m = /^\s*(?:export\s+)?JELLYFIN_API_KEY\s*=\s*(.*?)\s*$/m.exec(readFileSync(fichier, 'utf8'))
    return m?.[1].replace(/^(["'])(.*)\1$/, '$2') || null
  } catch {
    return null
  }
}

/** Sans clé : chaque route et chaque action répond la même erreur claire, et le reste d'Orbite n'y voit rien. */
function ferme(ctx: BlocContext): Outils {
  const refuse = async (): Promise<never> => {
    throw new Error(SANS_CLE)
  }
  for (const r of ['accueil', 'artistes', 'albums', 'titres', 'aimes', 'playlists', 'artiste/:id', 'album/:id', 'playlist/:id', 'flux/:id', 'pochette/:id', 'onde/:id', 'ia/suggestions/:id', 'mix', 'paroles/:id', 'planete']) {
    ctx.app.get(`/api/b/musique/${r}`, async (_req, reply) => reply.code(503).send({ error: SANS_CLE }))
  }
  ctx.app.post('/api/b/musique/radio', async (_req, reply) => reply.code(503).send({ error: SANS_CLE }))
  ctx.app.post('/api/b/musique/melange', async (_req, reply) => reply.code(503).send({ error: SANS_CLE }))
  ctx.app.post('/api/b/musique/playlists/apercu', async (_req, reply) => reply.code(503).send({ error: SANS_CLE }))
  for (const a of ['aimer', 'joue', ...ACTIONS, ...ACTIONS_IA]) ctx.hub.onAction('musique', a, refuse)
  return { chercherIci: refuse, trouver: refuse, piste: refuse, signalerFichier: refuse, attendreFichier: refuse }
}

function ouvre(ctx: BlocContext, cle: string, reglage: (nom: string, defaut: string) => string): Outils {
  const jf = makeJellyfin({
    base: reglage('jellyfinUrl', 'http://127.0.0.1:8096'),
    cle,
    utilisateur: reglage('utilisateur', ''),
    fetch: ctx.fetch,
  })
  const rep = makeRepertoire({ jf, fichier: join(ctx.dataDir, 'repertoire.json'), now: ctx.now, log: ctx.log })
  const racineHote = reglage('racineHote', '/mnt/nas/media/music').replace(/\/+$/, '')

  // Le répertoire se charge et se relit derrière : le démarrage ne l'attend jamais.
  const relis = () => rep.rafraichir().catch((e: unknown) => ctx.log(`répertoire non relu : ${e instanceof Error ? e.message : String(e)}`))
  const charge = rep.charge().catch(() => {})
  const depart = setTimeout(() => void charge.then(() => (rep.vieux() ? relis() : undefined)), 5000)
  const ronde = setInterval(() => {
    if (rep.vieux()) void relis()
    else void rep.nouveautes().catch(() => {})
  }, 10 * MINUTE)
  depart.unref()
  ronde.unref()
  ctx.app.addHook('onClose', async () => {
    clearTimeout(depart)
    clearInterval(ronde)
    rep.arrete()
  })

  return biblio({
    ctx,
    jf,
    rep,
    ondes: makeOndes({ dir: join(ctx.dataDir, 'ondes'), run: ctx.run, now: ctx.now }),
    leger: makeLeger({ dir: join(ctx.dataDir, 'legeres'), run: ctx.run, now: ctx.now }),
    racineHote,
    racineJellyfin: reglage('racineJellyfin', '/media/music').replace(/\/+$/, ''),
    manifestes: reglage('manifestes', join(ctx.dataDir, 'manifestes')),
    playlists: reglage('playlists', join(racineHote, 'Playlists')),
    rebatir: reglage('rebatir', ''),
    claude: reglage('claude', ''),
    spotify: reglage('spotify', ''),
  })
}

export async function register(ctx: BlocContext) {
  const reglage = (nom: string, defaut: string) => {
    const v = ctx.blocConfig[nom]
    return typeof v === 'string' && v.trim() ? v.trim() : defaut
  }
  const cle = lireCle(reglage('fichierCle', join(homedir(), '.config/orbite/jellyfin.env')))
  if (!cle) ctx.log(SANS_CLE)
  await acquisition(ctx, cle ? ouvre(ctx, cle, reglage) : ferme(ctx))
}
