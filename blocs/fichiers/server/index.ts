/**
 * Bloc Fichiers : naviguer dans le NAS et le serveur, voir, envoyer, télécharger, et ranger ce que Claude a fait.
 *
 * - sujet 'fichiers:etat' : Etat (endroits et espace libre, favoris, récents)
 * - actions 'fichiers' : favori {chemin, on}, vu {chemin}, dossier {dossier, nom}, reel {chemins},
 *   enregistrer {session, path, dossier, projet?} (un document d'une conversation Claude → un dossier, retenu pour ce projet)
 * - GET /api/b/fichiers/liste | brut | vignette | archive | zip ?chemin= ; POST /api/b/fichiers/envoyer?dossier=&nom=&id=&debut=&total=
 *   (un morceau ; GET envoi?dossier=&id= dit où reprendre)
 *
 * - organiser.ts : deplacer | copier {chemins, dossier}, renommer {dossier, paires}, remettre {faits}, jeter {chemins},
 *   restaurer | effacer {ids}, arreter {id} ; GET corbeille
 * - bureau.ts : ouvrir {chemin, version?, origine}, branche {jeton} (Word, Excel, PowerPoint) ; versions.ts : GET versions?chemin=,
 *   revenir {chemin, version}
 * - recherche.ts : GET chercher?q= (noms partout, texte des documents du NAS), action indexer
 *
 * Rien n'est jamais écrasé ; supprimer = corbeille. Barrières : acces.ts.
 * Réglages : racines (DefRacine[]), envoiMo (51200), vignettesMo (3072), indexHeures (3 ; 0 = pas de parcours régulier),
 * bureau (Reglages de bureau.ts ; absent : Word et Excel ne s'ouvrent pas).
 */
import { spawn } from 'node:child_process'
import { constants, createReadStream, existsSync, readFileSync } from 'node:fs'
import { access, copyFile, lstat, mkdir, open, opendir, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import type { FastifyReply } from 'fastify'
import type { BlocContext } from '../../../server/src/types.ts'
import { previewHeaders, safeFileName } from '../../../server/src/partage/fichiers.ts'
import { Acces, cache, ErreurFichier, RACINES, type DefRacine, type Lieu } from './acces.ts'
import { bureau, type Reglages } from './bureau.ts'
import { libre, organiser } from './organiser.ts'
import { Recherche } from './recherche.ts'
import { extDe, genreDe, joindre, nomDe, parentDe, RECU, type Entree, type Etat, type Fait, type Liste, type Resultats, type Trouve } from './types.ts'
import { Versions } from './versions.ts'
import { TAILLES, Vignettes } from './vignettes.ts'

const ZIP = fileURLToPath(new URL('./zip.py', import.meta.url))
/** Les seuls types servis tels quels ; tout le reste sort en texte simple ou en téléchargement. */
const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', insp: 'image/jpeg', thm: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp4: 'video/mp4', m4v: 'video/mp4', lrv: 'video/mp4', insv: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg',
  pdf: 'application/pdf', html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
}

export type DocRequest = { session: string; path: string; done: (reel: string) => void; fail: (e: Error) => void }
type Memoire = { favoris: string[]; recents: string[]; rangement: Record<string, string>; partiels: Array<{ path: string; at: number }> }

/** Un nouveau fichier, sans jamais prendre le nom d'un autre. */
async function sansEcraser(dir: string, brut: string, essayer: (path: string) => Promise<void>): Promise<string> {
  const nom = safeFileName(brut)
  if (cache(nom)) throw new ErreurFichier(400, 'Ce nom est réservé aux fichiers protégés : change-le.')
  return libre(dir, nom, essayer)
}

export async function register(ctx: BlocContext): Promise<void> {
  const cfg = ctx.blocConfig
  const racines = (Array.isArray(cfg.racines) ? (cfg.racines as DefRacine[]) : RACINES).filter((r) => existsSync(r.path))
  const acces = new Acces(racines)
  const vignettes = new Vignettes(join(ctx.dataDir, 'vignettes'), ctx.run, Number(cfg.vignettesMo ?? 3072) * 1024 ** 2)

  /* ---------- Favoris et récents ---------- */

  const fiche = join(ctx.dataDir, 'memoire.json')
  let mem: Memoire = { favoris: [], recents: [], rangement: {}, partiels: [] }
  try {
    mem = { ...mem, ...JSON.parse(readFileSync(fiche, 'utf8')) }
  } catch {
    /* première fois */
  }
  let ecriture = Promise.resolve()
  const garder = () => {
    const texte = JSON.stringify(mem)
    ecriture = ecriture.then(async () => {
      await writeFile(`${fiche}.tmp`, texte, { mode: 0o600 })
      await rename(`${fiche}.tmp`, fiche)
    }).catch((e) => ctx.log(`mémoire : ${(e as Error).message}`))
    return ecriture
  }
  const index = new Recherche(ctx, join(ctx.dataDir, 'index.db'), racines)
  const partiel = async (path: string, on: boolean) => {
    mem.partiels = [...mem.partiels.filter((x) => x.path !== path), ...(on ? [{ path, at: Date.now() }] : [])]
    await garder()
  }
  const versions = new Versions(acces, partiel)
  const org = organiser(ctx, acces, {
    publier: () => publier(),
    async suivre(faits, dossiers) {
      const passer = (c: string) => {
        for (const f of faits) if (c === f.de || c.startsWith(f.de + '/')) return f.vers === null ? null : f.vers + c.slice(f.de.length)
        return c
      }
      if (faits.length) {
        mem.favoris = mem.favoris.map(passer).filter((c) => c !== null)
        mem.recents = mem.recents.map(passer).filter((c) => c !== null)
        mem.rangement = Object.fromEntries(Object.entries(mem.rangement).flatMap(([k, c]) => ((c = passer(c)!) ? [[k, c]] : [])))
        await garder()
        await versions.suivre(faits.filter((f): f is Fait => f.vers !== null)).catch((e) => ctx.log(`versions : ${e.message}`))
      }
      void index.relire(dossiers)
      await publier()
    },
    partiel,
  })
  const etat = async (): Promise<Etat> => ({
    racines: await Promise.all(
      racines.map(async (r) => {
        const s = await statfs(r.path).catch(() => null)
        return { id: r.id, label: r.label, total: s ? s.blocks * s.bsize : 0, libre: s ? s.bavail * s.bsize : 0 }
      }),
    ),
    favoris: mem.favoris,
    recents: mem.recents,
    rangement: mem.rangement,
    travaux: org.travaux(),
    corbeille: await org.combien(),
  })
  const publier = async () => ctx.hub.publish('fichiers:etat', await etat())
  ctx.hub.provide('fichiers:etat', etat)
  const on = (a: string, fn: (d: any) => unknown) => ctx.hub.onAction('fichiers', a, fn)
  on('favori', async (d) => {
    const chemin = String(d?.chemin ?? '')
    if (d?.on) await acces.resoudre(chemin)
    mem.favoris = [...mem.favoris.filter((x) => x !== chemin), ...(d?.on ? [chemin] : [])].slice(-40)
    await garder()
    await publier()
  })
  on('vu', async (d) => {
    const { chemin } = await acces.fichier(d?.chemin)
    mem.recents = [chemin, ...mem.recents.filter((x) => x !== chemin)].slice(0, 12)
    await garder()
    await publier()
  })

  /* ---------- Donner à Claude, ranger ce qu'il a fait ---------- */

  on('reel', async (d) => {
    if (!Array.isArray(d?.chemins) || d.chemins.length > 50) throw new Error('Choisis de 1 à 50 fichiers.')
    return Promise.all(d.chemins.map(async (c: unknown) => ({ nom: nomDe(String(c)), path: (await acces.resoudre(c)).reel })))
  })
  on('dossier', async (d) => {
    const l = await acces.destination(d?.dossier)
    const nom = safeFileName(String(d?.nom ?? ''))
    if (!String(d?.nom ?? '').trim() || cache(nom)) throw new Error('Donne un autre nom au dossier.')
    await mkdir(join(l.reel, nom)).catch((e) => {
      throw e.code === 'EEXIST' ? new Error('Ce nom existe déjà ici.') : e.code === 'EACCES' ? new Error('Orbite n’a pas la permission d’écrire ici.') : e
    })
    void index.relire([l.chemin])
    return { chemin: joindre(l.chemin, nom) }
  })
  on('enregistrer', async (d) => {
    const reel = await new Promise<string>((done, fail) => {
      const q: DocRequest = { session: String(d?.session ?? ''), path: String(d?.path ?? ''), done, fail }
      if (!ctx.events.emit('claude:document', q)) fail(new Error('Le bloc Claude est éteint.'))
    })
    if (d?.dossier === RECU) {
      const p = await acces.destination(parentDe(RECU))
      await mkdir(join(p.reel, nomDe(RECU)), { recursive: true })
    }
    const l = await acces.destination(d?.dossier)
    const nom = await sansEcraser(l.reel, nomDe(reel), (p) => copyFile(reel, p, constants.COPYFILE_EXCL))
    if (typeof d?.projet === 'string' && d.projet) {
      mem.rangement[d.projet.slice(0, 500)] = l.chemin
      await garder()
      await publier()
    }
    void index.relire([l.chemin])
    return { chemin: joindre(l.chemin, nom) }
  })

  /* ---------- Lire ---------- */

  const refuse = (reply: FastifyReply, e: unknown) => {
    if (e instanceof ErreurFichier) return reply.code(e.status).send({ error: e.message })
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'EACCES' || code === 'EPERM') return reply.code(403).send({ error: 'Orbite n’a pas la permission de faire ça ici.' })
    if (code === 'ENOSPC') return reply.code(507).send({ error: 'Il n’y a plus de place ici.' })
    ctx.log(`erreur : ${(e as Error).message}`)
    return reply.code(500).send({ error: 'Ça n’a pas marché. Réessaie.' })
  }
  type Q = { Querystring: { chemin?: string; t?: string; telecharger?: string } }

  async function lister(l: Lieu): Promise<Entree[]> {
    const noms = await readdir(l.reel)
    const out: Entree[] = []
    let i = 0
    await Promise.all(
      Array.from({ length: 32 }, async () => {
        while (i < noms.length) {
          const nom = noms[i++]
          const v = await acces.visible(l, nom)
          if (v) out.push({ nom, genre: v.dossier ? 'dossier' : genreDe(nom), taille: v.dossier ? 0 : v.taille, mtime: Math.round(v.mtime) })
        }
      }),
    )
    return out
  }

  ctx.app.get<Q>('/api/b/fichiers/liste', async (req, reply) => {
    try {
      const l = await acces.resoudre(req.query.chemin)
      const fichier = (await stat(l.reel)).isFile()
      const d = fichier ? await acces.dossier(parentDe(l.chemin)) : l
      const r: Liste = { chemin: d.chemin, ecriture: d.ecriture && (await access(d.reel, constants.W_OK).then(() => true, () => false)), entrees: await lister(d), ...(fichier ? { fichier: nomDe(l.chemin) } : {}) }
      void index.relire([d.chemin]) // un fichier arrivé d'ailleurs (Mac, téléphone) : trouvable dès qu'on l'a vu
      return reply.header('Cache-Control', 'no-store').send(r)
    } catch (e) {
      return refuse(reply, e)
    }
  })

  ctx.app.get<Q>('/api/b/fichiers/brut', async (req, reply) => {
    try {
      const f = await acces.fichier(req.query.chemin)
      const nom = nomDe(f.chemin)
      const genre = genreDe(nom)
      const type = TYPES[extDe(nom)] ?? (['texte', 'markdown', 'csv'].includes(genre) ? 'text/plain; charset=utf-8' : undefined)
      const joint = !!req.query.telecharger || !type
      const h: Record<string, string | number> = {
        ...previewHeaders(genre === 'html' ? 'html' : genre === 'image' ? 'image' : genre),
        'Cache-Control': 'private, no-cache',
        'Accept-Ranges': 'bytes',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Disposition': `${joint ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nom).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
      }
      reply.type(joint ? 'application/octet-stream' : type!)
      // Une plage à la fois : c'est ce que demandent les lecteurs vidéo (Safari l'exige).
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
      if (m && (m[1] || m[2]) && f.taille > 0) {
        const debut = m[1] ? Number(m[1]) : Math.max(0, f.taille - Number(m[2]))
        const fin = m[1] && m[2] ? Math.min(Number(m[2]), f.taille - 1) : f.taille - 1
        if (debut > fin) return reply.code(416).headers({ 'Content-Range': `bytes */${f.taille}` }).send()
        reply.code(206).headers({ ...h, 'Content-Range': `bytes ${debut}-${fin}/${f.taille}`, 'Content-Length': fin - debut + 1 })
        return reply.send(createReadStream(f.reel, { start: debut, end: fin }))
      }
      return reply.headers({ ...h, 'Content-Length': f.taille }).send(createReadStream(f.reel))
    } catch (e) {
      return refuse(reply, e)
    }
  })

  ctx.app.get<Q>('/api/b/fichiers/vignette', async (req, reply) => {
    try {
      const f = await acces.fichier(req.query.chemin)
      const t = TAILLES.includes(Number(req.query.t)) ? Number(req.query.t) : TAILLES[0]
      const out = await vignettes.pour(f, t, () => req.raw.socket.destroyed)
      if (!out) return reply.code(404).header('Cache-Control', 'no-store').send({ error: 'Pas d’aperçu pour ce fichier.' })
      return reply
        .headers({ 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' })
        .type('image/webp')
        .send(createReadStream(out))
    } catch (e) {
      return refuse(reply, e)
    }
  })

  ctx.app.get<Q>('/api/b/fichiers/archive', async (req, reply) => {
    try {
      const f = await acces.fichier(req.query.chemin)
      const r = await ctx.run('python3', ['-I', ZIP, 'liste', f.reel], { timeout: 20_000 })
      if (r.code !== 0) throw new ErreurFichier(415, 'Ce zip est abîmé ou protégé.')
      return reply.send(JSON.parse(r.stdout))
    } catch (e) {
      return refuse(reply, e)
    }
  })

  /** Tous les fichiers visibles d'un dossier, un à la fois (un gros dossier ne tient jamais en mémoire). */
  async function* parcourir(l: Lieu, prefixe: string): AsyncGenerator<string> {
    for await (const e of await opendir(l.reel)) {
      if (cache(e.name) || e.isSymbolicLink()) continue
      if (e.isDirectory()) yield* parcourir({ ...l, reel: join(l.reel, e.name) }, `${prefixe}/${e.name}`)
      else if (e.isFile()) yield JSON.stringify([join(l.reel, e.name), `${prefixe}/${e.name}`]) + '\n'
    }
  }
  ctx.app.get<Q>('/api/b/fichiers/zip', async (req, reply) => {
    try {
      const d = await acces.dossier(req.query.chemin)
      if (!d.chemin.includes('/')) throw new ErreurFichier(400, 'Choisis un dossier plus petit.')
      const p = spawn('nice', ['-n', '10', 'python3', '-I', ZIP, 'ecrire'], { stdio: ['pipe', 'pipe', 'ignore'] })
      p.on('error', (e) => p.stdout.destroy(e))
      reply.raw.on('close', () => p.kill())
      void pipeline(Readable.from(parcourir(d, nomDe(d.chemin))), p.stdin).catch(() => p.kill())
      reply.headers({ 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nomDe(d.chemin))}.zip`, 'Cache-Control': 'no-store' })
      return reply.type('application/zip').send(p.stdout)
    } catch (e) {
      return refuse(reply, e)
    }
  })

  /* ---------- Word, Excel, PowerPoint, et les anciennes versions ---------- */

  const change = (chemin: string) => void index.relire([parentDe(chemin)])
  const office = cfg.bureau ? await bureau(ctx, acces, versions, cfg.bureau as Reglages, change) : null
  if (!office) on('ouvrir', () => { throw new Error('Word, Excel et PowerPoint ne sont pas branchés ici. Télécharge-le, ou donne-le à Claude.') })
  on('revenir', async (d) => {
    const l = await versions.revenir(d?.chemin, d?.version)
    office?.revenu(l.reel)
    change(l.chemin)
  })
  ctx.app.get<Q>('/api/b/fichiers/versions', async (req, reply) => {
    try {
      return reply.header('Cache-Control', 'no-store').send({ versions: await versions.liste(await acces.fichier(req.query.chemin)) })
    } catch (e) {
      return refuse(reply, e)
    }
  })

  /* ---------- Corbeille et recherche ---------- */

  ctx.app.get('/api/b/fichiers/corbeille', async (_req, reply) => {
    try {
      return reply.header('Cache-Control', 'no-store').send({ jetes: await org.contenu() })
    } catch (e) {
      return refuse(reply, e)
    }
  })
  ctx.app.get<{ Querystring: { q?: string } }>('/api/b/fichiers/chercher', async (req, reply) => {
    try {
      const q = String(req.query.q ?? '').trim().slice(0, 200)
      if (q.length < 2) throw new ErreurFichier(400, 'Écris au moins 2 lettres.')
      const b = await index.chercher(q)
      // L'index peut être en retard : chaque résultat repasse par les barrières et doit encore exister.
      const vrai = async (chemin: string, extrait?: string): Promise<Trouve | null> => {
        try {
          const st = await stat((await acces.resoudre(chemin)).reel)
          return { chemin, genre: st.isDirectory() ? 'dossier' : genreDe(nomDe(chemin)), taille: st.isDirectory() ? 0 : st.size, mtime: Math.round(st.mtimeMs), ...(extrait ? { extrait } : {}) }
        } catch {
          return null
        }
      }
      const r: Resultats = {
        noms: (await Promise.all(b.noms.map((c) => vrai(c)))).filter((x) => x !== null).slice(0, 100),
        textes: (await Promise.all(b.textes.map((x) => vrai(x.chemin, x.extrait)))).filter((x) => x !== null),
        index: b.index,
      }
      return reply.header('Cache-Control', 'no-store').send(r)
    } catch (e) {
      return refuse(reply, e)
    }
  })
  on('indexer', () => void index.actualiser())

  /* ---------- Envoyer ---------- */

  // Par morceaux, dans un fichier caché du dossier d'arrivée ; le vrai nom n'apparaît qu'à la fin. Une coupure se reprend
  // où elle en était : le même fichier renvoyé au même endroit porte le même `id`.
  const max = Number(cfg.envoiMo ?? 51200) * 1024 ** 2
  const occupes = new Set<string>()
  const morceau = (l: Lieu, id: unknown) => {
    if (typeof id !== 'string' || !/^[0-9a-f]{16,64}$/.test(id)) throw new ErreurFichier(400, 'Envoi invalide.')
    return join(l.reel, `.orbite-${id}.part`)
  }
  const deja = async (p: string) => (await lstat(p).catch(() => null))?.size ?? 0
  ctx.app.get<{ Querystring: { dossier?: string; id?: string } }>('/api/b/fichiers/envoi', async (req, reply) => {
    try {
      const p = morceau(await acces.destination(req.query.dossier), req.query.id)
      return reply.header('Cache-Control', 'no-store').send({ recu: await deja(p) })
    } catch (e) {
      return refuse(reply, e)
    }
  })
  await ctx.app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload))
    type E = { Querystring: { dossier?: string; nom?: string; id?: string; debut?: string; total?: string } }
    scope.post<E>('/api/b/fichiers/envoyer', { bodyLimit: 64 * 1024 ** 2 }, async (req, reply) => {
      let p = ''
      try {
        const l = await acces.destination(req.query.dossier)
        const tmp = morceau(l, req.query.id)
        const total = Number(req.query.total)
        if (!Number.isSafeInteger(total) || total < 0) throw new ErreurFichier(400, 'Envoi invalide.')
        if (total > max) throw new ErreurFichier(413, 'Fichier trop gros.')
        if (cache(safeFileName(String(req.query.nom ?? '')))) throw new ErreurFichier(400, 'Ce nom est réservé aux fichiers protégés : change-le.')
        if (occupes.has(tmp)) throw new ErreurFichier(409, 'Le morceau précédent finit d’arriver.')
        occupes.add((p = tmp))
        let n = await deja(tmp)
        if (Number(req.query.debut) !== n) throw new ErreurFichier(409, 'L’envoi reprend ailleurs.')
        if (!n && !mem.partiels.some((x) => x.path === tmp)) {
          mem.partiels.push({ path: tmp, at: Date.now() })
          await garder()
        }
        const f = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o664)
        try {
          for await (const c of (req.body as Readable | undefined) ?? []) {
            if (n + c.length > total) throw new ErreurFichier(400, 'Le fichier a changé pendant l’envoi.')
            await f.writeFile(c)
            n += c.length
          }
          if (n === total) await f.sync()
        } finally {
          await f.close()
        }
        if (n < total) return { recu: n }
        // Réserve le nom (jamais celui d'un autre), puis y met le fichier complet d'un coup.
        const nom = await sansEcraser(l.reel, String(req.query.nom ?? ''), (x) => writeFile(x, '', { flag: 'wx', mode: 0o664 }))
        await rename(tmp, join(l.reel, nom))
        mem.partiels = mem.partiels.filter((x) => x.path !== tmp)
        await garder()
        void index.relire([l.chemin])
        return { recu: n, chemin: joindre(l.chemin, nom) }
      } catch (e) {
        return refuse(reply, e)
      } finally {
        if (p) occupes.delete(p)
      }
    })
  })
  /** Les envois abandonnés depuis une semaine. */
  const vieux = async () => {
    const limite = Date.now() - 7 * 86_400_000
    const l = mem.partiels.filter((x) => x.at < limite && /\/\.orbite-[0-9a-f]+\.(part|copie)$/.test(x.path))
    if (!l.length) return
    for (const x of l) await rm(x.path, { recursive: true, force: true })
    mem.partiels = mem.partiels.filter((x) => !l.includes(x))
    await garder()
  }

  const timer = setInterval(() => void Promise.all([vignettes.menage(), vieux()]).catch((e) => ctx.log(`ménage : ${e.message}`)), 6 * 3600_000)
  timer.unref()
  const heures = Number(cfg.indexHeures ?? 3)
  const indexer = async (reprendre = false) => {
    const vieux = Date.now() - (await index.at()) > heures * 3600_000 - 60_000
    if (vieux || reprendre) await index.actualiser(vieux)
  }
  // Pas au démarrage même : Orbite d'abord. Si le dernier parcours est récent, seule la lecture des documents reprend où elle en était.
  const depart = heures > 0 ? setTimeout(() => void indexer(true).catch(() => {}), 20_000).unref() : undefined
  const regulier = heures > 0 ? setInterval(() => void indexer().catch(() => {}), 1800_000).unref() : undefined
  ctx.app.addHook('onClose', async () => {
    clearInterval(timer)
    clearTimeout(depart)
    clearInterval(regulier)
    office?.fermer()
    await org.fermer()
    await index.fermer()
    await ecriture
  })
}
