import type { Sorte, Titre } from '../server/types.ts'

export const versCinema = (chemin = 'accueil') => `#/s/cinema/${chemin}`
export const versTitre = (t: Pick<Titre, 'cle'>) => versCinema(t.cle.replace(':', '/'))
export const versPersonne = (id: number) => versCinema(`personne/${id}`)
export const duree = (min?: number) => (!min ? '' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`)
export const virgule = (n: number) => n.toFixed(1).replace('.', ',')

const jour = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const date = (d: string) => jour.format(new Date(`${d}T00:00:00Z`))

export type Endroit = { vue: 'accueil' } | { vue: 'cat'; id: string } | { vue: 'titre'; cle: string; sorte: Sorte } | { vue: 'personne'; id: number }
/** '' ou 'accueil' · 'cat/comedie-action' · 'film/27205' · 'serie/1396' · 'personne/6193' */
export function endroit(id: string): Endroit {
  const [a, b] = id.split('/')
  if (a === 'cat' && b) return { vue: 'cat', id: b }
  if ((a === 'film' || a === 'serie') && /^\d+$/.test(b ?? '')) return { vue: 'titre', cle: `${a}:${b}`, sorte: a }
  if (a === 'personne' && /^\d{1,9}$/.test(b ?? '')) return { vue: 'personne', id: Number(b) }
  return { vue: 'accueil' }
}
