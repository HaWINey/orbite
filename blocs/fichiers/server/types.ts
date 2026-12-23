/** Un chemin « virtuel » : « <racine>/<reste> », ex. « nas/data/PDF/plan.pdf ». Jamais un chemin du disque. */
export type Genre = 'dossier' | 'image' | 'raw' | 'video' | 'audio' | 'pdf' | 'texte' | 'markdown' | 'csv' | 'html' | 'archive' | 'bureau' | 'autre'
export type Entree = { nom: string; genre: Genre; taille: number; mtime: number }
export type Racine = { id: string; label: string; total: number; libre: number }
/** `fichier` : le chemin demandé est un fichier ; la liste est alors celle de son dossier. */
export type Liste = { chemin: string; ecriture: boolean; entrees: Entree[]; fichier?: string }
export type Etat = { racines: Racine[]; favoris: string[]; recents: string[]; /** Dossier du projet (cwd) → où ranger ses documents. */ rangement: Record<string, string>; travaux: Travail[]; /** Combien d'éléments dans la corbeille. */ corbeille: number }

/** Une copie en cours. */
export type Travail = { id: string; nom: string; dossier: string; pct: number; fini?: boolean; erreur?: string; /** Fichiers cachés ou protégés laissés de côté. */ sautes?: number }
/** Un objet qui a changé de place ou de nom : de quoi annuler. */
export type Fait = { de: string; vers: string }
export type Bilan = { faits: Fait[]; erreurs: string[] }
export type Jete = { id: string; zone: string; nom: string; de: string; at: number; genre: Genre; taille: number }
/** Une ancienne version d'un fichier ; `v` est son nom. */
export type Version = { v: string; at: number; taille: number }
/** De quoi ouvrir un document dans Collabora. `ecriture` faux : on regarde seulement. */
export type Ouvert = { action: string; jeton: string; exp: number; ecriture: boolean }
export type Trouve = { chemin: string; genre: Genre; taille: number; mtime: number; /** Le passage trouvé ; le mot est entre \u0001 et \u0002. */ extrait?: string }
export type Resultats = { noms: Trouve[]; textes: Trouve[]; index: { fichiers: number; textes: number; at: number; encours: boolean } }

const PAR_EXT: Array<[Genre, string]> = [
  ['image', 'jpg jpeg jfif png gif webp avif heic heif tif tiff bmp svg insp thm'],
  ['raw', 'arw cr2 cr3 dng nef nrw pef rw2 srw'],
  ['video', 'mp4 mov m4v webm mkv avi mts m2ts lrv insv'],
  ['audio', 'mp3 wav m4a aac flac ogg opus'],
  ['pdf', 'pdf'],
  ['markdown', 'md markdown'],
  ['csv', 'csv tsv'],
  ['html', 'html htm'],
  ['archive', 'zip'],
  ['bureau', 'doc docx xls xlsx xlsm ppt pptx odt ods odp pages numbers key'],
  ['texte', 'txt log json jsonl xml yml yaml toml ini conf cfg js mjs cjs ts tsx jsx css scss py sh sql php rb go rs java c h cpp cs swift xmp cube srt vtt ics vcf prisma dockerfile diff patch'],
]
const GENRE = new Map(PAR_EXT.flatMap(([g, l]) => l.split(' ').map((e) => [e, g] as const)))

export const extDe = (nom: string) => /\.([^./]+)$/.exec(nom)?.[1].toLowerCase() ?? ''
export const genreDe = (nom: string): Genre => GENRE.get(extDe(nom)) ?? (/^(dockerfile|makefile|readme|license)$/i.test(nom) ? 'texte' : 'autre')
export const parentDe = (chemin: string) => chemin.split('/').slice(0, -1).join('/')
export const nomDe = (chemin: string) => chemin.split('/').at(-1) ?? ''
export const joindre = (dossier: string, nom: string) => (dossier ? `${dossier}/${nom}` : nom)
/** Le dossier où ranger par défaut ce que Claude a fait ; créé au premier usage. */
export const RECU = 'nas/data/Reçu de Claude'
