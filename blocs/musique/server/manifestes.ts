import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, lstat, mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ecrire, lireJson } from './cache.ts'

/**
 * Les manifestes du majordome : un JSON par playlist, dans l'ordre, titres pas encore téléchargés compris.
 * Le majordome (cron, assistant Telegram) écrit aussi ces fichiers : on relit juste avant d'écrire, on garde les champs
 * inconnus, on écrit d'un coup, et une copie part dans dataDir avant chaque changement. Rien ici ne touche à la musique.
 */

/** Un refus normal, avec une phrase pour l’utilisateur (400 sur une route). */
export class Refus extends Error {}
/** La playlist n'est plus celle que l'écran connaît. */
export class Perime extends Refus {
  constructor() {
    super('Cette playlist a changé ailleurs.')
  }
}
/** Le fichier a bougé entre notre lecture et notre écriture. */
class Bouge extends Error {}

export type Ligne = Record<string, unknown> & { artist?: unknown; title?: unknown; cat?: unknown; piste?: unknown }
export type Manifeste = {
  id: string
  /** Le nom du fichier, sans « .json ». */
  fichier: string
  nom: string
  /** Le nom tel qu'écrit dans le JSON, lettre pour lettre : c'est celui du .m3u8. */
  nomBrut: string
  brut: string
  version: string
  json: Record<string, unknown>
}
export type Copie = { le: number; /** la version écrite juste après cette copie ; « * » : une écriture ratée au milieu */ apres: string; fichier?: string; brut: string; annulee?: boolean }

export const ID_MANIFESTE = /^m[0-9a-f]{24}$/
const sha = (s: string) => createHash('sha1').update(s).digest('hex')
export const versionDe = (brut: string) => sha(brut).slice(0, 16)
export const idDuFichier = (fichier: string) => `m${sha(fichier.normalize('NFC')).slice(0, 24)}`
export const lignesDe = (json: Record<string, unknown>): (Ligne | null)[] => (Array.isArray(json.tracks) ? json.tracks : [])
export const texteDe = (x: unknown) => (typeof x === 'string' ? x.trim() : '')

/** Une seule ligne, sans caractère de contrôle : ces textes finissent dans un .m3u8, où un saut de ligne en ferait deux. */
export const uneLigne = (s: string) => s.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim()

/** Deux noms pareils aux majuscules et aux accents près sont le même nom. */
export const cleNom = (nom: string) => nom.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Le nom d'une playlist devient un nom de fichier (.json et .m3u8) : jamais un chemin. */
export function nomValide(x: unknown): string {
  const nom = typeof x === 'string' ? uneLigne(x).normalize('NFC') : ''
  if (!nom) throw new Refus('Donne un nom à la playlist.')
  if (/[/\\]/.test(nom)) throw new Refus('Le nom ne peut pas contenir de barre oblique.')
  if (nom.startsWith('.')) throw new Refus('Le nom ne peut pas commencer par un point.')
  if ([...nom].length > 80 || Buffer.byteLength(nom) > 230) throw new Refus('Ce nom est trop long (80 caractères au plus).')
  return nom
}
/** Un nom déjà écrit par le majordome peut-il servir de nom de fichier ? */
export const nomDeFichier = (nom: string) => nom !== '' && !/[/\\\0]/.test(nom) && !nom.startsWith('.')

/** Une chose à la fois par clé ; des clés différentes ne s'attendent pas. */
export function makeVerrou() {
  const tours = new Map<string, Promise<unknown>>()
  return function verrou<T>(cle: string, fn: () => Promise<T>): Promise<T> {
    const suivant = (tours.get(cle) ?? Promise.resolve()).catch(() => {}).then(fn)
    const garde = suivant.catch(() => {})
    tours.set(cle, garde)
    void garde.then(() => tours.get(cle) === garde && tours.delete(cle))
    return suivant
  }
}

/* ---------- Les copies d'avant chaque modification ---------- */

export function makeCopies(dir: string, now: () => number, max = 30) {
  let suite = 0
  const noms = async (id: string) => (await readdir(join(dir, id)).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).sort()
  return {
    async garde(id: string, c: Omit<Copie, 'le'>): Promise<string> {
      const le = now()
      const nom = `${String(le).padStart(15, '0')}-${String(++suite).padStart(6, '0')}.json`
      await ecrire(join(dir, id, nom), JSON.stringify({ le, ...c }))
      for (const f of (await noms(id)).slice(0, -max)) await rm(join(dir, id, f), { force: true })
      return nom
    },
    /** La dernière copie qu'« annuler » peut remettre. */
    async derniere(id: string): Promise<{ nom: string; copie: Copie } | null> {
      for (const nom of (await noms(id)).reverse()) {
        const copie = await lireJson<Copie>(join(dir, id, nom))
        if (copie && typeof copie.brut === 'string' && !copie.annulee) return { nom, copie }
      }
      return null
    },
    marque: async (id: string, nom: string, plus: Partial<Copie>) => {
      const f = join(dir, id, nom)
      const c = await lireJson<Copie>(f)
      if (c) await ecrire(f, JSON.stringify({ ...c, ...plus }))
    },
    oublie: (id: string, nom: string) => rm(join(dir, id, nom), { force: true }),
  }
}
export type Copies = ReturnType<typeof makeCopies>

/* ---------- Les manifestes ---------- */

export type Change = { m: Manifeste; /** le nom d'avant, si la playlist a changé de nom */ ancienNom?: string; change: boolean }

export function makeManifestes(o: { dir: string; copies: Copies; verrou: ReturnType<typeof makeVerrou>; log: (m: string) => void; /** pour les tests : juste avant de remplacer le fichier */ avantEcriture?: () => Promise<void> }) {
  const illisibles = new Set<string>()
  let suite = 0
  const chemin = (fichier: string) => join(o.dir, `${fichier}.json`)

  async function lireTout(): Promise<Manifeste[]> {
    const lus: Omit<Manifeste, 'id'>[] = []
    for (const f of (await readdir(o.dir).catch(() => [] as string[])).sort()) {
      if (!f.endsWith('.json')) continue // « x.json.bak-… » n'est pas un manifeste
      try {
        const brut = await readFile(join(o.dir, f), 'utf8')
        const json = JSON.parse(brut) as Record<string, unknown>
        if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('pas un objet')
        const fichier = f.slice(0, -5)
        const nomBrut = (typeof json.name === 'string' && json.name) || fichier
        lus.push({ fichier, nom: nomBrut.normalize('NFC'), nomBrut, brut, version: versionDe(brut), json })
        illisibles.delete(f)
      } catch {
        if (!illisibles.has(f)) o.log(`manifeste illisible : ${f}`)
        illisibles.add(f)
      }
    }
    // Les ids écrits passent d'abord ; un id calculé déjà pris en reçoit un autre, toujours le même.
    const pris = new Set<string>()
    const ids = new Map<string, string>()
    for (const m of lus) {
      const id = m.json.id
      if (typeof id === 'string' && ID_MANIFESTE.test(id) && !pris.has(id)) pris.add(id), ids.set(m.fichier, id)
    }
    for (const m of lus) {
      if (ids.has(m.fichier)) continue
      let id = idDuFichier(m.fichier)
      for (let i = 2; pris.has(id); i++) id = idDuFichier(`${m.fichier}#${i}`)
      pris.add(id)
      ids.set(m.fichier, id)
    }
    return lus.map((m) => ({ ...m, id: ids.get(m.fichier)! }))
  }
  async function trouve(id: string): Promise<Manifeste> {
    const m = (await lireTout()).find((x) => x.id === id)
    if (!m) throw new Refus('Cette playlist n’existe plus.')
    return m
  }

  /** Remplace un fichier d'un coup, seulement s'il contient encore ce qu'on a lu. */
  async function remplace(fichier: string, lu: string, contenu: string) {
    const part = `${chemin(fichier)}.${process.pid}-${++suite}.part`
    try {
      await writeFile(part, contenu)
      await o.avantEcriture?.()
      if ((await readFile(chemin(fichier), 'utf8').catch(() => null)) !== lu) throw new Bouge()
      await rename(part, chemin(fichier))
    } finally {
      await rm(part, { force: true })
    }
  }
  /** Crée un fichier neuf ; n'écrase jamais. */
  async function neuf(fichier: string, contenu: string) {
    await mkdir(o.dir, { recursive: true })
    const part = `${chemin(fichier)}.${process.pid}-${++suite}.part`
    try {
      await writeFile(part, contenu)
      await link(part, chemin(fichier))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Refus('Ce nom est déjà pris.')
      throw e
    } finally {
      await rm(part, { force: true })
    }
  }
  async function deplace(de: string, vers: string) {
    if (de === vers) return
    if (await lstat(chemin(vers)).catch(() => null)) throw new Refus('Ce nom est déjà pris.')
    await rename(chemin(de), chemin(vers))
  }

  /** Pose un nouveau contenu : copie, écriture, puis le fichier suit le nom. */
  async function pose(m: Manifeste, brut: string, fichier: string, copie: Omit<Copie, 'le' | 'brut' | 'apres' | 'fichier'> = {}): Promise<Change> {
    if (fichier !== m.fichier && (await lstat(chemin(fichier)).catch(() => null))) throw new Refus('Ce nom est déjà pris.')
    const c = await o.copies.garde(m.id, { apres: versionDe(brut), fichier: m.fichier, brut: m.brut, ...copie })
    try {
      await remplace(m.fichier, m.brut, brut)
    } catch (e) {
      await o.copies.oublie(m.id, c)
      throw e
    }
    await deplace(m.fichier, fichier)
    const apres = await trouve(m.id)
    return { m: apres, change: true, ...(apres.nomBrut !== m.nomBrut ? { ancienNom: m.nomBrut } : {}) }
  }

  return {
    lireTout,
    trouve,

    /**
     * Lecture, modification, écriture, sous le verrou de la playlist. `fn` modifie `json` sur place et rend faux s'il n'y a
     * rien à changer. Sans `version`, un changement venu d'ailleurs au même moment fait recommencer sur le fichier neuf.
     */
    modifie(id: string, version: string | undefined, fn: (json: Record<string, unknown>, m: Manifeste) => Promise<boolean> | boolean): Promise<Change> {
      return o.verrou(id, async () => {
        for (let essai = 0; ; essai++) {
          const m = await trouve(id)
          if (version !== undefined && version !== m.version) throw new Perime()
          const json = structuredClone(m.json)
          if (!(await fn(json, m))) return { m, change: false }
          json.id = m.id
          const nom = typeof json.name === 'string' ? json.name : m.nomBrut
          try {
            return await pose(m, JSON.stringify(json, null, 2), nom !== m.nomBrut ? nom : m.fichier)
          } catch (e) {
            if (!(e instanceof Bouge)) throw e
            if (version !== undefined || essai >= 5) throw new Perime()
          }
        }
      })
    },

    /** Une playlist neuve. `brut` : un contenu déjà prêt (corbeille). */
    async cree(fichier: string, json: Record<string, unknown>, brut?: string): Promise<Manifeste> {
      await neuf(fichier, brut ?? JSON.stringify(json, null, 2))
      const m = (await lireTout()).find((x) => x.fichier === fichier)
      if (!m) throw new Error('manifeste créé mais illisible')
      return m
    },

    /** Revient à la version d'avant, si rien d'autre n'a changé depuis. */
    annule(id: string): Promise<Change> {
      return o.verrou(id, async () => {
        const m = await trouve(id)
        const d = await o.copies.derniere(id)
        if (!d) throw new Refus('Il n’y a rien à annuler.')
        if (d.copie.apres !== m.version) throw new Perime()
        const fichier = d.copie.fichier ?? m.fichier
        let brut = d.copie.brut
        const json = JSON.parse(brut) as Record<string, unknown>
        if (json.id !== id && idDuFichier(fichier) !== id) brut = JSON.stringify({ ...json, id }, null, 2)
        try {
          const r = await pose(m, brut, fichier, { annulee: true })
          await o.copies.oublie(id, d.nom)
          return r
        } catch (e) {
          throw e instanceof Bouge ? new Perime() : e
        }
      })
    },

    /** Retire le manifeste, une fois `avant` fini (la copie dans la corbeille). */
    retire(id: string, avant: (m: Manifeste) => Promise<void>): Promise<Manifeste> {
      return o.verrou(id, async () => {
        for (let essai = 0; essai < 5; essai++) {
          const m = await trouve(id)
          await avant(m)
          if ((await readFile(chemin(m.fichier), 'utf8').catch(() => null)) !== m.brut) continue
          await unlink(chemin(m.fichier))
          return m
        }
        throw new Perime()
      })
    },
  }
}
export type Manifestes = ReturnType<typeof makeManifestes>

/* ---------- Les .m3u8 ---------- */

export const etiquette = (artiste: string, titre: string) => (artiste ? `${artiste} - ${titre}` : titre)

/** Ce que rebuild_playlists.py a trouvé : « artiste - titre » → les chemins, relatifs au dossier des playlists. */
export function lireM3u8(texte: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  let nom: string | null = null
  for (const l of texte.split(/\r?\n/)) {
    const m = /^#EXTINF:[^,]*,(.*)$/.exec(l)
    if (m) nom = m[1].trim()
    else if (l && !l.startsWith('#') && nom !== null) {
      const deja = out.get(nom)
      if (deja) deja.push(l)
      else out.set(nom, [l])
      nom = null
    }
  }
  return out
}

/** Le dossier des .m3u8 : le seul endroit près de la musique où Orbite touche à un fichier, et seulement à un .m3u8 par son nom exact. */
export function makeM3u8(o: { dir: string; copies: string; now: () => number }) {
  let suite = 0
  const surs = (nom: string) => {
    if (!nomDeFichier(nom)) throw new Refus('Nom de playlist invalide.')
    return join(o.dir, `${nom}.m3u8`)
  }
  return {
    lire: async (nom: string) => (nomDeFichier(nom) ? readFile(surs(nom), 'utf8').catch(() => null) : null),
    noms: async () => (await readdir(o.dir).catch(() => [] as string[])).filter((f) => f.endsWith('.m3u8')).map((f) => f.slice(0, -5)),
    /** Le nouveau nom montre ses chansons tout de suite, en attendant le majordome. N'écrase jamais. */
    copieSous: (ancien: string, nouveau: string) => copyFile(surs(ancien), surs(nouveau), constants.COPYFILE_EXCL),
    /** Retire ce .m3u8 après l'avoir copié dans dataDir. Rend faux s'il n'y est pas sous ce nom exact. */
    async retire(nom: string): Promise<boolean> {
      const f = surs(nom)
      if (!(await readdir(o.dir).catch(() => [] as string[])).includes(`${nom}.m3u8`)) return false
      if (!(await lstat(f)).isFile()) return false
      await mkdir(o.copies, { recursive: true })
      await copyFile(f, join(o.copies, `${o.now()}-${++suite}.m3u8`), constants.COPYFILE_EXCL)
      await unlink(f)
      const vieux = (await readdir(o.copies)).sort((a, b) => parseInt(a) - parseInt(b)).slice(0, -100)
      for (const v of vieux) await rm(join(o.copies, v), { force: true })
      return true
    },
  }
}

/* ---------- Écrire un titre que le majordome saura retrouver ---------- */

/** norm() de rebuild_playlists.py. */
const normPy = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}_\s]/gu, ' ').replace(/\s+/g, ' ').trim()
/** primary_artist() de rebuild_playlists.py. */
function premierPy(artiste: string): string {
  for (const sep of [',', '&', ' feat', ' ft', ' x ', ' with ']) {
    const i = artiste.toLowerCase().indexOf(sep)
    if (i > 0) return artiste.slice(0, i).trim()
  }
  return artiste.trim()
}
/**
 * Le majordome cherche par le nom du dossier d'artiste et le nom du fichier, pas par les étiquettes. Quand les étiquettes
 * disent autre chose (compilation, nom traduit), on écrit ce que dit le chemin : sinon la chanson manquerait dans Finamp.
 */
export function pourMajordome(p: { artiste: string; titre: string }, relatif: string): { artiste: string; titre: string } {
  const bouts = relatif.split('/')
  const dossier = bouts.length > 1 ? bouts[0] : ''
  const base = bouts.at(-1)!.replace(/\.[^.]+$/, '')
  const fin = base.split(' - ').at(-1)!
  const a = normPy(premierPy(p.artiste)), d = normPy(dossier)
  const t = normPy(p.titre), f = normPy(fin), tout = normPy(base)
  const artisteOk = !d || (a !== '' && (d.includes(a) || a.includes(d)))
  const titreOk = !f || (t !== '' && (t === f || tout.endsWith(` ${t}`) || f.startsWith(`${t} `) || t.startsWith(`${f} `)))
  return { artiste: uneLigne(artisteOk ? p.artiste : dossier), titre: uneLigne(titreOk ? p.titre : fin) }
}
