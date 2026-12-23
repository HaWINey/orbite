import type { Sources } from './sources.ts'
import type { Appli } from './verifier.ts'

/**
 * Choisir nous-mêmes la version de remplacement. La recherche automatique de Radarr et Sonarr reprend le même faux
 * dès qu'un autre site l'offre : leur liste noire va par site. Ici on retient l'empreinte et le nom, peu importe le site.
 */
export type Faux = { ids: string[]; noms: string[] }
export type Manque = { appli: Appli; id: number; cible: number; quoi: string; minutes: number; sortie?: number; raison?: string }

const MAX = 1000
/** Le même nom écrit autrement (« …-NTb.exe », « … NTb  exe », « - … NTb ») donne la même chose. */
export const nomme = (t: unknown) => String(t ?? '').toLowerCase().replace(/\[[^\]]*\]/g, ' ').replace(/[\s.]+(exe|scr|7z|zip|mkv|mp4)\s*$/, '').replace(/[^\p{L}\p{N}]+/gu, '')
export const PIEGE = /[\s.](exe|scr|bat|msi|lnk|7z|zip|rar)\s*$|selfextract/i
export const connu = (faux: Faux, id: unknown) => typeof id === 'string' && faux.ids.includes(id.toUpperCase())
export function retenir(faux: Faux, x: { downloadId?: string; title?: string }) {
  const id = x.downloadId?.toUpperCase()
  if (id && !faux.ids.includes(id)) faux.ids = [...faux.ids, id].slice(-MAX)
  const nom = nomme(x.title)
  if (nom && !faux.noms.includes(nom)) faux.noms = [...faux.noms, nom].slice(-MAX)
}

/** Les versions acceptables, la meilleure selon le profil de Radarr ou Sonarr en premier. */
export function trier(versions: any[], m: Manque, faux: Faux, noirs: Set<string>, maintenant: number): any[] {
  const plancher = (m.minutes || 20) * 2_500_000
  // Mise en ligne bien avant la sortie : probablement un faux, donc en dernier recours seulement.
  const tot = (v: any) => (m.sortie && typeof v.ageHours === 'number' && maintenant - v.ageHours * 3_600_000 < m.sortie - 36 * 3_600_000 ? 1 : 0)
  return versions
    .filter((v) => {
      const refus = ((v.rejections ?? []) as any[]).map((r) => String(r?.reason ?? r))
      // Ce qu'on vient de retirer peut encore compter comme « dans la file » quelques secondes.
      if (v.downloadAllowed === false || (!v.approved && !(refus.length && refus.every((r) => /^release in queue/i.test(r))))) return false
      if (v.fullSeason || v.episodeRequested === false || v.seeders === 0 || !(v.size >= plancher) || PIEGE.test(v.title ?? '')) return false
      const nom = nomme(v.title)
      return !connu(faux, v.infoHash) && !faux.noms.includes(nom) && !noirs.has(nom)
    })
    .sort((a, b) => tot(a) - tot(b) || (a.releaseWeight ?? 0) - (b.releaseWeight ?? 0))
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Cherche, prend une version, et vérifie qu'elle n'est pas un faux déjà vu sous un autre nom. Rend false si rien de bon. */
export async function remplacer(src: Sources, m: Manque, faux: Faux, now: () => number, attente: number): Promise<boolean> {
  const api = src[m.appli]
  const champ = m.appli === 'radarr' ? 'movieId' : 'episodeId'
  const noire = await api('/blocklist?page=1&pageSize=1000&sortKey=date&sortDirection=descending').catch(() => null)
  const noirs = new Set<string>((noire?.records ?? []).map((x: any) => nomme(x.sourceTitle)))
  // Tous les sites sont interrogés : souvent de 20 à 40 secondes.
  const versions: any[] = await api(`/release?${champ}=${m.id}`, { signal: AbortSignal.timeout(150_000) })
  let essais = 0
  for (const v of trier(versions, m, faux, noirs, now())) {
    // Retenu en cours de route : le même faux est souvent offert plusieurs fois.
    if (faux.noms.includes(nomme(v.title))) continue
    if (++essais > 5) break
    try {
      await api('/release', { method: 'POST', body: JSON.stringify({ guid: v.guid, indexerId: v.indexerId }), signal: AbortSignal.timeout(60_000) })
    } catch { continue }
    let revenu: any
    for (let i = 0; i < 6; i++) {
      await pause(attente)
      const q = await api('/queue?pageSize=1000').catch(() => null)
      const x = (q?.records ?? []).find((y: any) => y[champ] === m.id)
      if (!x) continue
      if (connu(faux, x.downloadId)) revenu = x
      break
    }
    if (!revenu) return true
    retenir(faux, { downloadId: revenu.downloadId, title: v.title })
    await api('/queue/bulk?removeFromClient=true&blocklist=true&skipRedownload=true', { method: 'DELETE', body: JSON.stringify({ ids: [revenu.id] }) })
  }
  return false
}
