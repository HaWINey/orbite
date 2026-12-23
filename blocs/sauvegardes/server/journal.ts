/**
 * Lecture du journal des sauvegardes (~/crm-backup.log), écrit par les scripts du CRM :
 *   2026-12-20 07:30:03 UTC [sauvegarde] NAS OK /mnt/nas/…/crm-db-….sql.gz (65 copies sur le NAS)
 *   2026-12-20 07:45:03 UTC [fichiers] OK — copiés : 0 ; … ; NAS : 3183 fichiers, 8.7G
 *   2026-12-20 07:50:04 UTC [git] OK main=7913aa7, 150 branches
 *   … [sauvegarde] ÉCHEC copie NAS : /mnt/nas non monté …
 * Fonctions pures : aucune lecture de fichier ici.
 */
import type { Jour, Ligne, SourceDef, SourceEtat } from './types.ts'

const H = 3_600_000
const TZ = 'America/Toronto'

/** Les sources par défaut : la sauvegarde quotidienne du CRM vers le NAS (base, fichiers, git). */
export const SOURCES_DEFAUT: SourceDef[] = [
  // La base compte seulement quand la copie est sur le NAS (la ligne « OK crm-db… » est la copie locale).
  { id: 'crm-base', titre: 'CRM · base de données', etiquette: 'sauvegarde', ok: '^NAS OK\\b' },
  { id: 'crm-fichiers', titre: 'CRM · fichiers', etiquette: 'fichiers', ok: '^OK\\b' },
  { id: 'crm-git', titre: 'CRM · git', etiquette: 'git', ok: '^OK\\b' },
]

const LIGNE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?: ?(UTC|Z|[+-]\d{2}:?\d{2}))? \[([^\]]+)\] (.*)$/
const ECHEC = /^(?:É|E)CHEC\b|\b(?:erreur|error|failed|échoué|echoue)\b/i

/** Les lignes datées du journal, dans l'ordre. Les heures sans fuseau sont lues en UTC (les scripts écrivent `date -u`). */
export function parseJournal(text: string): Ligne[] {
  const out: Ligne[] = []
  for (const raw of text.split('\n')) {
    const m = LIGNE.exec(raw.replace(/\r$/, ''))
    if (!m) continue
    const [, d, t, tz, tag, msg] = m
    const off = !tz || tz === 'UTC' || tz === 'Z' ? 'Z' : tz.length === 5 ? `${tz.slice(0, 3)}:${tz.slice(3)}` : tz
    const at = Date.parse(`${d}T${t}${off}`)
    if (Number.isNaN(at)) continue
    out.push({ at, tag, msg: msg.trim(), kind: ECHEC.test(msg) ? 'echec' : 'info' })
  }
  return out
}

const nombre = (n: number) => n.toLocaleString('fr-CA')
const UNITES: Record<string, string> = { K: 'Ko', M: 'Mo', G: 'Go', T: 'To' }

/** Ce qu'une réussite dit d'utile, en clair. */
export function detailDe(msg: string): string {
  let m = /\((\d+) copies? sur le NAS\)/.exec(msg)
  if (m) return `${nombre(Number(m[1]))} copies sur le NAS`
  m = /NAS : (\d+) fichiers?, ([\d.,]+)\s*([KMGT])/.exec(msg)
  if (m) return `${nombre(Number(m[1]))} fichiers · ${m[2].replace('.', ',')} ${UNITES[m[3]]}`
  m = /main=(\w+), (\d+) branches?/.exec(msg)
  if (m) return `${nombre(Number(m[2]))} branches · main ${m[1]}`
  return msg.replace(/^(?:NAS )?OK\b\s*[—:-]?\s*/, '').slice(0, 80)
}

const jourFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })

/** « 2026-12-20 » : le jour à l'heure du Québec. */
export function jourQuebec(ms: number): string {
  return jourFmt.format(new Date(ms))
}

function quatorzeJours(now: number): string[] {
  const jours: string[] = []
  // Midi au Québec, puis on recule d'un jour à la fois (sans souci des changements d'heure).
  const today = jourQuebec(now)
  let t = Date.parse(`${today}T12:00:00Z`)
  for (let i = 0; i < 14; i++, t -= 24 * H) jours.unshift(new Date(t).toISOString().slice(0, 10))
  return jours
}

const dernier = (l: Ligne[], kind: Ligne['kind']) => [...l].reverse().find((x) => x.kind === kind)

/** L'état d'une source à partir des lignes du journal. */
export function resumer(def: SourceDef, journal: string, lignes: Ligne[], now: number, seuilDefaut: number): SourceEtat {
  const seuilHeures = Number(def.seuilHeures ?? seuilDefaut)
  const ok = new RegExp(def.ok ?? '^OK\\b')
  const miennes = lignes.filter((l) => l.tag === def.etiquette).map((l): Ligne => (l.kind !== 'echec' && ok.test(l.msg) ? { ...l, kind: 'ok' } : l))
  const derniereOk = dernier(miennes, 'ok')
  const derniereEchec = dernier(miennes, 'echec')

  let statut: SourceEtat['statut']
  if (derniereEchec && (!derniereOk || derniereEchec.at > derniereOk.at)) statut = 'echec'
  else if (!derniereOk) statut = 'inconnue'
  else statut = now - derniereOk.at > seuilHeures * H ? 'vieille' : 'ok'

  const parJour = new Map<string, Jour['etat']>()
  for (const l of miennes) {
    if (l.kind === 'info') continue
    const j = jourQuebec(l.at)
    // Un échec suivi d'une réussite le même jour : la journée est réussie.
    parJour.set(j, l.kind === 'ok' ? 'ok' : 'echec')
  }

  return {
    id: def.id,
    titre: def.titre,
    journal,
    statut,
    seuilHeures,
    ...(derniereOk && { derniereReussite: derniereOk.at, detail: detailDe(derniereOk.msg) }),
    ...(derniereEchec && { derniereErreur: { at: derniereEchec.at, msg: derniereEchec.msg } }),
    lignes: miennes.slice(-6),
    jours: quatorzeJours(now).map((jour) => ({ jour, etat: parJour.get(jour) ?? 'rien' })),
  }
}
