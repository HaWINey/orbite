/**
 * Les documents que Claude a faits dans une conversation (même par un script : PDF, Word, vidéo…) : on relève les
 * chemins qu'il a écrits ou nommés, et on ne garde que les fichiers qui existent et datent de la conversation.
 * Seuls ces fichiers-là peuvent être téléchargés.
 */
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, normalize } from 'node:path'
import type { DocFile, FileChange, Item } from './types.ts'

const EXT = 'pdf|docx?|xlsx?|pptx?|odt|ods|csv|zip|tar\\.gz|png|jpe?g|gif|webp|avif|svg|mp4|mov|webm|mp3|wav|m4a|md|txt|html?|json|ics'
const QUOTED = new RegExp('[`"\'(]([^`"\'()\\n]{1,300}\\.(?:' + EXT + '))[`"\')]', 'gi')
const BARE = new RegExp('(?:^|[\\s=:>])((?:~|\\.{1,2})?/?[^\\s`"\'()<>|*;,]{1,300}\\.(?:' + EXT + '))(?=$|[\\s.,;:!?])', 'gim')

export function mentioned(items: Item[], cwd: string): string[] {
  const out = new Set<string>()
  const scan = (s: unknown) => {
    if (typeof s !== 'string') return
    for (const re of [QUOTED, BARE]) {
      for (const m of s.matchAll(re)) {
        const p = m[1].trim()
        if (/^[a-z]+:\/\//i.test(p) || p.includes('\0') || p.startsWith('//')) continue
        out.add(normalize(p.startsWith('~/') ? join(homedir(), p.slice(2)) : isAbsolute(p) ? p : join(cwd, p)))
      }
    }
  }
  for (const it of items) {
    if (it.kind === 'text') scan(it.text)
    else if (it.kind === 'tool' && it.status === 'ok') {
      scan(it.output)
      scan(it.input.command)
    }
  }
  return [...out].slice(-400)
}

export async function listDocs(items: Item[], files: FileChange[], cwd: string): Promise<DocFile[]> {
  const since = (items.find((i) => i.ts > 0)?.ts ?? Date.now()) - 60_000
  const written = new Set(files.map((f) => f.path))
  const out: DocFile[] = []
  await Promise.all(
    [...new Set([...written, ...mentioned(items, cwd)])].map(async (path) => {
      try {
        const st = await stat(path)
        if (st.isFile() && (written.has(path) || st.mtimeMs >= since)) out.push({ path, name: basename(path), size: st.size, mtime: st.mtimeMs })
      } catch {
        /* n'existe pas (ou plus) */
      }
    }),
  )
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 200)
}
