/** Envoyer un fichier ou une photo dans le dossier courant du terminal (voir server/upload.ts). */

/** Un chemin prêt à coller dans un shell : tel quel s'il est simple, sinon entre apostrophes. */
export function shellQuote(p: string): string {
  return /^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`
}

/** Poste le fichier ; renvoie le chemin où il a été écrit. */
export async function uploadToTerminal(session: string, file: Blob & { name?: string }, f: typeof fetch = fetch): Promise<string> {
  const q = new URLSearchParams({ session, name: file.name || 'fichier' })
  const r = await f(`/api/b/terminal/upload?${q}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  })
  let body: { path?: string; error?: string } = {}
  try {
    body = await r.json()
  } catch {
    /* réponse vide */
  }
  if (!r.ok || typeof body.path !== 'string') {
    if (r.status === 413) throw new Error('Fichier trop gros.')
    throw new Error(body.error || `Envoi impossible (${r.status}).`)
  }
  return body.path
}
