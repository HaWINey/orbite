<h1 align="center">Orbite</h1>

<p align="center"><b>Your home server in one page: live status, terminals that never die, and your Claude Code sessions, from your computer or your phone.</b></p>

<p align="center"><a href="README.fr.md">Français</a> · <b>English</b></p>

<p align="center">
  <img src="assets/orbite-accueil.png" alt="The Orbite home page with sample data" width="820">
</p>

Orbite is a self-hosted control center for a Linux server. It runs as your own user, opens no TCP port and is only
reachable from your [Tailscale](https://tailscale.com) network. It is made of independent blocks: turn on the ones you
want, or add your own folder.

> **Language.** The interface is in French (Québec), and dates follow Québec time.

## Install

You need Linux with systemd (built and used on Ubuntu 24.04), Node.js 22+, git, tmux and Tailscale. Docker,
[Claude Code](https://claude.com/claude-code) and ffmpeg are optional: the blocks that use them need them.

```bash
git clone https://github.com/HaWINey/orbite && cd orbite && ./install.sh
```

The script never uses sudo. At the end it prints two commands to run once: one publishes Orbite on your tailnet, the
other keeps it running when you are logged out. Then open `https://<your-server>.<your-tailnet>.ts.net:4443`. On a
phone, use "Add to Home Screen".

**Update:** `git pull && ./install.sh`

**Just try it, without Tailscale:** `npm ci && npm run build && ORBITE_DEV=1 npm start`, then http://127.0.0.1:7710.
This mode has no access control: any program on the machine can use it. Use it only to try Orbite or to develop.

## Blocks

| Block | What it does | At first |
|---|---|---|
| Serveur | CPU, memory, disks, network | on |
| Docker | Containers, live logs, restart | on |
| Terminal | Persistent tmux sessions in the browser | on |
| Claude | Follow and answer your Claude Code sessions | on |
| Projets | One folder and one shared memory per project | on |
| Assistant | Ask Orbite to act, by text or voice | on |
| Fichiers | Browse, preview, send and organize files | on |
| Notes | Markdown notes, versioned with git | on |
| Agenda | Personal calendar and tasks; can sync with [Battlefield Management](https://github.com/HaWINey/battlefield-management) | on |
| Calendrier | Your crontab and systemd timers, in plain words | on |
| Permanentes | What must always be running | on |
| Météo | Weather for your town | on |
| Notifications | Push notifications on your devices | on |
| Sauvegardes | Reads your backup logs, warns when one is late | off |
| Souvenirs | Photos from this day in past years (Immich) | off |
| Musique | Player for your Jellyfin library | off |
| Cinéma | Movies and series (Plex, Seerr, Radarr, Sonarr) | off |
| Journal | A small daily newspaper written by Claude | off |

## Settings

Everything is in `~/.config/orbite/config.json`, created by the installer. Restart after a change:
`systemctl --user restart orbite`.

```json
{
  "allowedUsers": ["you@example.com"],
  "userName": "Alex",
  "blocs": {
    "meteo": { "lieu": "Montréal", "latitude": 45.5, "longitude": -73.57 },
    "souvenirs": { "enabled": true, "apiKey": "your Immich key" },
    "docker": { "enabled": false }
  }
}
```

`allowedUsers` lists the Tailscale accounts allowed in. Each block's settings are described at the top of its
`blocs/<name>/server/index.ts`. When Claude Code updates, Orbite restarts idle sessions by itself;
`"claude": { "majAuto": false }` turns that off. Voice dictation is optional: `scripts/voix.sh` installs Whisper on your server (about
2 GB, needs `uv` and ffmpeg).

## Security

**Whoever gets into Orbite can run commands as you**: it gives access to terminals, files and Docker. Only put your own
account in `allowedUsers`, and never expose Orbite to the Internet (no Tailscale Funnel, no public proxy).
See [SECURITY.md](SECURITY.md).

## What leaves your server

No telemetry. Some blocks call outside services:

- **Météo**: your town's coordinates, to Open-Meteo.
- **Claude, Projets, Assistant, Journal, Musique**: text goes to Anthropic through your own Claude Code account and counts
  toward your plan. Conversation titles are written this way in the background; `"claude": { "titres": false }` turns
  that off.
- **Musique, Cinéma, Journal**: searches and pages from Deezer, LRCLIB, YouTube, TMDB, Wikidata and news sites.
- **Notifications**: through your browser's push service (Apple, Google, Mozilla).

## Make your own block

A block is a folder in `blocs/`. Copy `blocs/exemple` and read [docs/BLOCS.md](docs/BLOCS.md) (in French).

```bash
npm test && npm run typecheck && npm run build
```

## License

[Sustainable Use License 1.0](LICENSE): free for personal use and for your own business. You may not sell it. Orbite is a
personal project, offered as is, without warranty. Questions and bugs:
[open an issue](https://github.com/HaWINey/orbite/issues).
