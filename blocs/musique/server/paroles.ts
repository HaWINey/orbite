import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { BlocContext } from '../../../server/src/types.ts'
import type { Paroles } from '../types.ts'
import { memeChanson } from './appariement.ts'
import { ecrire, lireJson } from './cache.ts'
import { premier } from './texte.ts'

/** GET /paroles/:id : un .lrc à côté du fichier, l'étiquette, puis lrclib.net. */

const LRCLIB = 'https://lrclib.net/api'
const DELAI = 6_000
const REESSAI = 30 * 86_400_000
const TAILLE_MAX = 512 * 1024
const LIGNES_MAX = 3000

type Lignes = Paroles['lignes']

const secondes = (m: string, s: string, c: string | undefined) => Number(m) * 60 + Number(s) + (c ? Number(`0.${c}`) : 0)

/** Sans lignes vides au début et à la fin, ni deux de suite. */
function aere(l: Lignes): Lignes {
  const out = l.filter((x, i) => x.mot || (i > 0 && l[i - 1].mot))
  while (out.length && !out[out.length - 1].mot && out[out.length - 1].t === undefined) out.pop()
  return out.slice(0, LIGNES_MAX)
}

/**
 * Lit un LRC ou un texte simple. Plusieurs temps par ligne, [offset:±ms] (positif : plus tôt), temps par mot retirés.
 * Une ligne vide avec un temps reste : c'est un silence.
 */
export function lireLrc(brut: string): Paroles {
  let decalage = 0
  let instrumentale = false
  const synchro: { t: number; mot: string }[] = []
  const texte: Lignes = []
  for (const ligne of brut.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    let reste = ligne.trim()
    const temps: number[] = []
    for (let m; (m = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*/.exec(reste)); reste = reste.slice(m[0].length)) temps.push(secondes(m[1], m[2], m[3]))
    if (!temps.length) {
      const meta = /^\[(ar|al|ti|au|by|offset|re|ve|la|id|tool|length|#)\s*:(.*)\]$/i.exec(reste)
      if (meta) {
        if (meta[1].toLowerCase() === 'offset') decalage = Number(meta[2].trim()) || 0
        if (/^(?:au|by)$/i.test(meta[1]) && /^\s*instrumental/i.test(meta[2])) instrumentale = true
        continue
      }
    }
    const mot = reste.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 500)
    for (const t of temps) synchro.push({ t, mot })
    if (!temps.length) texte.push({ mot })
  }
  if (synchro.some((l) => l.mot)) {
    const l = synchro.map(({ t, mot }) => ({ t: Math.max(0, Math.round((t - decalage / 1000) * 1000) / 1000), mot })).sort((a, b) => a.t - b.t)
    return { etat: 'synchro', lignes: aere(l) }
  }
  if (instrumentale) return { etat: 'instrumentale', lignes: [] }
  const l = aere(texte)
  if (l.length === 1 && /^\W*(?:instrumental|instrumentale|music|musique)\W*$/i.test(l[0].mot)) return { etat: 'instrumentale', lignes: [] }
  return l.some((x) => x.mot) ? { etat: 'texte', lignes: l } : { etat: 'aucune', lignes: [] }
}

/** Un vieux .lrc n'est pas toujours en UTF-8. */
export function decode(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return new TextDecoder('windows-1252').decode(b)
  }
}

type Chanson = { artiste: string; titre: string; album?: string; duree: number }
type Trouve = { trackName?: unknown; artistName?: unknown; duration?: unknown; instrumental?: unknown; plainLyrics?: unknown; syncedLyrics?: unknown }

export function makeParoles(o: { dir: string; fetch: typeof fetch; run: BlocContext['run']; now: () => number; log: (m: string) => void }) {
  const enCours = new Map<string, Promise<Paroles>>()

  async function aCote(chemin: string): Promise<Paroles | null> {
    for (const f of ['.lrc', '.LRC'].map((e) => chemin.replace(/\.[^./]+$/, '') + e)) {
      const s = await stat(f).catch(() => null)
      if (!s?.isFile() || s.size > TAILLE_MAX) continue
      const p = lireLrc(decode(await readFile(f)))
      if (p.etat !== 'aucune') return p
    }
    return null
  }
  async function etiquette(chemin: string): Promise<Paroles | null> {
    const r = await o.run('ffprobe', ['-v', 'error', '-show_entries', 'format_tags:stream_tags', '-of', 'json', `file:${chemin}`], { timeout: 8_000 }).catch(() => null)
    if (!r || r.code !== 0) return null
    try {
      const j = JSON.parse(r.stdout) as { format?: { tags?: Record<string, unknown> }; streams?: { tags?: Record<string, unknown> }[] }
      const textes = [j.format?.tags, ...(j.streams ?? []).map((s) => s.tags)]
        .flatMap((t) => Object.entries(t ?? {}))
        .flatMap(([k, v]) => (/^(?:unsynced ?|synced)?lyrics(?:[-_ ].*)?$/i.test(k) && typeof v === 'string' && v.length < TAILLE_MAX ? [lireLrc(v)] : []))
      return textes.find((p) => p.etat === 'synchro') ?? textes.find((p) => p.etat !== 'aucune') ?? null
    } catch {
      return null
    }
  }

  /** null : lrclib ne connaît pas. Une panne lance une erreur. */
  async function demande<T>(chemin: string, q: Record<string, string>, signal: AbortSignal): Promise<T | null> {
    const r = await o.fetch(`${LRCLIB}/${chemin}?${new URLSearchParams(q)}`, { headers: { accept: 'application/json', 'user-agent': 'orbite' }, redirect: 'error', signal })
    if (r.status === 404) return void r.body?.cancel(), null
    if (!r.ok) throw new Error(`lrclib ${r.status}`)
    return (await r.json()) as T
  }
  async function enLigne(c: Chanson): Promise<Paroles> {
    const signal = AbortSignal.timeout(DELAI)
    const titre = c.titre.replace(/\s*[([](?:feat|ft|featuring|with|avec)\b\.?[^)\]]*[)\]]/gi, '').trim() || c.titre
    const nom = { artist_name: premier(c.artiste), track_name: titre }
    const bonne = (x: Trouve | null): x is Trouve =>
      !!x && typeof x.trackName === 'string' && typeof x.artistName === 'string' && Math.abs(Number(x.duration) - c.duree) <= 3 && memeChanson({ artiste: x.artistName, titre: x.trackName }, { artiste: c.artiste, titre })
    const lis = (x: Trouve): Paroles => {
      if (x.instrumental === true) return { etat: 'instrumentale', lignes: [] }
      for (const t of [x.syncedLyrics, x.plainLyrics]) {
        const p = typeof t === 'string' && t.length < TAILLE_MAX ? lireLrc(t) : null
        if (p && p.etat !== 'aucune') return p
      }
      return { etat: 'aucune', lignes: [] }
    }
    const un = c.album ? await demande<Trouve>('get', { ...nom, album_name: c.album, duration: String(Math.round(c.duree)) }, signal) : null
    const exact = bonne(un) ? lis(un) : null
    if (exact?.etat === 'synchro' || exact?.etat === 'instrumentale') return exact
    let autres: Paroles[] = []
    try {
      const l = await demande<Trouve[]>('search', nom, signal)
      autres = (Array.isArray(l) ? l : []).filter(bonne).sort((a, b) => Math.abs(Number(a.duration) - c.duree) - Math.abs(Number(b.duration) - c.duree)).map(lis)
    } catch (e) {
      if (!exact || exact.etat === 'aucune') throw e
    }
    const de = (etat: Paroles['etat']) => autres.find((p) => p.etat === etat)
    return de('synchro') ?? (exact?.etat === 'texte' ? exact : null) ?? de('texte') ?? de('instrumentale') ?? { etat: 'aucune', lignes: [] }
  }

  async function cherche(id: string, chemin: string, c: Chanson): Promise<Paroles> {
    const local = await aCote(chemin).catch(() => null)
    if (local) return local // toujours relu : l’utilisateur peut corriger le fichier
    const f = join(o.dir, `${id}.json`)
    const g = await lireJson<{ le: number; p: Paroles }>(f)
    if (g?.p && Array.isArray(g.p.lignes) && (g.p.etat !== 'aucune' || o.now() - g.le < REESSAI)) return g.p
    let p = await etiquette(chemin)
    if (!p) {
      if (!c.duree) return { etat: 'aucune', lignes: [] }
      try {
        p = await enLigne(c)
      } catch (e) {
        o.log(`paroles : lrclib ne répond pas (${e instanceof Error ? e.name : 'erreur'})`)
        return { etat: 'aucune', lignes: [] } // une panne ne se garde pas
      }
    }
    await ecrire(f, JSON.stringify({ le: o.now(), p })).catch(() => o.log('paroles non gardées'))
    return p
  }
  return {
    lis(id: string, chemin: string, c: Chanson): Promise<Paroles> {
      const deja = enCours.get(id)
      if (deja) return deja
      const p = cherche(id, chemin, c).finally(() => enCours.delete(id))
      enCours.set(id, p)
      return p
    },
  }
}
