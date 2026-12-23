export type Rubrique = 'ia' | 'quebec' | 'metier'
export const RUBRIQUES: { id: Rubrique; titre: string }[] = [
  { id: 'ia', titre: 'L’IA' },
  { id: 'quebec', titre: 'Le Québec' },
  { id: 'metier', titre: 'Ton métier' },
]
export type Photo = { fichier: string; legende: string; credit: string; genre: 'Photo' | 'Image' }
export type Article = {
  id: string
  rubrique: Rubrique
  /** une : grande photo en tête de rubrique · article · bref : quelques phrases */
  place: 'une' | 'article' | 'bref'
  titre: string
  paragraphes: string[]
  pourToi?: string
  sources: { nom: string; url: string }[]
  photo?: Photo
}
/** `id` : la date du Québec, AAAA-MM-JJ. `annonce` : la notification est partie. */
export type Numero = { v: 1; id: string; fait: number; resume: string; annonce: boolean; articles: Article[] }
export type Sommaire = { id: string; resume: string; minutes: number; titres: { titre: string; rubrique: Rubrique; place: Article['place'] }[]; photo?: Photo }
export type Avis = 1 | -1
export type Etat = {
  numeros: Sommaire[]
  /** L'étape en cours, en mots pour l’utilisateur ; null : rien ne se prépare. */
  enCours: string | null
  erreur: string | null
  /** Le prochain numéro prévu (ms). */
  prochain: number | null
}
