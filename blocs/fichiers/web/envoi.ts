/** Envoyer des fichiers dans un dossier, par morceaux : une coupure de réseau se reprend toute seule où elle en était. */
import { useCallback, useRef, useState } from 'react'
import { lire } from './api.ts'

const MORCEAU = 16 * 1024 * 1024
const ATTENTES = [1, 2, 4, 8, 15, 30, 30, 30]

/** Le même fichier vers le même dossier donne le même id : renvoyé après une fermeture de page, il reprend. */
export function empreinte(s: string): string {
  let r = ''
  for (let graine = 1; graine <= 4; graine++) {
    let h = 0x811c9dc5 ^ (graine * 0x9e3779b1)
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193 + graine * 2)
    r += ((h ^ (h >>> 15)) >>> 0).toString(16).padStart(8, '0')
  }
  return r
}

class Refus extends Error {}
function poster(url: string, corps: Blob, onPct: (n: number) => void): Promise<{ recu: number; chemin?: string }> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest()
    x.open('POST', url)
    x.setRequestHeader('content-type', 'application/octet-stream')
    x.upload.onprogress = (e) => onPct(e.loaded)
    x.onload = () => {
      let d: { recu: number; chemin?: string; error?: string } = { recu: 0 }
      try {
        d = JSON.parse(x.responseText)
      } catch {
        /* réponse vide */
      }
      if (x.status === 200) ok(d)
      // 409 : à reprendre ailleurs ; 5xx sauf disque plein : le serveur redémarre. Le reste est un vrai refus.
      else if (x.status === 409 || (x.status >= 500 && x.status !== 507)) no(new Error(d.error))
      else no(new Refus(d.error || 'Envoi refusé.'))
    }
    x.onerror = () => no(new Error('coupé'))
    x.send(corps)
  })
}

export async function envoyer(dossier: string, f: File, onEtat: (pct: number, attend: boolean) => void, attendre = (s: number) => new Promise((r) => setTimeout(r, s * 1000))): Promise<string> {
  const id = empreinte(`${dossier}\0${f.name}\0${f.size}\0${f.lastModified}`)
  const pct = (n: number) => (f.size ? Math.min(100, Math.round((n / f.size) * 100)) : 100)
  let rates = 0
  for (;;) {
    try {
      let { recu } = await lire<{ recu: number }>('envoi', { dossier, id })
      for (;;) {
        const debut = recu
        onEtat(pct(debut), false)
        const q = new URLSearchParams({ dossier, nom: f.name, id, debut: String(debut), total: String(f.size) })
        const r = await poster(`/api/b/fichiers/envoyer?${q}`, f.slice(debut, debut + MORCEAU), (n) => onEtat(pct(debut + n), false))
        if (r.chemin) return r.chemin
        recu = r.recu
        rates = 0
      }
    } catch (e) {
      if (e instanceof Refus || rates >= ATTENTES.length) throw e instanceof Refus ? e : new Error('Le réseau est coupé. Redonne le fichier : l’envoi reprendra où il était.')
      onEtat(-1, true)
      await attendre(ATTENTES[rates++])
    }
  }
}

export type Envoi = { id: number; nom: string; dossier: string; pct: number; attend?: boolean; erreur?: string; fini?: boolean }
let n = 0
export function useEnvois(onFini: () => void) {
  const [envois, setEnvois] = useState<Envoi[]>([])
  const file = useRef<Promise<unknown>>(Promise.resolve())
  const fini = useRef(onFini)
  fini.current = onFini
  const ajouter = useCallback((dossier: string, fichiers: File[]) => {
    for (const f of fichiers) {
      const id = ++n
      const patch = (p: Partial<Envoi>) => setEnvois((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)))
      setEnvois((l) => [...l.filter((x) => !x.fini), { id, nom: f.name, dossier, pct: 0 }])
      // Un à la fois : le réseau du téléphone suit mieux.
      file.current = file.current.then(() =>
        envoyer(dossier, f, (pct, attend) => patch(attend ? { attend } : { pct, attend })).then(
          () => {
            patch({ pct: 100, fini: true, attend: false })
            fini.current()
            setTimeout(() => setEnvois((l) => l.filter((x) => x.id !== id)), 4000)
          },
          (e: Error) => patch({ erreur: e.message, attend: false }),
        ),
      )
    }
  }, [])
  return { envois, ajouter, oublier: (id: number) => setEnvois((l) => l.filter((x) => x.id !== id)) }
}
