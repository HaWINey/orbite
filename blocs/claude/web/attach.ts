/** Pièces jointes : envoyées tout de suite au serveur, leur chemin part avec le prochain message. */
import { useCallback, useEffect, useState } from 'react'
import { surDon, type FichierServeur } from '@orbite/core'

export type Piece = { id: number; name: string; pct: number; path?: string; error?: string }

export type Upload = (session: string, file: File, onPct: (n: number) => void) => Promise<string>
const xhr: Upload = (session, file, onPct) =>
  new Promise((ok, no) => {
    const x = new XMLHttpRequest()
    x.open('POST', `/api/b/claude/upload?${new URLSearchParams({ session, name: file.name || 'image.png' })}`)
    x.setRequestHeader('content-type', 'application/octet-stream')
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100))
    x.onload = () => {
      let b: any = {}
      try {
        b = JSON.parse(x.responseText)
      } catch {
        /* réponse vide */
      }
      if (x.status === 200 && b.path) ok(b.path)
      else no(new Error(b.error || `Envoi impossible (${x.status}).`))
    }
    x.onerror = () => no(new Error('L’envoi a été coupé.'))
    x.send(file)
  })
let upload = xhr
/** Tests. */
export const setUpload = (u: Upload | null) => (upload = u ?? xhr)

let n = 0
export function usePieces(session: string) {
  const [pieces, setPieces] = useState<Piece[]>([])
  const patch = (id: number, p: Partial<Piece>) => setPieces((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)))
  const add = useCallback(
    (files: Iterable<File>) => {
      for (const f of files) {
        const id = ++n
        setPieces((l) => [...l, { id, name: f.name || 'image collée', pct: 0 }])
        upload(session, f, (pct) => patch(id, { pct })).then((path) => patch(id, { path, pct: 100 }), (e: Error) => patch(id, { error: e.message }))
      }
    },
    [session],
  )
  /** Déjà sur le serveur : le chemin suffit, rien n'est copié. */
  const addServeur = useCallback((l: FichierServeur[]) => {
    setPieces((x) => [...x, ...l.filter((d) => !x.some((p) => p.path === d.path)).map((d) => ({ id: ++n, name: d.nom, pct: 100, path: d.path }))])
  }, [])
  useEffect(() => surDon(session, addServeur), [session, addServeur])
  const remove = (id: number) => setPieces((l) => l.filter((x) => x.id !== id))
  return { pieces, add, addServeur, remove, clear: () => setPieces([]) }
}

export const withPieces = (text: string, pieces: Piece[]) => {
  const paths = pieces.flatMap((p) => (p.path ? [p.path] : []))
  if (!paths.length) return text
  return `${text}${text ? '\n\n' : ''}${paths.length > 1 ? 'Fichiers joints' : 'Fichier joint'} :\n${paths.join('\n')}`
}
