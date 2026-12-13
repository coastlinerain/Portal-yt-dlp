#!/usr/bin/env bash
# Start Crate Drop for local development without a .env or the staff password.
set -euo pipefail
cd "$(dirname "$0")/.."

fake=0
case "${1:-}" in
  "") ;;
  --fake | fake) fake=1 ;;
  *)
    echo "usage: scripts/dev.sh [--fake]" >&2
    exit 64
    ;;
esac

command -v bun >/dev/null || {
  echo "bun is required: https://bun.sh" >&2
  exit 1
}

mkdir -p .dev-media/Music .dev-media/.crate-drop

export NODE_ENV=development
export CRATE_DEV_AUTH_BYPASS=1
export APP_DATA=./data
export MEDIA_ROOT=./.dev-media
export MUSIC_DIR=./.dev-media/Music
export UPLOADS_DIR=./.dev-media/Music
export TEMP_DIR=./.dev-media/.crate-drop

if [ -x "$HOME/.venvs/media/bin/python" ] &&
  "$HOME/.venvs/media/bin/python" -c 'import mutagen' >/dev/null 2>&1; then
  export PYTHON_BIN="$HOME/.venvs/media/bin/python"
elif python3 -c 'import mutagen' >/dev/null 2>&1; then
  export PYTHON_BIN=python3
else
  export PYTHON_BIN=python3
  echo "warning: mutagen is not installed; tagging will fail." >&2
  echo "  fix: python3 -m pip install --user mutagen" >&2
fi

if [ "$fake" -eq 1 ]; then
  export YTDLP_BIN=./scripts/fake-ytdlp
  echo "Downloader: scripts/fake-ytdlp (offline)"
else
  command -v yt-dlp >/dev/null || {
    echo "yt-dlp is required (or pass --fake)." >&2
    exit 1
  }
  echo "Downloader: $(command -v yt-dlp)"
fi

chmod +x scripts/fake-ytdlp 2>/dev/null || true

echo "Login bypassed for development."
echo "Open http://localhost:5173"
exec bun run dev
