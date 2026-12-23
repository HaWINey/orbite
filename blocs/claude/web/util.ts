import { useEffect, useLayoutEffect, useRef } from 'react'
import type { Prompt } from '../server/types.ts'

/** Garde le défilement collé en bas tant que l’utilisateur ne remonte pas lire. */
export function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const f = () => (stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80)
    el.addEventListener('scroll', f, { passive: true })
    return () => el.removeEventListener('scroll', f)
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [dep])
  return ref
}

export const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p

/** Chemin relatif au dossier de la session quand il y est. */
export function rel(p: string, cwd?: string): string {
  if (cwd && p.startsWith(cwd.endsWith('/') ? cwd : cwd + '/')) return p.slice(cwd.length).replace(/^\//, '')
  return p
}

/** « Toujours pour npm test » à partir de « Yes, and don't ask again for npm test commands in /docker/crm ». */
export function alwaysLabel(p: Prompt): string | null {
  const o = p.options.find((x) => /^yes\b/i.test(x.label) && /don.t ask again|always|session/i.test(x.label))
  if (!o) return null
  const what = /for (.+?) commands/i.exec(o.label)?.[1]
  return what ? `Toujours pour ${what}` : 'Toujours'
}
