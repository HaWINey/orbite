/**
 * Le format d'une note : un fichier Markdown `<id>.md`, avec un petit front-matter facultatif.
 *
 *   ---
 *   epingle: true
 *   session: claude-crm
 *   conteneur: plex
 *   projet: orbite
 *   ---
 *   # Titre (la première ligne non vide)
 *   le texte…
 *
 * Une note sans réglage n'a pas de front-matter : c'est un Markdown tout simple — sauf si son texte
 * commence lui-même par « --- » : on écrit alors un front-matter vide (« ---\n---\n ») devant.
 */
import { createHash } from 'node:crypto'

export type NoteMeta = { epingle: boolean; session?: string; conteneur?: string; projet?: string }

/** Identifiant de note = nom du fichier sans « .md ». Jamais de « / », de « . » ni d'espace : pas d'évasion du dossier. */
export const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** Nom de session tmux ou de conteneur Docker lié (une seule ligne, sans « : » ni espace). */
export const LIEN = /^[\p{L}\p{N}_.@-]{1,64}$/u

export const normaliser = (s: string) => s.replace(/\r\n?/g, '\n')

export function titreDe(texte: string): string {
  const ligne = normaliser(texte)
    .split('\n')
    .map((l) => l.replace(/^\s*#{1,6}\s*/, '').trim())
    .find((l) => l.length > 0)
  return ligne ? ligne.slice(0, 120) : 'Sans titre'
}

/** Retire la syntaxe Markdown courante d'une ligne (pour les extraits). */
function brut(l: string): string {
  return l
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .trim()
}

export function extraitDe(texte: string, max = 160): string {
  const lignes = normaliser(texte).split('\n')
  const i = lignes.findIndex((l) => l.trim().length > 0)
  const reste = lignes
    .slice(i + 1)
    .map(brut)
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
  return reste.length > max ? reste.slice(0, max).trimEnd() + '…' : reste
}

export function lire(raw: string): { meta: NoteMeta; texte: string } {
  const s = normaliser(raw)
  const meta: NoteMeta = { epingle: false }
  if (!s.startsWith('---\n')) return { meta, texte: s }
  const fin = s.indexOf('\n---\n', 3)
  const finSeule = fin < 0 && s.endsWith('\n---') ? s.length - 4 : -1
  const stop = fin >= 0 ? fin : finSeule
  if (stop < 0) return { meta, texte: s }
  for (const ligne of s.slice(4, stop).split('\n')) {
    const m = /^([a-z]+):\s*(.*?)\s*$/.exec(ligne)
    if (!m) continue
    const [, k, v] = m
    if (k === 'epingle') meta.epingle = v === 'true'
    else if ((k === 'session' || k === 'conteneur' || k === 'projet') && LIEN.test(v)) meta[k] = v
  }
  return { meta, texte: fin >= 0 ? s.slice(fin + 5) : '' }
}

export function ecrire(meta: NoteMeta, texte: string): string {
  const lignes: string[] = []
  if (meta.epingle) lignes.push('epingle: true')
  if (meta.session && LIEN.test(meta.session)) lignes.push(`session: ${meta.session}`)
  if (meta.conteneur && LIEN.test(meta.conteneur)) lignes.push(`conteneur: ${meta.conteneur}`)
  if (meta.projet && LIEN.test(meta.projet)) lignes.push(`projet: ${meta.projet}`)
  const t = normaliser(texte)
  if (lignes.length) return `---\n${lignes.join('\n')}\n---\n${t}`
  // Un texte qui commence par « --- » (SKILL.md, Jekyll, ligne horizontale) serait relu comme un
  // front-matter : on le protège derrière un front-matter vide pour que l'aller-retour soit exact.
  return t.startsWith('---') ? `---\n---\n${t}` : t
}

/** Empreinte du texte seul : l'épingle ou les liens ne la changent pas (pas de faux conflit d'édition). */
export const versionDe = (texte: string) => createHash('sha1').update(normaliser(texte)).digest('hex').slice(0, 12)

/** « 2026-12-20-14h02 » à l'heure du Québec, avec « -2 », « -3 »… si déjà pris. */
export function idDuMoment(ms: number, pris: Set<string>): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Toronto',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  )
  const base = `${p.year}-${p.month}-${p.day}-${p.hour}h${p.minute}`
  if (!pris.has(base)) return base
  for (let n = 2; ; n++) if (!pris.has(`${base}-${n}`)) return `${base}-${n}`
}

/* ---------- Recherche plein texte ---------- */

/** Minuscules sans accents, même longueur que l'entrée (les positions restent valables pour l'extrait). */
const plier = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')

export type Trouve = { id: string; titre: string; extrait: string }

export function chercher(notes: Array<{ id: string; texte: string }>, q: string, max = 30): Trouve[] {
  const mots = plier(q).split(/\s+/).filter(Boolean)
  if (!mots.length) return []
  const out: Array<Trouve & { score: number }> = []
  for (const n of notes) {
    const texte = normaliser(n.texte)
    const titre = titreDe(texte)
    // On cherche sur un texte « plié » ligne par ligne, puis on découpe l'extrait dans le texte d'origine.
    const plat = texte.replace(/\s+/g, ' ')
    const plie = plat
      .split('')
      .map((c) => {
        const f = plier(c)
        return f.length === 1 ? f : c
      })
      .join('')
    if (!mots.every((m) => plie.includes(m))) continue
    const titrePlie = plier(titre)
    const score = mots.filter((m) => titrePlie.includes(m)).length
    // Extrait autour du premier mot trouvé dans le corps (le titre est déjà affiché).
    const ouTitre = plie.indexOf(titrePlie)
    const debutCorps = ouTitre < 0 ? 0 : ouTitre + titrePlie.length
    let pos = -1
    for (const m of mots) {
      const p = plie.indexOf(m, Math.max(0, debutCorps))
      if (p >= 0 && (pos < 0 || p < pos)) pos = p
    }
    let extrait: string
    if (pos < 0) extrait = extraitDe(texte, 120)
    else {
      const a = Math.max(debutCorps, pos - 40)
      const b = Math.min(plat.length, pos + 100)
      extrait = (a > debutCorps ? '…' : '') + plat.slice(a, b).trim() + (b < plat.length ? '…' : '')
    }
    out.push({ id: n.id, titre, extrait, score })
  }
  return out
    .sort((x, y) => y.score - x.score)
    .slice(0, max)
    .map(({ score: _s, ...r }) => r)
}
