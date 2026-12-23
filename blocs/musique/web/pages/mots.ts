/** Les petits textes communs des pages. */
import type { Qualite, SourceTel } from '../../types.ts'

const nombre = new Intl.NumberFormat('fr-CA')
export const nb = (n: number) => nombre.format(n)
/** pl(3, 'titre') → « 3 titres » */
export const pl = (n: number, mot: string) => `${nb(n)} ${mot}${n > 1 ? 's' : ''}`

/** Une durée totale, en mots : « 48 min », « 2 h 05 ». */
export function longueur(s: number): string {
  const m = Math.round(s / 60)
  return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

export const QUALITE: Record<Qualite, { court: string; long: string }> = {
  flac: { court: 'FLAC', long: 'Pleine qualité, sans perte' },
  '320': { court: '320', long: 'Très bonne qualité, 256 kbit/s et plus' },
  bas: { court: 'MP3', long: 'Qualité réduite, moins de 256 kbit/s' },
  youtube: { court: 'YouTube', long: 'Copie YouTube, en attendant mieux' },
}
export const SOURCE: Record<SourceTel, string> = { soulseek: 'Soulseek', lidarr: 'Lidarr', youtube: 'YouTube' }

/** Le même titre écrit autrement (accents, ponctuation, invités, « Remastered »). « (Live) » et « (Remix) » restent : ce sont d'autres versions. */
export const simple = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[([][^)\]]*\b(?:feat|ft|with|avec|remaster(?:ed)?|deluxe|explicit)\b[^)\]]*[)\]]|\s(?:feat|ft)\b\.?\s.*$/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
