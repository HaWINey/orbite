/**
 * Le lecteur du bloc Musique : tout ce que les pages (web/pages) ont le droit d'utiliser.
 *
 *   jouer(pistes, { index?, source })   joue la liste à partir de index (défaut 0)
 *   melanger(source)                    vrai shuffle du serveur (pour { type: 'liste' }, utiliser jouer puis basculeMelange)
 *   radio(p, nom?)                      cette chanson, puis des proches sans fin (la chanson en cours continue sans coupure)
 *   jouerExtrait(p)                     30 s du catalogue, puis la vraie piste dès que sa Demande est « prete ».
 *                                       N'ENVOIE PAS l'action « telecharger » : la page qui appelle le fait.
 *                                       Si p.locale existe, joue directement la vraie piste.
 *   ajouterSuite(p) · ajouterFin(p)     file d'attente (démarre la lecture si la file est vide)
 *   bascule() · suivant() · precedent()
 *   useLecteur()                        état complet ; se rafraîchit chaque seconde
 *   useLecteurPart((e) => e.piste?.id)  ne rafraîchit que si cette partie change : À PRENDRE DANS LES LISTES
 *   aimer()                             bascule le cœur de la chanson en cours
 *   noterAime(id, aime)                 après basculerAime (web/api.ts) : la file s'en souvient au prochain chargement
 *   <MiniLecteur /> (Pied du bloc) · <PleinEcran /> (page « lecture ») · <Pochette id nom taille /> (image, ou dessin en pixels)
 */
export {
  jouer, radio, melanger, jouerExtrait, ajouterSuite, ajouterFin, bascule, suivant, precedent,
  allerA, deplacer, retirer, vider, chercherA, reglerVolume, basculeMuet, basculeMelange, basculeRepete, reglerLeger,
  aimer, noterAime, positionVive, useLecteur, useLecteurPart, type EtatLecteur,
} from './moteur.ts'
export { MiniLecteur } from './MiniLecteur.tsx'
export { PleinEcran } from './PleinEcran.tsx'
export { Pochette } from './Pochette.tsx'
