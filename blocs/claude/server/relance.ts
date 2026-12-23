/**
 * Rouvrir une session que « /restart » refuse. Claude Code ne redémarre pas sur place une session lancée avec une
 * consigne ajoutée (toutes celles ouvertes depuis un projet) ou des réglages à part : il dit « Can't switch to the
 * new version » et ne change rien. On la ferme donc avec /exit, puis on relance la même ligne avec --resume.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Les options qui font refuser « /restart ». */
const REFUSE = /^--(append-system-prompt|system-prompt|settings|setting-sources|tools|allowed-?tools|disallowed-?tools)(-file)?(=|$)/i

/** Options qu'on sait remettre telles quelles, avec leur valeur ou sans. */
const VALEUR = new Set(['--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file',
  '--settings', '--setting-sources', '--permission-mode', '--model', '--effort'])
const SEULE = new Set(['--dangerously-skip-permissions'])

/** Les arguments exacts du processus (sans le programme) ; null s'ils sont illisibles. */
export async function argsDe(pid: number, proc = '/proc'): Promise<string[] | null> {
  try {
    const a = (await readFile(join(proc, String(pid), 'cmdline'), 'utf8')).split('\0')
    a.pop() // le dernier \0
    return a.slice(1)
  } catch {
    return null
  }
}

export const refuseRestart = (args: string[]) => args.some((a) => REFUSE.test(a))

/**
 * Les options à remettre, sans l'ancienne reprise. null si on n'est pas sûr de tout comprendre : une première
 * demande passée en argument (claude "fais ceci") repartirait une deuxième fois.
 */
export function optionsGardees(args: string[]): string[] | null {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const nom = a.split('=')[0]
    if (a === '--continue' || a === '-c') continue
    if (nom === '--resume' || a === '-r') {
      if (a === nom && args[i + 1] !== undefined && !args[i + 1].startsWith('-')) i++
    } else if (SEULE.has(a)) out.push(a)
    else if (VALEUR.has(nom) && a !== nom) out.push(a)
    else if (VALEUR.has(a) && args[i + 1] !== undefined) out.push(a, args[++i])
    else return null
  }
  return out
}

const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)

export const ligneRelance = (cwd: string, bin: string, args: string[]) => `cd ${quote(cwd)} && ${[bin, ...args].map(quote).join(' ')}`
