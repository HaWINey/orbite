/** Les commandes « / » : celles de Claude Code, plus les skills et commandes installés (perso, projet, extensions). */
import { open, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { SlashCommand } from './types.ts'

const BUILTIN: Array<[string, string]> = [
  ['model', 'Changer de modèle'],
  ['effort', 'Régler l’effort de réflexion'],
  ['compact', 'Résumer la conversation pour libérer de la place'],
  ['context', 'Voir la place utilisée'],
  ['usage', 'Voir les limites de l’abonnement'],
  ['clear', 'Repartir à neuf (nouvelle conversation)'],
  ['resume', 'Reprendre une ancienne conversation'],
  ['rewind', 'Revenir en arrière'],
  ['restart', 'Redémarrer avec la dernière version'],
  ['memory', 'Voir et modifier la mémoire'],
  ['permissions', 'Régler les permissions'],
  ['mcp', 'Gérer les connecteurs'],
  ['agents', 'Gérer les sous-agents'],
  ['config', 'Réglages de Claude Code'],
  ['fast', 'Mode rapide'],
  ['help', 'Aide'],
]

async function head(file: string): Promise<string> {
  const fh = await open(file, 'r')
  try {
    const b = Buffer.alloc(2048)
    const { bytesRead } = await fh.read(b, 0, b.length, 0)
    return b.subarray(0, bytesRead).toString('utf8')
  } finally {
    await fh.close()
  }
}
const describe = (s: string) => (/^description:\s*[>|]?-?\s*(.+)$/m.exec(s)?.[1] ?? '').replace(/^["']|["']$/g, '').slice(0, 140)

async function scan(dir: string, prefix = ''): Promise<SlashCommand[]> {
  const out: SlashCommand[] = []
  const add = async (name: string, file: string) => {
    if (!/^[\w.-]+$/.test(name)) return
    try {
      out.push({ name: prefix + name, desc: describe(await head(file)) })
    } catch {
      /* pas un skill */
    }
  }
  const ls = (d: string) => readdir(d).catch(() => [] as string[])
  await Promise.all([
    ...(await ls(join(dir, 'skills'))).map((n) => add(n, join(dir, 'skills', n, 'SKILL.md'))),
    ...(await ls(join(dir, 'commands'))).filter((n) => n.endsWith('.md')).map((n) => add(n.slice(0, -3), join(dir, 'commands', n))),
  ])
  return out
}

export async function listCommands(claudeHome: string, cwd: string): Promise<SlashCommand[]> {
  // Extensions du compte : plugins/synced/<compte>/<nom>[~gN]/skills ; skills du compte : skills/synced/<compte>/<nom>.
  const under = async (dir: string) => {
    const ls = (d: string) => readdir(d, { withFileTypes: true }).then((l) => l.filter((e) => e.isDirectory()).map((e) => join(d, e.name)), () => [] as string[])
    return (await Promise.all((await ls(dir)).map(ls))).flat()
  }
  const plugins = new Map((await under(join(claudeHome, 'plugins', 'synced'))).map((p) => [basename(p).replace(/~g\d+$/, ''), p]))
  const account = (await under(join(claudeHome, 'skills', 'synced'))).map(async (p): Promise<SlashCommand[]> => {
    const text = await head(join(p, 'SKILL.md')).catch(() => null)
    return text === null ? [] : [{ name: `anthropic-skills:${basename(p)}`, desc: describe(text) }]
  })
  const found = (await Promise.all([scan(join(cwd, '.claude')), scan(claudeHome), ...[...plugins].map(([n, p]) => scan(p, `${n}:`)), ...account])).flat()
  const all = new Map<string, SlashCommand>(BUILTIN.map(([name, desc]) => [name, { name, desc, builtin: true }]))
  for (const c of found.sort((a, b) => a.name.localeCompare(b.name))) if (!all.has(c.name)) all.set(c.name, c)
  return [...all.values()]
}
