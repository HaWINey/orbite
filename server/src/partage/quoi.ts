/** Les programmes du serveur en mots simples, pour « À toi » : ce que l’utilisateur reconnaît, pas le nom du conteneur. */
export type Programme = {
  nom: string
  quoi: string
  /** L’utilisateur ou ses clients s'en servent : arrêté, il reste dans « À toi » même après des jours. */
  essentiel?: boolean
}

const BATTLEFIELD: Programme = { nom: 'Battlefield', quoi: 'Ton CRM : clients, soumissions et chantiers.', essentiel: true }
const PHOTOS: Programme = { nom: 'Immich', quoi: 'Tes photos.', essentiel: true }
const NOMAD: Programme = { nom: 'NOMAD', quoi: 'Ta bibliothèque hors ligne : Wikipédia, cours et cartes.' }

/** Par nom de projet Docker ou de conteneur. Seulement ce qu'on sait : un inconnu garde son nom. */
const CONNUS: Record<string, Programme> = {
  crm: BATTLEFIELD,
  'crm-app': BATTLEFIELD,
  'crm-rendu3d': { nom: 'Le rendu 3D de Battlefield', quoi: 'Il fait les images 3D du configurateur.', essentiel: true },
  osrm: { nom: 'Les temps de route de Battlefield', quoi: 'Il calcule les trajets entre tes rendez-vous.', essentiel: true },
  immich: PHOTOS,
  immich_server: PHOTOS,
  plex: { nom: 'Plex', quoi: 'Tes films et tes séries.', essentiel: true },
  jellyfin: { nom: 'Jellyfin', quoi: 'Tes films et tes séries, comme Plex.', essentiel: true },
  servarr: { nom: 'Les téléchargements', quoi: 'Ils vont chercher tes films, tes séries et ta musique.', essentiel: true },
  chatbotx: { nom: 'ChatbotX', quoi: 'Il répond aux messages Messenger et Instagram.', essentiel: true },
  postiz: { nom: 'Postiz', quoi: 'Il publie sur tes réseaux sociaux.', essentiel: true },
  vaultwarden: { nom: 'Vaultwarden', quoi: 'Tes mots de passe.', essentiel: true },
  pihole: { nom: 'Pi-hole', quoi: 'Il bloque les pubs sur ton réseau.', essentiel: true },
  'project-nomad': NOMAD,
  'project-nomad-managed': NOMAD,
}

export function programme(nom: string): Programme {
  return Object.hasOwn(CONNUS, nom) ? CONNUS[nom] : { nom, quoi: 'Un programme de ton serveur.' }
}

/** La consigne quand un bouton « Redémarrer » est offert. */
export const FAIRE_REDEMARRER = 'Touche Redémarrer. Si ça retombe, demande à Claude de regarder.'
