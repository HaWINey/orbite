/** Règles partagées par le serveur et l'écran (aucun import Node ni DOM). */
import type { Conteneur, Projet } from './types.ts'

export const enPanne = (c: Conteneur) => c.etat === 'plante' || c.etat === 'boucle'

export type GroupePlante = { cle: string; titre: string; projet: Projet; conteneurs: Conteneur[] }

/** Les conteneurs plantés, un groupe par projet (ou par conteneur seul) : un élément « À toi » par groupe. */
export function plantes(ps: Projet[]): GroupePlante[] {
  const out: GroupePlante[] = []
  for (const p of ps) {
    const pl = p.conteneurs.filter(enPanne)
    if (!pl.length) continue
    if (p.nom) out.push({ cle: p.nom, titre: p.nom, projet: p, conteneurs: pl })
    else for (const c of pl) out.push({ cle: c.nom, titre: c.nom, projet: p, conteneurs: [c] })
  }
  return out
}
