import { connu, PIEGE, retenir, type Faux, type Manque } from './choisir.ts'
import type { Sources } from './sources.ts'
import type { Verification } from './types.ts'

/**
 * « Vérifier » : tranche les téléchargements coincés de Radarr et Sonarr.
 * Rien n'est jeté dans le doute : ce qui n'est pas reconnu reste là, avec la raison en français.
 */
export type Verdict = 'faux' | 'connu' | 'mort' | 'inutile' | 'examiner' | 'attendre'
export type Appli = 'radarr' | 'sonarr'

const FAUX = /\.(exe|scr|bat|cmd|com|msi|lnk|vbs|js|ps1|jar|apk|dmg|iso|zipx|7z|arj)$/i
const PASSAGER = 2 * 86_400_000
const messages = (x: any): string[] => (x.statusMessages ?? []).flatMap((m: any) => (m.messages ?? []) as string[])
export const possede = (x: any) => !!(x.episodeHasFile || x.episode?.hasFile || x.movie?.hasFile)

export function juger(x: any, maintenant: number, faux?: Faux): Verdict {
  if (faux && connu(faux, x.downloadId)) return 'connu'
  if (x.status === 'failed') return 'mort'
  const age = maintenant - Date.parse(x.added ?? '')
  if (x.trackedDownloadState === 'downloading' && PIEGE.test(x.title ?? '')) return 'faux'
  if (x.trackedDownloadState === 'downloading') return /stalled|no connections|metadata/i.test(x.errorMessage ?? '') && age > PASSAGER ? 'mort' : 'attendre'
  if (x.trackedDownloadState !== 'importPending' && x.trackedDownloadState !== 'importBlocked') return 'attendre'
  const m = messages(x)
  // « No files found are eligible for import in …/Episode.exe » : un faux, souvent un virus.
  if (m.some((t) => /no files found are eligible/i.test(t) && FAUX.test(t.trim())) || m.some((t) => /executable file|dangerous file/i.test(t))) return 'faux'
  if (m.length && m.every((t) => /^sample$/i.test(t.trim()))) return 'faux'
  if (m.length && m.every((t) => /not an? (custom format )?upgrade/i.test(t))) return 'inutile'
  return x.trackedDownloadStatus === 'ok' ? 'attendre' : 'examiner'
}

export const DETAILS: Record<Exclude<Verdict, 'attendre'>, string> = {
  faux: 'Faux fichier : ce n’est pas une vraie vidéo.',
  connu: 'Le même faux est revenu.',
  mort: 'Personne ne le partage.',
  inutile: 'Pas mieux que ce que tu as déjà.',
  examiner: 'Le fichier est arrivé, mais il n’a pas été rangé.',
}

const deux = (n: unknown) => String(n ?? 0).padStart(2, '0')
function manqueDe(appli: Appli, x: any): Manque {
  if (appli === 'radarr') return { appli, id: x.movieId, cible: x.movieId, quoi: '', minutes: x.movie?.runtime ?? 0 }
  const e = x.episode ?? {}
  const sortie = Date.parse(e.airDateUtc ?? '')
  return { appli, id: x.episodeId, cible: x.seriesId, quoi: `S${deux(e.seasonNumber ?? x.seasonNumber)}E${deux(e.episodeNumber)}`, minutes: e.runtime || x.series?.runtime || 0, ...(sortie ? { sortie } : {}) }
}
const pasSorti = (appli: Appli, x: any, t: number) => (appli === 'radarr' ? x.movie?.isAvailable === false : Date.parse(x.episode?.airDateUtc ?? '') > t)

/** `faux` : ce qu'on a déjà écarté, complété ici. Les remplacements à chercher sont donnés à `chercher` avant de jeter quoi que ce soit. */
export function makeVerifier(src: Sources, now: () => number, faux: Faux, chercher: (l: Manque[]) => void) {
  async function une(appli: Appli, records: any[], v: Verification) {
    const api = src[appli]
    const retirer = async (l: any[], bloquer: boolean) => {
      if (!l.length) return
      const q = new URLSearchParams({ removeFromClient: 'true', blocklist: String(bloquer), skipRedownload: 'true' })
      await api(`/queue/bulk?${q}`, { method: 'DELETE', body: JSON.stringify({ ids: l.map((x) => x.id) }) })
    }
    // Un même téléchargement peut couvrir plusieurs épisodes : un seul verdict pour tout le lot.
    const lots = new Map<string, any[]>()
    for (const x of records) lots.set(x.downloadId ?? `id-${x.id}`, [...(lots.get(x.downloadId ?? `id-${x.id}`) ?? []), x])
    const remplacer: any[] = []
    const jeter: any[] = []
    const inutiles: any[] = []
    const tot: any[] = []
    for (const lot of lots.values()) {
      const verdicts = new Set(lot.map((x) => juger(x, now(), faux)))
      const j = verdicts.size === 1 ? [...verdicts][0] : 'examiner'
      if (j === 'attendre') continue
      if (j === 'faux' || j === 'connu') lot.forEach((x) => retenir(faux, x))
      if (j === 'faux' || j === 'connu' || j === 'mort') for (const x of lot) (possede(x) ? jeter : pasSorti(appli, x, now()) ? tot : remplacer).push(x)
      else if (j === 'inutile') inutiles.push(...lot)
      else await examiner(appli, lot, v)
    }
    chercher(remplacer.map((x) => manqueDe(appli, x)))
    await retirer([...remplacer, ...tot, ...jeter], true)
    v.remplaces += remplacer.length
    v.pasSortis += tot.length
    await retirer(inutiles, false)
    v.retires += jeter.length + inutiles.length
  }

  async function examiner(appli: Appli, lot: any[], v: Verification) {
    const id = lot[0].downloadId
    const reste = (raison: string) => v.restes.push({ titre: String(lot[0].title ?? '').slice(0, 120), raison })
    if (!id) return reste(messages(lot[0])[0] ?? 'Raison inconnue.')
    const fichiers: any[] = await src[appli](`/manualimport?${new URLSearchParams({ downloadId: id, filterExistingFiles: 'true' })}`)
    const cible = lot[0][appli === 'radarr' ? 'movieId' : 'seriesId']
    // On range seulement ce que Radarr ou Sonarr reconnaît sans aucune objection, et pour le bon titre.
    const bons = fichiers.filter((f) => !f.rejections?.length && f.quality && (appli === 'radarr' ? f.movie?.id === cible : f.series?.id === cible && f.episodes?.length))
    if (!bons.length) return reste(fichiers.flatMap((f) => f.rejections ?? [])[0]?.reason ?? messages(lot[0])[0] ?? 'Aucune vidéo trouvée.')
    await src[appli]('/command', {
      method: 'POST',
      body: JSON.stringify({
        name: 'ManualImport', importMode: 'auto',
        files: bons.map((f) => ({
          path: f.path, folderName: f.folderName, quality: f.quality, languages: f.languages, releaseGroup: f.releaseGroup, indexerFlags: f.indexerFlags ?? 0, downloadId: id,
          ...(appli === 'radarr' ? { movieId: cible } : { seriesId: cible, episodeIds: f.episodes.map((e: any) => e.id), releaseType: f.releaseType }),
        })),
      }),
    })
    v.importes += bons.length
  }

  /** `garde` choisit les lignes à vérifier (un titre, ou toute la file). */
  return async function verifier(veut: (appli: Appli, x: any) => boolean): Promise<Verification> {
    const v: Verification = { remplaces: 0, relances: 0, pasSortis: 0, importes: 0, retires: 0, restes: [] }
    for (const appli of ['radarr', 'sonarr'] as const) {
      const q = await src[appli](`/queue?pageSize=1000&${appli === 'radarr' ? 'includeMovie=true' : 'includeEpisode=true&includeSeries=true'}`)
      await une(appli, (q.records ?? []).filter((x: any) => veut(appli, x)), v)
    }
    return v
  }
}
