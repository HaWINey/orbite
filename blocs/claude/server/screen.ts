/**
 * Lecture de l'écran tmux de Claude Code (capture-pane -p -J). L'écran est la source du temps réel
 * (essai du Plan 1, design de repli) : il dit si Claude est au repos, au travail ou s'il attend une permission.
 *
 * Motifs (Claude Code v2) :
 * - travail : une ligne d'animation « ✻ Pondering… (12s · ↓ 1.2k tokens · esc to interrupt) » ;
 * - permission : un panneau « Do you want to proceed? » avec des options « ❯ 1. Yes / 2. … / 3. No … ».
 *   Seul le panneau d'options EN BAS de l'écran compte (rien après lui que son pied « Esc to cancel ») : une
 *   question dans le texte de Claude ou un vieux panneau resté au-dessus de la boîte d'invite reste « au repos ».
 * Le format est interne à Claude Code : on reste tolérant et on ne devine jamais une touche à envoyer.
 */
import { createHash } from 'node:crypto'
import { parseMenu } from './menu.ts'
import type { LiveState, Prompt, PromptOption, ScreenKind } from './types.ts'

const QUESTION = /Do you want to (proceed|make this edit|create|overwrite|run|allow)/i
const RULE = /^\s*[─━═-]{10,}\s*$/
const BOX_TOP = /^\s*╭/
const BOX_BOTTOM = /^\s*╰/
const OPTION = /^\s*(❯\s*)?(\d{1,2})\.\s+(.*\S)\s*$/
const CURSOR_OPTION = /^\s*❯\s*\d{1,2}\.\s+\S/
const WORKING = /esc to interrupt/i
/** La ligne d'animation seule : « ✻ Mulling… (2s · ↓ 8 tokens) ». Finie, elle perd ses points : « ✻ Brewed for 41s ». */
const SPINNER = /^[·✢✳✶✻✽*+]\s+\S.*…(\s*\(.*\)?)?\s*$/
/** Ce qui ne peut pas suivre un panneau de permission ouvert : la boîte d'invite, une sortie de Claude, le travail. */
const AFTER_PANEL = /^\s*(❯|⏺|⎿)|esc to interrupt/i
/** Le pied du panneau (« Esc to cancel · Tab to add additional instructions ») : quelques lignes au plus. */
const MAX_FOOTER = 3

export function classify(screen: string): ScreenKind {
  if (findPanel(screen.replace(/\r/g, '').split('\n'))) return 'permission'
  if (parseMenu(screen)) return 'menu'
  if (WORKING.test(screen) || spinner(screen.replace(/\r/g, '').split('\n')) >= 0) return 'working'
  return 'idle'
}

/**
 * La ligne d'animation juste au-dessus de la boîte d'invite (-1 sinon). Depuis la v2.1.356, « esc to interrupt » est dans
 * le pied, et disparaît dès qu'un texte est tapé : sans cette ligne, Claude aurait l'air au repos à chaque message écrit.
 * Entre les deux, seulement du vide ou des lignes en retrait (liste de tâches, « ⎿ Tip »).
 */
function spinner(raw: string[]): number {
  const p = findLast(raw, (l) => /^\s*❯/.test(l))
  if (p < 1 || !RULE.test(raw[p - 1])) return -1
  let i = p - 2
  while (i >= 0 && (blank(raw[i]) || /^\s/.test(raw[i]))) i--
  return i >= 0 && SPINNER.test(raw[i]) ? i : -1
}

/** La suite d'une option repliée par Claude Code : en retrait d'au moins 4, sans numéro. */
const wraps = (lines: string[], i: number) => /^ {4,}\S/.test(lines[i]) && !OPTION.test(lines[i])
/** En remontant : cette suite appartient-elle bien à une option numérotée juste au-dessus ? */
function above(lines: string[], i: number): boolean {
  while (i > 0 && wraps(lines, i)) i--
  return OPTION.test(lines[i])
}

type Panel = { lines: string[]; first: number; last: number; options: PromptOption[]; cursor: number; q: number }

/**
 * Le panneau d'options de permission, s'il est en bas de l'écran : un bloc d'options numérotées avec le curseur ❯,
 * au moins un « Yes » et un « No », et après lui seulement des lignes vides, le bas du cadre ou un court pied.
 * La question (q) n'est prise que sur la ligne juste au-dessus des options ; -1 sinon.
 */
function findPanel(raw: string[]): Panel | null {
  const lines = raw.map(unbox)
  const c = findLast(lines, (l) => CURSOR_OPTION.test(l))
  if (c < 0) return null
  let first = c
  while (first > 0 && (OPTION.test(lines[first - 1]) || (wraps(lines, first - 1) && !!above(lines, first - 1)))) first--
  let last = c
  while (last + 1 < lines.length && (OPTION.test(lines[last + 1]) || wraps(lines, last + 1))) last++

  const options: PromptOption[] = []
  let cursor = 1
  for (let i = first; i <= last; i++) {
    const m = OPTION.exec(lines[i])
    if (!m) {
      options.at(-1)!.label += ' ' + lines[i].trim() // suite d'une option trop longue pour une ligne
      continue
    }
    const n = Number(m[2])
    options.push({ n, label: m[3].trim() })
    if (m[1]) cursor = n
  }
  if (!options.some((o) => /^yes\b/i.test(o.label)) || !options.some((o) => /^no\b/i.test(o.label))) return null

  // La boîte d'invite (règle, « ❯ … », règle) n'est pas un panneau, même si l’utilisateur y a tapé « 1. Yes ».
  if (first > 0 && RULE.test(raw[first - 1]) && last + 1 < raw.length && RULE.test(raw[last + 1])) return null

  // Rien de vivant sous le panneau : sinon c'est un vieux panneau, déjà répondu, resté dans l'historique.
  let footer = 0
  for (let i = last + 1; i < raw.length; i++) {
    if (blank(lines[i]) || BOX_BOTTOM.test(raw[i])) continue
    if (AFTER_PANEL.test(lines[i]) || RULE.test(raw[i]) || ++footer > MAX_FOOTER) return null
  }

  let q = first - 1
  while (q >= 0 && blank(lines[q])) q--
  if (q >= 0 && !(QUESTION.test(lines[q]) || /\?\s*$/.test(lines[q]))) q = -1
  return { lines, first, last, options, cursor, q }
}

/** Retire les bords d'un cadre (│ … │) : il reste le contenu, indentation comprise. */
function unbox(line: string): string {
  const m = /^\s*│ ?(.*?)\s*│?\s*$/.exec(line)
  return m ? m[1] : line.replace(/\s+$/, '')
}

const blank = (l: string) => l.trim() === ''

export type ParsedScreen = Pick<LiveState, 'verb' | 'secs' | 'prompt' | 'menu' | 'live'> & { kind: ScreenKind }

export function parseScreen(screen: string): ParsedScreen {
  const raw = screen.replace(/\r/g, '').split('\n')
  const kind = classify(screen)
  let cut = raw.length
  const out: ParsedScreen = { kind }
  if (kind === 'permission' || kind === 'menu') {
    const menu = parseMenu(screen)
    if (menu) out.menu = menu
  }

  if (kind === 'permission') {
    const parsed = parsePrompt(raw)
    if (parsed) {
      out.prompt = parsed.prompt
      cut = parsed.start
    }
  } else if (kind === 'working') {
    const s = spinner(raw)
    const i = s >= 0 ? s : findLast(raw, (l) => WORKING.test(l))
    cut = i
    const line = raw[i]
    const verb = /^\s*\S\s+(.+?…)/.exec(line)?.[1] ?? /^\s*\S\s+([^(]+?)\s*\(/.exec(line)?.[1]
    if (verb) out.verb = verb.trim()
    const inner = /\(([^)]*)\)/.exec(line)?.[1] ?? ''
    const t = /^\s*(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?/.exec(inner.split('·')[0])
    if (t && (t[1] || t[2] || t[3])) out.secs = Number(t[1] ?? 0) * 3600 + Number(t[2] ?? 0) * 60 + Number(t[3] ?? 0)
  } else {
    // Au repos : on coupe à la règle qui précède la boîte d'invite « ❯ ».
    const p = findLast(raw, (l) => /^\s*❯/.test(l))
    if (p > 0 && RULE.test(raw[p - 1])) cut = p - 1
  }

  out.live = raw
    .slice(0, cut)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => !blank(l) && !RULE.test(l))
    .slice(-12)
  return out
}

function findLast(a: string[], f: (l: string) => boolean): number {
  for (let i = a.length - 1; i >= 0; i--) if (f(a[i])) return i
  return -1
}

function parsePrompt(raw: string[]): { prompt: Prompt; start: number } | null {
  const panel = findPanel(raw)
  if (!panel) return null
  const { lines, options, cursor } = panel
  // Le haut du contenu : juste au-dessus de la question, ou des options s'il n'y a pas de question.
  const above = panel.q >= 0 ? panel.q : panel.first

  // Le haut du panneau : un cadre ╭, une règle, ou la sortie de Claude (⏺) juste au-dessus.
  let start = 0
  for (let i = above - 1; i >= 0; i--) {
    if (BOX_TOP.test(raw[i]) || RULE.test(raw[i])) {
      start = i
      break
    }
    if (/^\s*⏺/.test(raw[i])) {
      start = i + 1
      break
    }
  }
  const content = lines.slice(BOX_TOP.test(raw[start]) || RULE.test(raw[start]) ? start + 1 : start, above).filter((l) => !blank(l) && !RULE.test(l))
  const title = (content[0] ?? '').trim()
  const body = content.slice(1).map((l) => l.trim())
  const question = panel.q >= 0 ? lines[panel.q].trim() : ''
  const key = createHash('sha1')
    .update(JSON.stringify([title, body, question, options.map((o) => o.label)]))
    .digest('hex')
    .slice(0, 12)
  return { prompt: { title, body, question, options, cursor, key }, start }
}

export type Choice = 'yes' | 'always' | 'no'

const ALWAYS = /don.t ask again|always|for (this|the) session|allow all/i

/** Les touches à envoyer pour répondre à une demande : jamais de chiffre deviné, on déplace le curseur. */
export function keysFor(prompt: Prompt, choice: Choice): string[] {
  if (choice === 'no') return ['Escape']
  const yes = prompt.options.filter((o) => /^yes\b/i.test(o.label))
  const target = choice === 'yes' ? yes.find((o) => !ALWAYS.test(o.label)) : yes.find((o) => ALWAYS.test(o.label))
  if (!target) {
    throw new Error(choice === 'always' ? "Pas d'option « Toujours » dans cette demande." : "Pas d'option « Oui » dans cette demande.")
  }
  const diff = target.n - prompt.cursor
  return [...Array(Math.abs(diff)).fill(diff > 0 ? 'Down' : 'Up'), 'Enter']
}
