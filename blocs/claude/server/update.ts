/**
 * Mises à jour de Claude Code : une session garde la version avec laquelle elle a démarré, donc les nouveaux
 * modèles n'y apparaissent qu'après « /restart » (Claude reprend la même conversation, dans le même processus).
 * Ici : quelle version est installée, laquelle est plus récente, et la boîte d'invite est-elle vraiment vide.
 */
import { realpath } from 'node:fs/promises'
import { basename } from 'node:path'

const VERSION = /^\d+\.\d+\.\d+$/

/** ~/.local/bin/claude est un lien vers …/versions/2.1.354 : le nom du fichier est la version installée. */
export async function installedVersion(bin: string): Promise<string | undefined> {
  try {
    const v = basename(await realpath(bin))
    return VERSION.test(v) ? v : undefined
  } catch {
    return undefined
  }
}

export function newer(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b || !VERSION.test(a) || !VERSION.test(b)) return false
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

const RULE = /^\s*[─━═-]{10,}\s*$/
// eslint-disable-next-line no-control-regex
const SGR = /\x1b\[([\d;:]*)m/g

/** Retire les couleurs ET le texte pâle (SGR 2) : les suggestions de Claude Code ne sont pas du texte tapé. */
function typedOnly(line: string): string {
  let out = ''
  let dim = false
  let at = 0
  for (const m of line.matchAll(SGR)) {
    if (!dim) out += line.slice(at, m.index)
    at = m.index + m[0].length
    const codes = m[1].split(';')
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]
      // 38;5;n et 38;2;r;g;b : le « 2 » est un argument de couleur, pas le mode pâle.
      if (c === '38' || c === '48') i += codes[i + 1] === '5' ? 2 : 4
      else if (c === '2') dim = true
      else if (c === '' || c === '0' || c === '22') dim = false
    }
  }
  return dim ? out : out + line.slice(at)
}

/** Ce qui est tapé dans la boîte d'invite (capture-pane -e) ; null si on ne la reconnaît pas. */
export function typedInput(screen: string): string | null {
  const raw = screen.replace(/\r/g, '').split('\n')
  // eslint-disable-next-line no-control-regex
  const plain = raw.map((l) => l.replace(/\x1b\[[\d;:]*m/g, ''))
  for (let i = plain.length - 1; i > 0; i--) {
    if (!/^\s*❯/.test(plain[i]) || !RULE.test(plain[i - 1])) continue
    const end = plain.findIndex((l, j) => j > i && RULE.test(l))
    if (end < 0) return null
    return raw.slice(i, end).map(typedOnly).join('\n').replace(/^\s*❯/, '').trim()
  }
  return null
}
