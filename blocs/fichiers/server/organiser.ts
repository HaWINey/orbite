/**
 * Renommer, déplacer, copier, jeter, restaurer. Rien n'écrase jamais rien : le nom d'arrivée est réservé d'abord.
 * La corbeille est sur le même disque que l'objet : <zone>/.orbite-corbeille/<id>/<nom> et sa fiche <id>.json.
 * Rien ne s'efface tout seul ; seule l'action `effacer` supprime pour de bon, et seulement dans une corbeille.
 */
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { BlocContext } from '../../../server/src/types.ts'
import { safeFileName } from '../../../server/src/partage/fichiers.ts'
import { cache, ErreurFichier, type Acces, type Lieu } from './acces.ts'
import { genreDe, joindre, nomDe, parentDe, type Bilan, type Fait, type Jete, type Travail } from './types.ts'

export const CORBEILLE = '.orbite-corbeille'
const code = (e: unknown) => (e as NodeJS.ErrnoException).code

/** « plan.pdf », puis « plan-2.pdf », « plan-3.pdf »… : `essayer` doit refuser (EEXIST) un nom déjà pris. */
export async function libre(dir: string, nom: string, essayer: (path: string) => Promise<unknown>, dossier = false): Promise<string> {
  const ext = dossier ? '' : extname(nom)
  const tige = ext ? nom.slice(0, -ext.length) : nom
  for (let i = 1; i <= 500; i++) {
    const n = i === 1 ? nom : `${tige}-${i}${ext}`
    try {
      await essayer(join(dir, n))
      return n
    } catch (e) {
      if (code(e) !== 'EEXIST') throw e
    }
  }
  throw new ErreurFichier(409, `Trop de fichiers s’appellent « ${nom} » ici.`)
}

/** Met `path` à sa place en un coup : réserve le nom (vide), puis renomme par-dessus la réserve. */
async function poser(path: string, dossier: boolean, x: string): Promise<void> {
  await (dossier ? mkdir(x) : writeFile(x, '', { flag: 'wx' }))
  try {
    await rename(path, x)
  } catch (e) {
    await (dossier ? rmdir(x) : unlink(x)).catch(() => {})
    throw e
  }
}

export function mots(e: unknown): string {
  if (e instanceof ErreurFichier) return e.message
  const c = code(e)
  if (c === 'EACCES' || c === 'EPERM') return 'Orbite n’a pas la permission de changer ça.'
  if (c === 'EEXIST' || c === 'ENOTEMPTY') return 'Ce nom existe déjà.'
  if (c === 'ENOENT') return 'Introuvable : il a peut-être été déplacé.'
  if (c === 'ENOSPC') return 'Il n’y a plus de place ici.'
  return 'Ça n’a pas marché. Réessaie.'
}

type Outils = {
  /** Un objet a changé de chemin (`vers` null : jeté) : favoris, récents et index suivent. */
  suivre: (faits: Array<{ de: string; vers: string | null }>, dossiers: string[]) => Promise<void>
  publier: () => Promise<void>
  /** Un dossier de copie à nettoyer si Orbite s'arrête au milieu. */
  partiel: (path: string, on: boolean) => Promise<void>
}

export function organiser(ctx: BlocContext, acces: Acces, o: Outils) {
  const travaux: Travail[] = []
  const arrets = new Map<string, AbortController>()
  const on = (a: string, fn: (d: any) => unknown) => ctx.hub.onAction('fichiers', a, fn)
  const liste = (v: unknown, max = 2000): string[] => {
    if (!Array.isArray(v) || !v.length || v.length > max || v.some((x) => typeof x !== 'string')) throw new Error(`Choisis de 1 à ${max} fichiers.`)
    return [...new Set(v as string[])]
  }
  /** Fait `f` pour chacun ; ce qui échoue est dit, le reste se fait quand même. */
  const chacun = async (chemins: string[], f: (c: string) => Promise<Fait>): Promise<Bilan> => {
    const b: Bilan = { faits: [], erreurs: [] }
    for (const c of chemins) {
      try {
        b.faits.push(await f(c))
      } catch (e) {
        if (!(e instanceof ErreurFichier) && !code(e)) ctx.log(`organiser : ${(e as Error).message}`)
        b.erreurs.push(`${nomDe(c)} : ${mots(e)}`)
      }
    }
    return b
  }
  const dedans = (d: Lieu, path: string) => d.reel === path || d.reel.startsWith(path + sep)

  on('deplacer', async (d) => {
    const vers = await acces.destination(d?.dossier)
    const b = await chacun(liste(d?.chemins), async (c) => {
      const x = await acces.objet(c)
      if (x.parent.reel === vers.reel) throw new ErreurFichier(400, 'Il est déjà dans ce dossier.')
      if (dedans(vers, x.path)) throw new ErreurFichier(400, 'Un dossier ne peut pas aller dans lui-même.')
      const nom = await libre(vers.reel, x.nom, (p) => poser(x.path, x.dossier, p), x.dossier)
      return { de: x.chemin, vers: joindre(vers.chemin, nom) }
    })
    await o.suivre(b.faits, [...b.faits.map((f) => parentDe(f.de)), vers.chemin])
    return b
  })

  /** Toute la série est vérifiée avant le premier changement. Les échanges (a→b, b→a) passent par un nom provisoire. */
  async function renommer(dossier: unknown, brutes: unknown): Promise<Bilan> {
    const d = await acces.destination(dossier)
    if (!Array.isArray(brutes) || !brutes.length || brutes.length > 2000) throw new Error('Choisis de 1 à 2000 fichiers.')
    const l: Array<{ nom: string; nouveau: string; dossier: boolean }> = []
    for (const p of brutes) {
      const nom = String(p?.nom ?? '')
      const voulu = String(p?.nouveau ?? '').trim().normalize('NFC')
      if (nom === voulu) continue
      if (!nom || nom.includes('/')) throw new Error('Nom invalide.')
      if (!voulu || safeFileName(voulu) !== voulu) throw new Error(`« ${voulu} » ne peut pas servir de nom : évite / \\ < > : " | ? * et le point au début.`)
      if (cache(voulu)) throw new Error(`« ${voulu} » est réservé aux fichiers protégés : change-le.`)
      l.push({ nom, nouveau: voulu, dossier: (await acces.objet(joindre(d.chemin, nom))).dossier })
    }
    const noms = new Set(l.map((x) => x.nom))
    if (noms.size !== l.length || new Set(l.map((x) => x.nouveau)).size !== l.length) throw new Error('Deux fichiers auraient le même nom.')
    for (const x of l) if (!noms.has(x.nouveau) && (await lstat(join(d.reel, x.nouveau)).catch(() => null))) throw new Error(`« ${x.nouveau} » existe déjà ici.`)
    const b: Bilan = { faits: [], erreurs: [] }
    let reste = l.map((x) => ({ ...x, ou: x.nom }))
    while (reste.length) {
      const occupes = new Set(reste.map((x) => x.ou))
      const prets = reste.filter((x) => !occupes.has(x.nouveau))
      if (!prets.length) {
        const x = reste[0]
        const n = await libre(d.reel, `${x.nom}.provisoire`, (p) => poser(join(d.reel, x.ou), x.dossier, p), true)
        x.ou = n
        continue
      }
      for (const x of prets) {
        try {
          await poser(join(d.reel, x.ou), x.dossier, join(d.reel, x.nouveau))
          b.faits.push({ de: joindre(d.chemin, x.nom), vers: joindre(d.chemin, x.nouveau) })
        } catch (e) {
          if (x.ou !== x.nom) await poser(join(d.reel, x.ou), x.dossier, join(d.reel, x.nom)).catch(() => {})
          b.erreurs.push(`${x.nom} : ${mots(e)}`)
        }
      }
      // Un nom resté pris par un échec : ceux qui l'attendaient échouent à leur tour (EEXIST), rien ne tourne en rond.
      reste = reste.filter((x) => !prets.includes(x))
    }
    await o.suivre(b.faits, [d.chemin])
    return b
  }
  on('renommer', (d) => renommer(d?.dossier, d?.paires))

  /** Annuler un déplacement ou un renommage : chaque objet reprend sa place et son nom exacts. */
  on('remettre', async (d) => {
    const f = (Array.isArray(d?.faits) ? d.faits.slice(0, 2000) : []) as Fait[]
    if (!f.length || f.some((x) => typeof x?.de !== 'string' || typeof x?.vers !== 'string')) throw new Error('Rien à annuler.')
    const dossiers = new Set(f.flatMap((x) => [parentDe(x.de), parentDe(x.vers)]))
    if (dossiers.size === 1) return renommer(parentDe(f[0].de), f.map((x) => ({ nom: nomDe(x.vers), nouveau: nomDe(x.de) })))
    const par = new Map(f.map((x) => [x.vers, x.de]))
    const b = await chacun([...par.keys()], async (c) => {
      const x = await acces.objet(c)
      const de = par.get(c)!
      const p = await acces.destination(parentDe(de))
      if (cache(nomDe(de)) || dedans(p, x.path)) throw new ErreurFichier(400, 'Impossible de le remettre là.')
      await poser(x.path, x.dossier, join(p.reel, nomDe(de)))
      return { de: x.chemin, vers: joindre(p.chemin, nomDe(de)) }
    })
    await o.suivre(b.faits, [...dossiers])
    return b
  })

  /* ---------- Copier (en arrière-plan, une copie à la fois) ---------- */

  type Morceau = { de: string; vers: string; taille: number; at: Date; dossier: boolean }
  async function inventaire(de: string, vers: string, l: Morceau[], signal: AbortSignal): Promise<number> {
    signal.throwIfAborted()
    const st = await stat(de)
    l.push({ de, vers, taille: st.isDirectory() ? 0 : st.size, at: st.mtime, dossier: st.isDirectory() })
    if (!st.isDirectory()) return 0
    let sautes = 0
    for (const e of await readdir(de, { withFileTypes: true })) {
      if (cache(e.name) || !(e.isFile() || e.isDirectory())) sautes++
      else sautes += await inventaire(join(de, e.name), join(vers, e.name), l, signal)
    }
    return sautes
  }
  async function copier(t: Travail, src: Lieu, vers: Lieu, signal: AbortSignal): Promise<void> {
    const tmp = join(vers.reel, `.orbite-${t.id}.copie`)
    await o.partiel(tmp, true)
    try {
      const l: Morceau[] = []
      t.sautes = await inventaire(src.reel, tmp, l, signal)
      const total = l.reduce((s, x) => s + x.taille, 0) || 1
      let fait = 0
      let dit = 0
      for (const x of l) {
        signal.throwIfAborted()
        if (x.dossier) {
          await mkdir(x.vers)
          continue
        }
        const compte = new Transform({
          transform(c, _e, done) {
            fait += c.length
            t.pct = Math.min(99, Math.floor((fait / total) * 100))
            if (Date.now() - dit > 700) {
              dit = Date.now()
              void o.publier()
            }
            done(null, c)
          },
        })
        await pipeline(createReadStream(x.de, { highWaterMark: 1 << 20 }), compte, createWriteStream(x.vers, { flags: 'wx', flush: true }), { signal })
        await utimes(x.vers, x.at, x.at)
      }
      for (const x of l.reverse()) if (x.dossier) await utimes(x.vers, x.at, x.at)
      signal.throwIfAborted()
      const dossier = (await stat(tmp)).isDirectory()
      await libre(vers.reel, nomDe(src.chemin), (p) => poser(tmp, dossier, p), dossier)
    } finally {
      await rm(tmp, { recursive: true, force: true })
      await o.partiel(tmp, false)
    }
  }
  let file = Promise.resolve()
  on('copier', async (d) => {
    const vers = await acces.destination(d?.dossier)
    const srcs = await Promise.all(liste(d?.chemins, 200).map((c) => acces.resoudre(c)))
    for (const s of srcs) {
      if (!s.chemin.includes('/')) throw new Error('Choisis un dossier plus petit.')
      if (dedans(vers, s.reel)) throw new Error('Un dossier ne peut pas être copié dans lui-même.')
    }
    for (const s of srcs) {
      const t: Travail = { id: randomBytes(8).toString('hex'), nom: nomDe(s.chemin), dossier: vers.chemin, pct: 0 }
      const arret = new AbortController()
      travaux.push(t)
      arrets.set(t.id, arret)
      file = file.then(async () => {
        try {
          await copier(t, s, vers, arret.signal)
          t.pct = 100
          t.fini = true
          await o.suivre([], [vers.chemin])
        } catch (e) {
          if (arret.signal.aborted) travaux.splice(travaux.indexOf(t), 1)
          else {
            t.erreur = mots(e)
            if (!(e instanceof ErreurFichier)) ctx.log(`copie : ${(e as Error).message}`)
          }
        }
        arrets.delete(t.id)
        await o.publier()
        // Une copie finie reste affichée un moment ; une erreur reste jusqu'à ce qu'on l'enlève.
        if (t.fini) setTimeout(() => (travaux.includes(t) && travaux.splice(travaux.indexOf(t), 1), void o.publier()), 8000).unref()
      })
    }
    await o.publier()
  })
  on('arreter', async (d) => {
    const t = travaux.find((x) => x.id === d?.id)
    if (!t) return
    if (arrets.has(t.id)) arrets.get(t.id)!.abort()
    else travaux.splice(travaux.indexOf(t), 1)
    await o.publier()
  })

  /* ---------- Corbeille ---------- */

  const zones = () => acces.racines.flatMap((r) => r.ecriture.map((z) => ({ zone: `${r.id}/${z}`, dir: join(r.path, z, CORBEILLE) })))
  const ID = /^[0-9a-z]+-[0-9a-f]{8}$/
  async function contenu(): Promise<Jete[]> {
    const l = await Promise.all(
      zones().map(async ({ zone, dir }) => {
        const noms = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith('.json') && ID.test(n.slice(0, -5)))
        return Promise.all(
          noms.map(async (n): Promise<Jete | null> => {
            try {
              const id = n.slice(0, -5)
              const f = JSON.parse(await readFile(join(dir, n), 'utf8'))
              const st = await lstat(join(dir, id, f.nom))
              return { id, zone, nom: f.nom, de: f.de, at: f.at, genre: st.isDirectory() ? 'dossier' : genreDe(f.nom), taille: st.isDirectory() ? 0 : st.size }
            } catch {
              return null
            }
          }),
        )
      }),
    )
    return l.flat().filter((x) => x !== null).sort((a, b) => b.at - a.at)
  }
  on('jeter', async (d) => {
    const ids: Array<{ id: string; zone: string }> = []
    const b = await chacun(liste(d?.chemins), async (c) => {
      const x = await acces.objet(c)
      // La zone du vrai dossier (un lien peut mener d'une zone à l'autre) : toujours le même espace que l'objet.
      const z = zones().find(({ dir }) => x.path.startsWith(join(dir, '..') + sep))
      if (!z) throw new ErreurFichier(403, 'Cet endroit n’a pas de corbeille.')
      const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
      await mkdir(join(z.dir, id), { recursive: true, mode: 0o700 })
      const fiche = join(z.dir, `${id}.json`)
      try {
        await writeFile(fiche, JSON.stringify({ nom: x.nom, de: x.chemin, at: Date.now() }), { flag: 'wx', mode: 0o600 })
        await rename(x.path, join(z.dir, id, x.nom))
      } catch (e) {
        await rm(fiche, { force: true })
        await rmdir(join(z.dir, id)).catch(() => {})
        throw e
      }
      ids.push({ id, zone: z.zone })
      return { de: x.chemin, vers: '' }
    })
    await o.suivre(b.faits.map((f) => ({ de: f.de, vers: null })), b.faits.map((f) => parentDe(f.de)))
    return { ...b, ids }
  })
  const jete = (v: any) => {
    const z = zones().find((x) => x.zone === v?.zone)
    if (!z || typeof v?.id !== 'string' || !ID.test(v.id)) throw new Error('Cet élément n’est plus dans la corbeille.')
    return { dir: join(z.dir, v.id), fiche: join(z.dir, `${v.id}.json`) }
  }
  /** Le dossier d'origine, refait s'il a disparu depuis. */
  async function origine(chemin: string): Promise<Lieu> {
    try {
      return await acces.destination(chemin)
    } catch (e) {
      if (!(e instanceof ErreurFichier) || e.status !== 404 || chemin.split('/').length < 3) throw e
      const p = await origine(parentDe(chemin))
      await mkdir(join(p.reel, nomDe(chemin)))
      return acces.destination(chemin)
    }
  }
  on('restaurer', async (d) => {
    const choix = Array.isArray(d?.ids) ? d.ids.slice(0, 2000) : []
    const b: Bilan = { faits: [], erreurs: [] }
    for (const v of choix) {
      const { dir, fiche } = jete(v)
      let nom = 'Cet élément'
      try {
        const f = JSON.parse(await readFile(fiche, 'utf8')) as { nom: string; de: string }
        nom = f.nom
        const p = await origine(parentDe(f.de))
        const src = join(dir, nomDe(f.nom))
        const dossier = (await lstat(src)).isDirectory()
        const mis = await libre(p.reel, nomDe(f.nom), (x) => poser(src, dossier, x), dossier)
        b.faits.push({ de: f.de, vers: joindre(p.chemin, mis) })
        await rm(fiche, { force: true })
        await rmdir(dir).catch(() => {})
      } catch (e) {
        b.erreurs.push(`${nom} : ${mots(e)}`)
      }
    }
    await o.suivre([], b.faits.map((f) => parentDe(f.vers)))
    return b
  })
  on('effacer', async (d) => {
    const choix = d?.tout === true ? await contenu() : Array.isArray(d?.ids) ? d.ids.slice(0, 2000) : []
    const erreurs: string[] = []
    for (const v of choix) {
      const { dir, fiche } = jete(v)
      try {
        await rm(dir, { recursive: true, force: true })
        await rm(fiche, { force: true })
      } catch (e) {
        erreurs.push(mots(e))
      }
    }
    await o.publier()
    return { faits: [], erreurs: [...new Set(erreurs)] }
  })

  return {
    travaux: () => travaux.map((t) => ({ ...t })),
    contenu,
    async combien() {
      const n = await Promise.all(zones().map(async ({ dir }) => (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith('.json')).length))
      return n.reduce((a, b) => a + b, 0)
    },
    async fermer() {
      for (const a of arrets.values()) a.abort()
      await file
    },
  }
}
