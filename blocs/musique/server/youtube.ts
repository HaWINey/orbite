import type { Run } from '../../../server/src/types.ts'
import { artistePrincipal, decoupe, tolerance, type Cible } from './appariement.ts'
import { dansRacine } from './range.ts'

/**
 * Le tout dernier recours : yt-dlp dans le conteneur ytdl-sub, comme fetch_missing_tracks.py.
 * Recherche YouTube, puis repli sur YouTube Music (certains titres ne donnent aucun résultat sans compte).
 * Le conteneur écrit en root : l'original reste dans son dossier, range.ts en fait une copie.
 */
export const EXCLUS = 'live|en concert|en spectacle|remix|karaoke|karaoké|instrumental|cover|sped up|slowed|nightcore|8d|reaction|tutorial'

export function makeYoutube(d: { run: Run; conteneur: string; racineConteneur: string; racineHote: string }) {
  /** Rend le fichier (chemin de l'hôte) et l'id de la vidéo, ou null. `refus` : les ids à ne pas reprendre. */
  return async function youtube(c: Cible, o: { nom: string; refus?: string[]; signal: AbortSignal }): Promise<{ chemin: string; id: string } | null> {
    const marge = Math.ceil(tolerance(c.duree))
    const filtre = [
      '!is_live',
      ...(c.duree ? [`duration>=${Math.max(1, c.duree - marge)}`, `duration<=${c.duree + marge}`] : ['duration<600']),
      ...(decoupe(c.titre).versions.size || new RegExp(`\\b(?:${EXCLUS})\\b`, 'i').test(c.titre) ? [] : [`title!~='(?i)\\b(?:${EXCLUS})\\b'`]),
      ...(o.refus ?? []).filter((x) => /^[\w-]{5,20}$/.test(x)).map((x) => `id!='${x}'`),
    ].join(' & ')
    const a = artistePrincipal(c.artiste)
    for (const q of [`ytsearch5:${a} - ${c.titre} audio`, `https://music.youtube.com/search?q=${encodeURIComponent(`${a} ${c.titre}`)}#songs`]) {
      o.signal.throwIfAborted()
      const r = await d.run(
        'docker',
        [
          'exec', d.conteneur, 'timeout', '600', 'yt-dlp', '--no-playlist', '-i', '--max-downloads', '1', '--playlist-end', '5',
          '--match-filter', filtre, '-f', 'bestaudio[ext=m4a]/bestaudio', '-x', '--audio-format', 'm4a', '--no-progress',
          '--print', 'after_move:%(id)s|%(filepath)s', '-o', `${d.racineConteneur}/orbite/${o.nom}-%(id)s.%(ext)s`, '--', q,
        ],
        { timeout: 620_000 },
      ).catch(() => null)
      o.signal.throwIfAborted()
      const m = r && /^([\w-]{5,20})\|(\/.+)$/m.exec(r.stdout) // code 101 = arrêt normal après --max-downloads
      if (!m || !m[2].startsWith(`${d.racineConteneur}/`)) continue
      const chemin = await dansRacine(d.racineHote, d.racineHote + m[2].slice(d.racineConteneur.length))
      if (chemin) return { chemin, id: m[1] }
    }
    return null
  }
}
export type Youtube = ReturnType<typeof makeYoutube>
