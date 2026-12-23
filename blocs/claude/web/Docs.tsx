/** Les documents faits par Claude, à télécharger d'un toucher. */
import { useEffect, useState } from 'react'
import { Icon, outil } from '@orbite/core'
import type { DocFile } from '../server/types.ts'

export const downloadUrl = (session: string, path: string) =>
  `/api/b/claude/download?session=${encodeURIComponent(session)}&path=${encodeURIComponent(path)}`

export function size(n: number): string {
  if (n < 1024) return `${n} o`
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} Ko`
  return `${(n / 1024 ** 2).toFixed(1).replace('.', ',')} Mo`
}

/** `stamp` change quand la conversation avance : la liste est relue. */
export function useDocs(session: string, stamp: unknown): DocFile[] {
  const [docs, setDocs] = useState<DocFile[]>([])
  useEffect(() => setDocs([]), [session])
  useEffect(() => {
    let off = false
    const t = setTimeout(() => {
      fetch(`/api/b/claude/docs?session=${encodeURIComponent(session)}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((d) => !off && Array.isArray(d) && setDocs(d), () => {})
    }, 400)
    return () => {
      off = true
      clearTimeout(t)
    }
  }, [session, stamp])
  return docs
}

const FINI = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|csv|zip|gz|mp4|mov|webm|mp3|wav|m4a|png|jpe?g|gif|webp|ics)$/i

/** Sous la conversation : les derniers vrais documents (pas le code). */
export function DocStrip({ session, docs, projet }: { session: string; docs: DocFile[]; projet?: string }) {
  const last = docs.filter((d) => FINI.test(d.name)).slice(0, 4)
  if (!last.length) return null
  const Ranger = outil('RangerDocument')
  return (
    <div className="cl-docs" aria-label="Documents de la conversation">
      {last.map((d) => (
        <div key={d.path} className="cl-doc">
          <a className="cl-tele" href={downloadUrl(session, d.path)} download={d.name} title={d.path}>
            <Icon name="file" />
            <b>{d.name}</b>
            <span>{size(d.size)} · Télécharger</span>
          </a>
          {Ranger && <Ranger session={session} path={d.path} projet={projet} />}
        </div>
      ))}
    </div>
  )
}
