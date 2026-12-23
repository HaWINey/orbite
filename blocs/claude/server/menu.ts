/**
 * Les menus de Claude Code (question à choix, /model, /effort, dossier de confiance…), lus à l'écran pour en faire
 * des boutons. Un menu : pas de boîte d'invite, et en bas une ligne de touches (« enter to select · esc to cancel »).
 * On ne devine rien : le curseur est déplacé, l'écran relu, et la touche finale ne part que s'il est au bon endroit.
 */
import { createHash } from 'node:crypto'
import type { Menu, MenuHint, MenuOption } from './types.ts'

const RULE = /^\s*[─━═]{10,}\s*$/
const EDGE = /^\s*[─━═▔]{10,}\s*$/
const DASH = /^\s*╌{10,}\s*$/
const FOOT = /\b(esc|enter) to (?!interrupt)\w/i
const NUMBERED = /^\s*(❯)?\s*(\d{1,2})\.\s+(\S.*?)\s*$/
const EXTRA = /^\s*(❯)?\s*(?:▸\s*)?(Next|Submit|More models)\s*$/
const indent = (l: string) => l.length - l.trimStart().length

export function hasInvite(raw: string[]): boolean {
  for (let i = raw.length - 1; i > 0; i--) {
    if (/^\s*❯/.test(raw[i]) && RULE.test(raw[i - 1])) return raw.slice(i + 1).some((l) => RULE.test(l))
  }
  return false
}

const KEY: Record<string, string[]> = { esc: ['Escape'], enter: ['Enter'], tab: ['Tab'], space: ['Space'], 'shift+tab': ['BTab'], '←/→': ['Left', 'Right'], '↑/↓': ['Up', 'Down'] }

function hints(foot: string): MenuHint[] {
  const out: MenuHint[] = []
  for (const part of foot.split('·')) {
    const m = /(\S+) to (.+?)\s*$/.exec(part)
    if (!m) continue
    const k = m[1].toLowerCase()
    for (const key of KEY[k] ?? (/^[a-z]$/.test(k) ? [k] : [])) out.push({ key, does: m[2].trim() })
  }
  return out
}

function option(label: string, cursor: boolean): MenuOption & { cursor: boolean } {
  const box = /^\[(.)\]\s*(.*)$/.exec(label)
  const [name, ...rest] = (box ? box[2] : label).split(/\s{2,}/)
  return {
    label: name,
    ...(rest.length && { desc: rest.join(' ') }),
    ...(box && { checked: box[1] !== ' ' }),
    ...(/^type something/i.test(name) && { free: true }),
    cursor,
  }
}

export function parseMenu(screen: string): Menu | null {
  const raw = screen.replace(/\r/g, '').split('\n').map((l) => l.trimEnd())
  if (hasInvite(raw)) return null
  while (raw.length && !raw.at(-1)) raw.pop()
  let f = raw.length - 1
  while (f >= 0 && f > raw.length - 4 && !FOOT.test(raw[f])) f--
  if (f < 0 || !FOOT.test(raw[f])) return null
  let top = f - 1
  while (top >= 0 && !EDGE.test(raw[top])) top--
  const lines = raw.slice(top + 1, f).filter((l) => !/^\s*[◐○●◉◯].*←\/→ to adjust/.test(l)) // l'effort a son bouton

  const opts: Array<MenuOption & { cursor: boolean }> = []
  let first = lines.length
  if (lines.some((l) => NUMBERED.test(l) && l.includes('❯')) || (lines.some((l) => NUMBERED.test(l)) && lines.some((l) => EXTRA.test(l) && l.includes('❯')))) {
    lines.forEach((l, i) => {
      const n = NUMBERED.exec(l)
      const x = n || !opts.length ? null : EXTRA.exec(l)
      if (n || x) {
        first = Math.min(first, i)
        opts.push(n ? option(n[3], !!n[1]) : option(x![2], !!x![1]))
      } else if (opts.length && l.trim()) {
        const o = opts.at(-1)!
        o.desc = `${o.desc ? o.desc + ' ' : ''}${l.trim()}`.slice(0, 300)
      }
    })
  } else {
    const c = lines.findIndex((l) => /^\s*❯\s+\S/.test(l))
    if (c >= 0) {
      const col = /^\s*❯\s+/.exec(lines[c])![0].length
      const same = (i: number) => i >= 0 && i < lines.length && !!lines[i] && indent(lines[i]) === col
      let a = c
      let b = c
      while (same(a - 1)) a--
      while (same(b + 1)) b++
      first = a
      for (let i = a; i <= b; i++) opts.push(option(lines[i].replace('❯', ' ').trim(), i === c))
    }
  }
  const body = lines
    .slice(0, first)
    .filter((l) => l.trim() && !DASH.test(l) && !/^\s*Ask(\s{2,}| · )/.test(l))
    .map((l) => l.replace(/^(\s*)│ ?/, '$1'))
    .slice(0, 14)
  const cut = Math.min(...body.map(indent), 40)
  const shown = body.map((l) => l.slice(cut))
  const key = createHash('sha1').update(JSON.stringify([shown, opts.map((o) => o.label)])).digest('hex').slice(0, 12)
  return { body: shown, options: opts.map(({ cursor: _c, ...o }) => o), cursor: opts.findIndex((o) => o.cursor), hints: hints(raw[f]), key }
}
