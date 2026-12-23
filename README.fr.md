<h1 align="center">Orbite</h1>

<p align="center"><b>Ton serveur maison dans une seule page : son état en direct, des terminaux qui ne meurent jamais et tes sessions Claude Code, sur ton ordi ou ton téléphone.</b></p>

<p align="center"><b>Français</b> · <a href="README.md">English</a></p>

<p align="center">
  <img src="assets/orbite-accueil.png" alt="La page d'accueil d'Orbite avec des données d'exemple" width="820">
</p>

Orbite est un centre de contrôle auto-hébergé pour un serveur Linux. Il roule avec ton compte, n'ouvre aucun port TCP et
se rejoint seulement par ton réseau [Tailscale](https://tailscale.com). Il est fait de blocs indépendants : allume ceux
que tu veux, ou ajoute ton propre dossier.

> **Langue.** L'interface est en français du Québec, et les dates suivent l'heure du Québec.

## Installer

Il te faut Linux avec systemd (bâti et utilisé sur Ubuntu 24.04), Node.js 22 ou plus, git, tmux et Tailscale. Docker,
[Claude Code](https://claude.com/claude-code) et ffmpeg sont facultatifs : seuls les blocs qui s'en servent les demandent.

```bash
git clone https://github.com/HaWINey/orbite && cd orbite && ./install.sh
```

Le script n'utilise jamais sudo. À la fin, il affiche deux commandes à lancer une seule fois : l'une publie Orbite dans
ton Tailscale, l'autre le garde allumé quand tu n'es pas connecté. Ouvre ensuite
`https://<ton-serveur>.<ton-tailnet>.ts.net:4443`. Sur un téléphone : « Sur l'écran d'accueil ».

**Mettre à jour :** `git pull && ./install.sh`

**Juste l'essayer, sans Tailscale :** `npm ci && npm run build && ORBITE_DEV=1 npm start`, puis http://127.0.0.1:7710.
Ce mode n'a aucun contrôle d'accès : tout programme de la machine peut s'en servir. Seulement pour essayer ou développer.

## Les blocs

| Bloc | Ce qu'il fait | Au départ |
|---|---|---|
| Serveur | Processeur, mémoire, disques, réseau | allumé |
| Docker | Conteneurs, journaux en direct, redémarrage | allumé |
| Terminal | Des sessions tmux persistantes dans le navigateur | allumé |
| Claude | Suivre tes sessions Claude Code et y répondre | allumé |
| Projets | Un dossier et une mémoire commune par projet | allumé |
| Assistant | Demander à Orbite d'agir, à l'écrit ou à la voix | allumé |
| Fichiers | Parcourir, voir, envoyer et ranger des fichiers | allumé |
| Notes | Des notes Markdown, versionnées avec git | allumé |
| Agenda | Calendrier et tâches perso ; peut se synchroniser avec [Battlefield Management](https://github.com/HaWINey/battlefield-management) | allumé |
| Calendrier | Ta crontab et tes minuteurs systemd, en mots simples | allumé |
| Permanentes | Ce qui doit toujours rouler | allumé |
| Météo | Le temps qu'il fait dans ta ville | allumé |
| Notifications | Des notifications sur tes appareils | allumé |
| Sauvegardes | Lit tes journaux de sauvegarde, avertit d'un retard | éteint |
| Souvenirs | Les photos du même jour, les années passées (Immich) | éteint |
| Musique | Un lecteur pour ta bibliothèque Jellyfin | éteint |
| Cinéma | Films et séries (Plex, Seerr, Radarr, Sonarr) | éteint |
| Journal | Un petit journal quotidien écrit par Claude | éteint |

## Réglages

Tout est dans `~/.config/orbite/config.json`, créé par l'installateur. Après un changement :
`systemctl --user restart orbite`.

```json
{
  "allowedUsers": ["toi@exemple.com"],
  "userName": "Alex",
  "blocs": {
    "meteo": { "lieu": "Montréal", "latitude": 45.5, "longitude": -73.57 },
    "souvenirs": { "enabled": true, "apiKey": "ta clé Immich" },
    "docker": { "enabled": false }
  }
}
```

`allowedUsers` : les comptes Tailscale qui ont le droit d'entrer. Les réglages de chaque bloc sont décrits en haut de son
fichier `blocs/<nom>/server/index.ts`. Quand Claude Code se met à jour, Orbite redémarre
tout seul les sessions au repos ; `"claude": { "majAuto": false }` l'éteint. La dictée vocale est facultative : `scripts/voix.sh` installe Whisper sur ton
serveur (environ 2 Go, demande `uv` et ffmpeg).

## Sécurité

**Qui entre dans Orbite peut lancer des commandes à ta place** : il donne accès aux terminaux, aux fichiers et à Docker.
Mets seulement ton propre compte dans `allowedUsers` et n'expose jamais Orbite sur Internet (ni Tailscale Funnel, ni
proxy public). Voir [SECURITY.md](SECURITY.md).

## Ce qui sort de ton serveur

Aucune télémétrie. Certains blocs parlent à des services externes :

- **Météo** : les coordonnées de ta ville, à Open-Meteo.
- **Claude, Projets, Assistant, Journal, Musique** : du texte va chez Anthropic par ton propre compte Claude Code et compte
  dans ton forfait. Les titres des conversations se font ainsi en arrière-plan ; `"claude": { "titres": false }` les éteint.
- **Musique, Cinéma, Journal** : recherches et pages de Deezer, LRCLIB, YouTube, TMDB, Wikidata et de sites de nouvelles.
- **Notifications** : par le service de ton navigateur (Apple, Google, Mozilla).

## Faire ton propre bloc

Un bloc est un dossier dans `blocs/`. Copie `blocs/exemple` et lis [docs/BLOCS.md](docs/BLOCS.md).

```bash
npm test && npm run typecheck && npm run build
```

## Licence

[Sustainable Use License 1.0](LICENSE) : gratuit pour toi et pour ta propre entreprise. Tu ne peux pas le vendre. Orbite
est un projet personnel, offert tel quel, sans garantie. Questions et bogues :
[ouvre un « issue »](https://github.com/HaWINey/orbite/issues).
