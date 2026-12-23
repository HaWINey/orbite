/**
 * Ce que le bloc Docker publie (partagé par la partie serveur et l'écran ; aucun import Node ni DOM ici).
 *
 * Sujets :
 *   docker:etat   → DockerEtat   (liste des conteneurs, regroupés par projet)
 *   docker:stats  → DockerStats  (CPU et mémoire en direct ; sondé seulement si quelqu'un regarde)
 * Actions (topic 'docker') : conteneur {id, verbe} · projet {projet, verbe} · relancer {ids} · rafraichir
 * Logs en direct : WebSocket /b/docker/logs/:id?tail=300 → LogMsg
 */

/** marche · plante (code ≠ 0) · boucle (redémarre sans arrêt) · fini (code 0) · arrete (arrêté par quelqu'un) · pause · cree */
export type Etat = 'marche' | 'plante' | 'boucle' | 'fini' | 'arrete' | 'pause' | 'cree'

export type Verbe = 'demarrer' | 'arreter' | 'redemarrer'

export type Lien = { port: number; url: string }

export type Conteneur = {
  /** Les 12 premiers caractères de l'id Docker. */
  id: string
  nom: string
  service?: string
  image: string
  etat: Etat
  /** Code de sortie (conteneur arrêté). */
  code?: number
  /** Fin (arrêté) en ms epoch, quand Docker la connaît. */
  depuis?: number
  /** Bilan de santé Docker (healthcheck), s'il y en a un. */
  sante?: 'sain' | 'malade' | 'demarre'
  /** Interfaces web atteignables depuis le tailnet. */
  liens: Lien[]
}

export type Projet = {
  /** Nom du projet Compose ; pour un conteneur seul : le réseau qu'il partage ('banc-portail'), sinon ''. */
  nom: string
  /** true = vrai projet Compose (actions par `docker compose -p`). */
  compose: boolean
  dossier?: string
  conteneurs: Conteneur[]
}

export type Comptes = { marche: number; plante: number; fini: number }

export type DockerEtat =
  | { ok: true; projets: Projet[]; comptes: Comptes }
  | { ok: false; erreur: string }

/** Par id court : cpu en % d'un cœur (comme `docker stats`), mem en octets. */
export type DockerStats = Record<string, { cpu: number; mem: number }>

/** Messages du WebSocket des logs. Une ligne : [0 = stdout | 1 = stderr, horodatage ms | 0, texte]. */
export type LogMsg =
  | { t: 'debut'; nom: string; etat: Etat }
  | { t: 'l'; l: Array<[0 | 1, number, string]> }
  | { t: 'fin' }
  | { t: 'err'; msg: string }

export const PLANTES: Etat[] = ['plante', 'boucle']
export const FINIS: Etat[] = ['fini', 'arrete', 'cree']
