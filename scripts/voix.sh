#!/usr/bin/env bash
# Installe la dictée du bloc Assistant : Whisper (large-v3-turbo) sur ce serveur, environ 2 Go. À lancer une fois.
# Ne touche qu'à ~/.local/share/orbite/assistant/voix. Demande uv et ffmpeg.
set -euo pipefail
D="$HOME/.local/share/orbite/assistant/voix"
mkdir -p "$D"
[ -x "$D/venv/bin/python" ] || uv venv -q --python /usr/bin/python3 "$D/venv"
uv pip install -q --python "$D/venv/bin/python" 'faster-whisper==1.2.1'
"$D/venv/bin/python" - "$D/modele" <<'PY'
import sys
from faster_whisper import download_model
download_model("large-v3-turbo", output_dir=sys.argv[1])
PY
du -sh "$D"
