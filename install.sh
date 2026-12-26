#!/bin/sh
# Bootstrap: make sure deno and the hup CLI are available, then hand off to hup.
# Works from bash, fish, or sh:
#   sh install.sh          (from inside the repo)
#   sh /path/to/install.sh (from anywhere)

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

PATH="$HOME/.deno/bin:$PATH"
export PATH

if ! command -v deno >/dev/null 2>&1; then
  if ! command -v unzip >/dev/null 2>&1; then
    echo "==> Installing unzip (needed by the Deno installer)"
    if command -v pacman >/dev/null 2>&1; then
      sudo pacman -S --needed --noconfirm unzip
    else
      sudo apt-get update -q
      sudo apt-get install -y unzip
    fi
  fi
  echo "==> Installing Deno"
  # CI skips its question about PATH, which the fish config already sets
  curl -fsSL https://deno.land/install.sh | CI=1 sh
fi

if command -v hup >/dev/null 2>&1; then
  echo "skip: hup already installed ($(command -v hup))"
else
  echo "==> Installing hup"
  deno install -g -n hup --allow-all \
    --config "$SCRIPT_DIR/hup/deno.json" \
    "$SCRIPT_DIR/hup/mod.ts"
fi

exec hup "$@"
