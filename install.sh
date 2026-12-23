#!/usr/bin/env bash
# Installe Orbite, ou le met à jour (après « git pull »). Sans sudo.
# Ne touche qu'à ce dossier, ~/.config/orbite, ~/.local/share/orbite et ~/.config/systemd/user/orbite.service.
set -euo pipefail
cd "$(dirname "$0")"
DIR="$PWD"
stop() { echo "✗ $1" >&2; exit 1; }

[ "$(uname -s)" = Linux ] || stop "Orbite demande Linux (avec systemd)."
[ "$(id -u)" != 0 ] || stop "Lance ce script avec ton compte normal, pas root."
case "$DIR" in *[[:space:]%]*) stop "Le chemin du dossier ne doit contenir ni espace ni %." ;; esac
command -v node >/dev/null || stop "Node.js 22 ou plus récent est requis : https://nodejs.org"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || stop "Node.js 22 ou plus récent est requis (ici : $(node -v))."
command -v tmux >/dev/null || stop "tmux est requis (sudo apt install tmux)."
command -v tailscale >/dev/null || stop "Tailscale est requis : https://tailscale.com/download"

echo "→ Dépendances"
npm ci --no-audit --no-fund --loglevel=error
echo "→ Réglages"
mkdir -p ~/.config/orbite ~/.local/share/orbite ~/.config/systemd/user
node --import tsx server/src/init-config.ts "$HOME/.config/orbite/config.json"
echo "→ Construction"
npm run build --silent

NODE="$(node -p 'process.execPath')"
cat > ~/.config/systemd/user/orbite.service <<UNIT
[Unit]
Description=Orbite, le centre de contrôle du serveur
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$DIR
ExecStart=$NODE --import tsx $DIR/server/src/main.ts
Environment=NODE_ENV=production
Environment=PATH=$(dirname "$NODE"):%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
UNIT
echo "→ Service"
systemctl --user daemon-reload
systemctl --user enable orbite.service >/dev/null 2>&1
systemctl --user restart orbite.service
SOCK="$HOME/.local/share/orbite/orbite.sock"
for _ in $(seq 20); do [ -S "$SOCK" ] && break; sleep 0.5; done
[ -S "$SOCK" ] && systemctl --user is-active --quiet orbite.service || stop "Orbite n'a pas démarré. Regarde : journalctl --user -u orbite -n 50"

echo
echo "✓ Orbite roule."
echo "Une seule fois, pour l'ouvrir sur tes appareils Tailscale et le garder allumé sans session ouverte :"
echo "  sudo tailscale serve --bg --https=4443 unix:$SOCK"
echo "  sudo loginctl enable-linger $(id -un)"
echo "Puis ouvre https://<ton-serveur>.<ton-tailnet>.ts.net:4443"
