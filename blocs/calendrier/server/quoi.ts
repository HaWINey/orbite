/**
 * Les tâches planifiées en mots simples : un nom que l’utilisateur reconnaît et ce que ça fait, au lieu du nom du script.
 * Seulement ce qu'on a vérifié dans le script lui-même. Nouvelle tâche dans la crontab → une ligne ici.
 */
export type Quoi = { nom: string; quoi: string }

const CONNUES: Array<[RegExp, string, string]> = [
  // Battlefield
  [/appel-worker\.sh jobs\b/, 'Moteur de Battlefield', 'Fait partir ce que Battlefield a en attente : rappels, suivis et tâches automatiques.'],
  [/appel-worker\.sh ads-sync\b/, 'Chiffres des pubs', 'Va chercher les résultats de tes pubs Meta et Google pour Battlefield.'],
  // Sauvegardes
  [/sauvegarde-db\.sh/, 'Sauvegarde de Battlefield', 'Copie les clients, soumissions et factures. Garde les 14 dernières copies.'],
  [/sauvegarde-fichiers\.sh/, 'Sauvegarde des fichiers', 'Copie les photos, plans et factures de Battlefield sur le NAS.'],
  [/sauvegarde-git\.sh/, 'Sauvegarde du code', 'Copie le code de Battlefield et tout son historique sur le NAS.'],
  // Serveur
  [/tmux new-session .*-s claude\b/, 'Claude au démarrage', 'Ouvre une session Claude quand le serveur redémarre.'],
]

/** Les minuteurs d'Ubuntu, par nom d'unité. */
const SYSTEME: Record<string, [string, string]> = {
  'launchpadlib-cache-clean': ['Ménage d’Ubuntu', 'Efface de vieux fichiers temporaires.'],
  'sysstat-collect': ['Mesures du serveur', 'Note l’utilisation du processeur et de la mémoire.'],
  'sysstat-summary': ['Résumé des mesures', 'Résume les mesures de la journée.'],
  'fwupd-refresh': ['Mises à jour du matériel', 'Regarde s’il existe une mise à jour pour le matériel.'],
  'apt-daily': ['Recherche de mises à jour', 'Télécharge la liste des mises à jour d’Ubuntu.'],
  'apt-daily-upgrade': ['Mises à jour d’Ubuntu', 'Installe les mises à jour automatiques d’Ubuntu.'],
  logrotate: ['Ménage des journaux', 'Range et compresse les vieux journaux.'],
  'dpkg-db-backup': ['Copie de la liste des logiciels', 'Garde une copie de la liste des logiciels installés.'],
  'systemd-tmpfiles-clean': ['Ménage des fichiers temporaires', 'Efface les fichiers temporaires trop vieux.'],
  fstrim: ['Entretien du SSD', 'Dit au disque quelles cases sont libres.'],
  e2scrub_all: ['Vérification des disques', 'Cherche des erreurs sur les disques.'],
  'ua-timer': ['Abonnement Ubuntu Pro', 'Vérifie l’abonnement de sécurité d’Ubuntu.'],
  'update-notifier-download': ['Reprise de téléchargements', 'Reprend les fichiers qui ont manqué pendant une installation.'],
  'update-notifier-motd': ['Nouvelle version d’Ubuntu', 'Regarde si une nouvelle version d’Ubuntu existe.'],
  'apport-autoreport': ['Rapports de plantage', 'Traite les rapports quand un logiciel plante.'],
  'snapd.snap-repair': ['Réparation d’Ubuntu', 'Cherche les correctifs d’urgence pour les logiciels Snap.'],
  'man-db': ['Index de l’aide', 'Met à jour l’index des pages d’aide d’Ubuntu.'],
  'motd-news': ['Nouvelles d’Ubuntu', 'Met à jour le message d’accueil du terminal.'],
}

export function quoiCron(commande: string): Quoi | undefined {
  const c = CONNUES.find(([re]) => re.test(commande))
  return c && { nom: c[1], quoi: c[2] }
}
export function quoiTimer(unite: string): Quoi | undefined {
  const c = Object.hasOwn(SYSTEME, unite) ? SYSTEME[unite] : undefined
  return c && { nom: c[0], quoi: c[1] }
}
