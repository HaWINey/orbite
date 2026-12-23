/**
 * Le fil de l'index : les noms de tous les fichiers, et le texte des documents, dans une base SQLite hors du NAS.
 * À part du serveur : ni le parcours ni une recherche ne ralentit Orbite. Seulement des types effaçables (Node lit ce .ts tel quel).
 */
import { chmodSync } from 'node:fs'
import { opendir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'
import { cache, plier, SAUVEGARDE } from './noms.ts'

type Racine = { id: string; path: string; ecriture: string[] }
const { base, racines } = workerData as { base: string; racines: Racine[] }
const IGNORE = new Set(['node_modules', '__pycache__', 'snapraid.content', 'snapraid.content.lock'])
/** Hors du NAS : ce que des programmes fabriquent (pochettes de Jellyfin et Plex, constructions). Ça noierait le reste. */
const FABRIQUE = new Set(['metadata', 'MediaCover', 'Library', 'cache', 'Cache', 'dist', 'build', 'coverage'])
/** Ce dont on lit le texte, et la taille à ne pas dépasser. */
const TEXTES = /\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|md|csv)$/i
const GROS = 100 * 1024 ** 2

const db = new DatabaseSync(base)
chmodSync(base, 0o600)
db.exec(`
  PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -16000;
  CREATE TABLE IF NOT EXISTS f (id INTEGER PRIMARY KEY, dossier TEXT NOT NULL, nom TEXT NOT NULL, rep INTEGER NOT NULL, plie TEXT NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS f_ou ON f (dossier, nom);
  CREATE VIRTUAL TABLE IF NOT EXISTS noms USING fts5 (plie, content='', contentless_delete=1, tokenize='trigram');
  CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, chemin TEXT NOT NULL UNIQUE, mtime REAL NOT NULL, taille INTEGER NOT NULL);
  CREATE VIRTUAL TABLE IF NOT EXISTS textes USING fts5 (texte, tokenize='unicode61 remove_diacritics 2');
  CREATE TABLE IF NOT EXISTS etat (cle TEXT PRIMARY KEY, v REAL);
`)
const q = {
  dans: db.prepare('SELECT id, nom, rep FROM f WHERE dossier = ?'),
  sous: db.prepare("SELECT id FROM f WHERE dossier = ?1 OR (dossier > ?1 || '/' AND dossier < ?1 || '0')"),
  ajoute: db.prepare('INSERT INTO f (dossier, nom, rep, plie) VALUES (?, ?, ?, ?)'),
  ajouteNom: db.prepare('INSERT INTO noms (rowid, plie) VALUES (?, ?)'),
  ote: db.prepare('DELETE FROM f WHERE id = ?'),
  oteNom: db.prepare('DELETE FROM noms WHERE rowid = ?'),
  texteSous: db.prepare("SELECT id FROM t WHERE chemin = ?1 OR (chemin > ?1 || '/' AND chemin < ?1 || '0')"),
  oteT: db.prepare('DELETE FROM t WHERE id = ?'),
  oteTexte: db.prepare('DELETE FROM textes WHERE rowid = ?'),
}
let encours = false
const enUnCoup = <T>(f: () => T): T => {
  db.exec('BEGIN')
  try {
    const r = f()
    db.exec('COMMIT')
    return r
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const indexable = (chemin: string) => !chemin.split('/').slice(1).some((n) => cache(n) || IGNORE.has(n) || SAUVEGARDE.test(n))

/** Met un dossier de l'index à jour ; rend tous ses sous-dossiers et les nouveaux. null : illisible, on ne touche à rien. */
async function synchro(chemin: string): Promise<{ tous: string[]; neufs: string[] } | null> {
  const [id, ...reste] = chemin.split('/')
  const r = racines.find((x) => x.id === id)
  if (!r || !indexable(chemin)) return null
  const vus = new Map<string, number>()
  const tout = r.ecriture.length > 0
  let copie = false // un arbre de travail git (« .git » est un fichier) : le double d'un projet déjà connu
  try {
    for await (const e of await opendir(join(r.path, ...reste))) {
      if (!tout && e.name === '.git' && e.isFile()) copie = true
      if (!tout && e.isDirectory() && FABRIQUE.has(e.name)) continue
      if ((e.isDirectory() || e.isFile()) && indexable(`${id}/${e.name}`)) vus.set(e.name, e.isDirectory() ? 1 : 0)
    }
  } catch {
    return null
  }
  if (copie) vus.clear()
  if (!reste.length && !vus.size) return null // un disque pas monté n'efface pas l'index
  const tous = [...vus].filter(([, rep]) => rep).map(([n]) => `${chemin}/${n}`)
  const neufs: string[] = []
  const connus = new Map((q.dans.all(chemin) as Array<{ id: number; nom: string; rep: number }>).map((x) => [x.nom, x]))
  const partis = [...connus.values()].filter((x) => vus.get(x.nom) !== x.rep)
  const ajouts = [...vus].filter(([n, rep]) => connus.get(n)?.rep !== rep)
  if (partis.length || ajouts.length) {
    const parent = chemin.split('/').at(-1)!
    enUnCoup(() => {
      for (const x of partis) {
        const c = `${chemin}/${x.nom}`
        for (const s of [x, ...(x.rep ? (q.sous.all(c) as Array<{ id: number }>) : [])]) {
          q.oteNom.run(s.id)
          q.ote.run(s.id)
        }
        for (const s of q.texteSous.all(c) as Array<{ id: number }>) {
          q.oteTexte.run(s.id)
          q.oteT.run(s.id)
        }
      }
      for (const [n, rep] of ajouts) {
        const plie = plier(`${parent}/${n}`)
        q.ajouteNom.run(q.ajoute.run(chemin, n, rep, plie).lastInsertRowid, plie)
        if (rep) neufs.push(`${chemin}/${n}`)
      }
    })
  }
  return { tous, neufs }
}

/** Tout parcourir, sans se presser : le NAS et le serveur ont autre chose à faire. */
async function parcourir(): Promise<void> {
  if (encours) return
  encours = true
  try {
    const pile = racines.map((r) => r.id).reverse() // la première racine (le NAS) d'abord
    for (let n = 1; pile.length; n++) {
      const s = await synchro(pile.pop()!)
      if (s) for (const x of s.tous) pile.push(x)
      if (n % 100 === 0) await pause(15)
    }
    db.prepare("INSERT OR REPLACE INTO etat VALUES ('at', ?)").run(Date.now())
  } finally {
    encours = false
  }
}

const at = () => (db.prepare("SELECT v FROM etat WHERE cle = 'at'").get() as { v: number } | undefined)?.v ?? 0
const compte = (t: string) => (db.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n

const ops: Record<string, (d: any) => unknown> = {
  parcourir,
  at,
  async relire({ dossiers }: { dossiers: string[] }) {
    if (!at()) return // le premier parcours passera partout
    const pile = [...dossiers]
    while (pile.length) pile.push(...((await synchro(pile.pop()!))?.neufs ?? []))
  },
  /** Les documents nouveaux ou changés dont il faut lire le texte. Seulement là où l’utilisateur range ses documents (zones d'écriture). */
  async aLire() {
    const l: Array<{ chemin: string; reel: string; mtime: number; taille: number }> = []
    for (const r of racines)
      for (const z of r.ecriture) {
        const c = `${r.id}/${z}`
        const docs = (db.prepare("SELECT dossier, nom FROM f WHERE rep = 0 AND (dossier = ?1 OR (dossier > ?1 || '/' AND dossier < ?1 || '0'))").all(c) as Array<{ dossier: string; nom: string }>).filter((x) => TEXTES.test(x.nom))
        for (const x of docs) {
          const chemin = `${x.dossier}/${x.nom}`
          const reel = join(r.path, ...chemin.split('/').slice(1))
          const st = await stat(reel).catch(() => null)
          const su = db.prepare('SELECT mtime, taille FROM t WHERE chemin = ?').get(chemin) as { mtime: number; taille: number } | undefined
          if (st && st.size <= GROS && (su?.mtime !== st.mtimeMs || su.taille !== st.size)) l.push({ chemin, reel, mtime: st.mtimeMs, taille: st.size })
        }
      }
    return l.sort((a, b) => b.mtime - a.mtime) // les plus récents d'abord
  },
  texte({ chemin, mtime, taille, texte }: { chemin: string; mtime: number; taille: number; texte: string }) {
    enUnCoup(() => {
      for (const s of q.texteSous.all(chemin) as Array<{ id: number }>) {
        q.oteTexte.run(s.id)
        q.oteT.run(s.id)
      }
      const id = db.prepare('INSERT INTO t (chemin, mtime, taille) VALUES (?, ?, ?)').run(chemin, mtime, taille).lastInsertRowid
      db.prepare('INSERT INTO textes (rowid, texte) VALUES (?, ?)').run(id, texte)
    })
  },
  chercher({ q: brut }: { q: string }) {
    const mots = plier(brut).split(/\s+/).filter(Boolean).slice(0, 8)
    const longs = mots.filter((m) => [...m].length >= 3)
    const courts = mots.filter((m) => [...m].length < 3)
    const cite = (m: string) => `"${m.replace(/"/g, '""')}"`
    const like = courts.map(() => "AND instr(f.plie, ?) > 0").join(' ')
    const lignes = (longs.length
      ? db.prepare(`SELECT f.dossier, f.nom, f.rep FROM noms JOIN f ON f.id = noms.rowid WHERE noms MATCH ? ${like} LIMIT 5000`).all(longs.map(cite).join(' AND '), ...courts)
      : db.prepare(`SELECT f.dossier, f.nom, f.rep FROM f WHERE 1 ${like} LIMIT 5000`).all(...courts)) as Array<{ dossier: string; nom: string; rep: number }>
    // D'abord les noms qui commencent par ce qu'on cherche, puis ceux qui contiennent tout, puis ceux trouvés par leur dossier.
    const note = (nom: string) => {
      const p = plier(nom)
      return p.startsWith(mots[0]) && mots.every((m) => p.includes(m)) ? 0 : mots.every((m) => p.includes(m)) ? 1 : 2
    }
    const noms = lignes
      .map((x) => ({ c: `${x.dossier}/${x.nom}`, n: note(x.nom) * 1000 + x.nom.length - x.rep * 100 }))
      .sort((a, b) => a.n - b.n)
      .slice(0, 150)
      .map((x) => x.c)
    const mt = mots.map((m) => m.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).filter((m) => m.length > 1)
    const textes = mt.length
      ? (db.prepare("SELECT t.chemin, snippet(textes, 0, char(1), char(2), '…', 16) extrait FROM textes JOIN t ON t.id = textes.rowid WHERE textes MATCH ? ORDER BY rank LIMIT 40").all(mt.map((m) => cite(m) + '*').join(' AND ')) as Array<{ chemin: string; extrait: string }>).map((x) => ({ ...x }))
      : []
    return { noms, textes, index: { fichiers: compte('f'), textes: compte('t'), at: at(), encours } }
  },
  fermer: () => db.close(),
}

parentPort!.on('message', async ({ id, op, d }: { id: number; op: string; d: unknown }) => {
  try {
    parentPort!.postMessage({ id, r: await ops[op](d) })
  } catch (e) {
    parentPort!.postMessage({ id, erreur: (e as Error).message })
  }
})
