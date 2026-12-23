/** Comparer des titres et des artistes écrits de plusieurs façons. Fonctions pures. */

/** Minuscules, sans accents ni ponctuation : « Cœur de pirate » → « coeur de pirate ». */
export function norme(s: string): string {
  return s
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['’‘`´]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Le premier artiste crédité : « Elton John, Dua Lipa » → « Elton John ». */
export function premier(artiste: string): string {
  const m = /^(.+?)(?:\s*[,;&/]\s|\s+(?:feat|ft|featuring|with|avec|x|vs)\b\.?\s)/i.exec(artiste)
  return (m ? m[1] : artiste).trim()
}

/** La clé d'artiste du shuffle et des comparaisons (jamais vide pour un nom fait de symboles). */
export const cleArtiste = (artiste: string) => norme(premier(artiste)) || artiste.trim().toLowerCase()

const INVITE = /\s*[([]\s*(?:feat|ft|featuring|with|avec)\b\.?[^)\]]*[)\]]|\s+(?:feat|ft|featuring)\b\.?\s.*$/gi
/** Des mentions qui ne changent pas la chanson. */
const DECOR =
  /\s*[([][^)\]]*\b(?:re-?master(?:ed|ise|isé)?|official|officiel(?:le)?|lyrics?|paroles|audio|album version|original mix|explicit|clean|bonus track|deluxe|mono|stereo|visuali[sz]er|video|clip)\b[^)\]]*[)\]]|\s+-\s+(?:\d{4}\s+)?(?:digital\s+)?re-?master(?:ed)?\b.*$|\s+-\s+(?:album version|original mix|single version|bonus track)\s*$/gi
/** Des mentions qui en font une autre version : elles restent dans le cœur du titre. */
const VERSION = /\b(?:live|en concert|remix|mix|edit|karaoke|acoustic|acoustique|instrumental|cover|reprise|demo|sped|slowed|nightcore|dub|version|unplugged|session|a ?cappella|vip|bootleg|interlude|intro|outro|part|pt|partie|vol)\b/i

/** Le titre sans les invités ni les mentions décoratives. « (Live) », « (Remix) », « Pt. 2 » restent. */
export function coeur(titre: string): string {
  const court = titre.replace(DECOR, '').replace(INVITE, '')
  return norme(court) || norme(titre) || titre.trim().toLowerCase()
}

/** Le cœur sans aucune parenthèse, si aucune ne dit que c'est une autre version. */
export function noyau(titre: string): string {
  const parentheses = titre.replace(DECOR, '').replace(INVITE, '').match(/[([][^)\]]*[)\]]/g) ?? []
  if (parentheses.some((p) => VERSION.test(p))) return coeur(titre)
  return norme(titre.replace(DECOR, '').replace(INVITE, '').replace(/[([][^)\]]*[)\]]/g, ' ')) || coeur(titre)
}
