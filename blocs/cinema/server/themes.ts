import type { Sorte } from './types.ts'

/** Les genres d'Orbite, tirés de ceux de Radarr, Sonarr, Plex (anglais) et de TMDB (numéros). */
const NOMS: Record<string, string[]> = {
  action: ['action', 'martial arts'], aventure: ['adventure'], animation: ['animation', 'anime'], comedie: ['comedy'], crime: ['crime'],
  documentaire: ['documentary'], drame: ['drama'], famille: ['family', 'children', 'kids'], fantastique: ['fantasy'], histoire: ['history'],
  biographie: ['biography'], horreur: ['horror'], musique: ['music', 'musical'], mystere: ['mystery'], romance: ['romance'],
  sf: ['science fiction', 'sci-fi', 'science-fiction'], thriller: ['thriller', 'suspense'], guerre: ['war'], western: ['western'],
}
const PAR_NOM = new Map(Object.entries(NOMS).flatMap(([g, l]) => l.map((n) => [n, g] as const)))
export const genresDe = (noms: string[]): string[] => [...new Set(noms.map((n) => PAR_NOM.get(n.toLowerCase())).filter((g): g is string => !!g))]

const TMDB: Record<string, { film?: number; serie?: number }> = {
  action: { film: 28, serie: 10759 }, aventure: { film: 12, serie: 10759 }, animation: { film: 16, serie: 16 }, comedie: { film: 35, serie: 35 },
  crime: { film: 80, serie: 80 }, documentaire: { film: 99, serie: 99 }, drame: { film: 18, serie: 18 }, famille: { film: 10751, serie: 10751 },
  fantastique: { film: 14, serie: 10765 }, histoire: { film: 36 }, horreur: { film: 27 }, musique: { film: 10402 }, mystere: { film: 9648, serie: 9648 },
  romance: { film: 10749 }, sf: { film: 878, serie: 10765 }, thriller: { film: 53 }, guerre: { film: 10752, serie: 10768 }, western: { film: 37, serie: 37 },
}

/** Un titre de la bibliothèque, vu par les thèmes. */
export type Sujet = { genres: string[]; mots: string[]; sorte: Sorte; annee?: number; duree?: number; note?: number; ajoute?: number }
export type Quand = { mois: number; annee: number; maintenant: number }

export type Theme = {
  id: string
  nom: string
  /** Tous ces genres sont exigés : une comédie d'action est les deux à la fois. */
  genres?: string[]
  sauf?: string[]
  mots?: string[]
  test?: (s: Sujet, q: Quand) => boolean
  /** Seulement certains mois (Noël en décembre). */
  mois?: number[]
  /** Toujours offert dans la liste des catégories. */
  fixe?: true
}

const f = (id: string, nom: string, genres: string[], sauf?: string[]): Theme => ({ id, nom, genres, fixe: true, ...(sauf ? { sauf } : {}) })
const g = (id: string, nom: string, genres: string[], sauf?: string[]): Theme => ({ id, nom, genres, ...(sauf ? { sauf } : {}) })
const m = (id: string, nom: string, ...mots: string[]): Theme => ({ id, nom, mots })
const decennie = (d: number, nom: string): Theme => ({ id: `annees-${d}`, nom, test: (s) => !!s.annee && s.annee >= d && s.annee < d + 10 })

export const THEMES: Theme[] = [
  f('action', 'Action', ['action']),
  f('comedie', 'Comédie', ['comedie']),
  f('comedie-action', 'Comédie d’action', ['comedie', 'action']),
  f('drame', 'Drame', ['drame'], ['comedie']),
  f('comedie-dramatique', 'Comédie dramatique', ['comedie', 'drame']),
  f('comedie-romantique', 'Comédie romantique', ['comedie', 'romance']),
  f('policier', 'Policier', ['crime']),
  f('thriller', 'Thriller', ['thriller']),
  f('sf', 'Science-fiction', ['sf']),
  f('horreur', 'Horreur', ['horreur']),
  f('aventure', 'Aventure', ['aventure']),
  f('fantastique', 'Fantastique', ['fantastique']),
  f('animation', 'Animation', ['animation']),
  f('famille', 'En famille', ['famille']),
  f('documentaire', 'Documentaire', ['documentaire']),
  g('comedie-policiere', 'Comédie policière', ['comedie', 'crime']),
  g('comedie-horreur', 'Rire et avoir peur', ['comedie', 'horreur']),
  g('comedie-fantastique', 'Comédie fantastique', ['comedie', 'fantastique']),
  g('comedie-aventure', 'Aventure et fous rires', ['comedie', 'aventure'], ['animation']),
  g('action-policier', 'Action et criminels', ['action', 'crime']),
  g('action-sf', 'Action futuriste', ['action', 'sf']),
  g('action-thriller', 'Action sous tension', ['action', 'thriller']),
  g('drame-policier', 'Drame policier', ['drame', 'crime']),
  g('drame-romantique', 'Drame romantique', ['drame', 'romance']),
  g('drame-histoire', 'Drame historique', ['drame', 'histoire']),
  g('mystere', 'Mystère à résoudre', ['mystere']),
  g('mystere-policier', 'Enquêtes', ['mystere', 'crime']),
  g('horreur-thriller', 'Frissons garantis', ['horreur', 'thriller']),
  g('sf-thriller', 'Futur inquiétant', ['sf', 'thriller']),
  g('sf-aventure', 'Aventure dans le futur', ['sf', 'aventure']),
  g('epopee', 'Mondes imaginaires', ['aventure', 'fantastique'], ['animation']),
  g('guerre', 'Guerre', ['guerre']),
  g('western', 'Western', ['western']),
  g('biographie', 'Des vies vraies', ['biographie']),
  g('animation-adulte', 'Animation pas pour enfants', ['animation'], ['famille']),
  m('braquage', 'Le grand coup', 'heist', 'bank robbery', 'robbery', 'thief'),
  m('espions', 'Espions', 'spy', 'secret agent', 'espionage', 'cia'),
  m('temps', 'Voyage dans le temps', 'time travel', 'time loop'),
  m('vrai', 'Tiré d’une histoire vraie', 'based on true story'),
  m('heros', 'Super-héros', 'superhero', 'based on comic', 'marvel cinematic universe (mcu)'),
  m('vengeance', 'Vengeance', 'revenge', 'vengeance'),
  m('espace', 'Dans l’espace', 'space', 'spacecraft', 'outer space', 'astronaut', 'space opera'),
  m('fin-du-monde', 'Après la fin du monde', 'post-apocalyptic future', 'dystopia', 'zombie', 'end of the world'),
  m('tueur', 'Tueurs en série', 'serial killer'),
  m('chars', 'Chars et vitesse', 'car race', 'street race', 'racing', 'car chase', 'cars'),
  m('survie', 'Survivre', 'survival', 'stranded', 'survival horror'),
  m('mafia', 'Mafia et gangsters', 'mafia', 'gangster', 'organized crime', 'drug cartel'),
  m('amis', 'Une gang de chums', 'buddy', 'male friendship', 'best friend', 'buddy cop', 'friends'),
  m('roman', 'Du livre à l’écran', 'based on novel or book', 'based on young adult novel'),
  { id: 'court', nom: 'Moins de 1 h 35', test: (s) => s.sorte === 'film' && !!s.duree && s.duree >= 60 && s.duree <= 95 },
  { id: 'long', nom: 'La grosse soirée', test: (s) => s.sorte === 'film' && !!s.duree && s.duree >= 145 },
  { id: 'recent', nom: 'Sortis dernièrement', test: (s, q) => !!s.annee && s.annee >= q.annee - 1 },
  { id: 'bons', nom: 'Les mieux notés', test: (s) => !!s.note && s.note >= 7.8 },
  { id: 'arrives', nom: 'Tout juste arrivés', test: (s, q) => !!s.ajoute && q.maintenant - s.ajoute < 45 * 86_400_000 },
  { id: 'oublies', nom: 'Oubliés sur la tablette', test: (s, q) => !!s.ajoute && !!s.note && s.note >= 6.5 && q.maintenant - s.ajoute > 200 * 86_400_000 },
  decennie(1980, 'Années 80'),
  decennie(1990, 'Années 90'),
  decennie(2000, 'Années 2000'),
  decennie(2010, 'Années 2010'),
  { id: 'noel', nom: 'Le temps des Fêtes', mots: ['christmas', 'santa claus', 'holiday'], mois: [12] },
  { id: 'halloween', nom: 'Pour l’Halloween', genres: ['horreur'], mois: [10] },
]

export const themeDe = (id: string) => THEMES.find((t) => t.id === id)

export function convient(t: Theme, s: Sujet, q: Quand): boolean {
  if (t.mois && !t.mois.includes(q.mois)) return false
  if (t.genres && !t.genres.every((x) => s.genres.includes(x))) return false
  if (t.sauf?.some((x) => s.genres.includes(x))) return false
  if (t.mots && !t.mots.some((x) => s.mots.includes(x))) return false
  return t.test ? t.test(s, q) : true
}

/** Les numéros TMDB à demander à Seerr pour ce thème, ou rien si TMDB ne sait pas le chercher par genres. */
export function genresTmdb(t: Theme, sorte: Sorte): number[] | undefined {
  if (!t.genres?.length) return undefined
  const n = t.genres.map((x) => TMDB[x]?.[sorte])
  return n.every((x) => x !== undefined) ? [...new Set(n as number[])] : undefined
}
/** Un résultat TMDB porte-t-il un genre exclu par le thème ? */
export const exclu = (t: Theme, sorte: Sorte, ids: number[]) => !!t.sauf?.some((x) => ids.includes(TMDB[x]?.[sorte] ?? -1))
