# Security · Sécurité

**English.** Do not open a public issue for a security flaw. Report it privately: the repository's **Security** tab →
**Report a vulnerability**. Only the latest version of the main branch receives fixes.

How access works: Orbite listens on a Unix socket readable only by your account (0600). `tailscale serve` connects to it
and adds the visitor's Tailscale identity, checked against `allowedUsers`. Requests coming from other websites are
refused. Anyone allowed in can run commands as you. `ORBITE_DEV=1` turns the identity check off and listens on
`127.0.0.1`: never use it for daily use.

**Français.** N'ouvre pas d'« issue » publique pour une faille. Signale-la en privé : onglet **Security** du dépôt →
**Report a vulnerability**. Seule la dernière version de la branche principale est corrigée.

L'accès : Orbite écoute sur un socket Unix lisible seulement par ton compte (0600). `tailscale serve` s'y connecte et
ajoute l'identité Tailscale du visiteur, comparée à `allowedUsers`. Les requêtes venant d'autres sites sont refusées. Qui
entre peut lancer des commandes à ta place. `ORBITE_DEV=1` éteint ce contrôle et écoute sur `127.0.0.1` : jamais pour
l'usage de tous les jours.
