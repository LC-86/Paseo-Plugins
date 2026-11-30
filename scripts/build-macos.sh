#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 || $2 != /* ]]; then
  echo 'Usage: scripts/build-macos.sh <trial|daily> <new absolute checkout path>' >&2
  exit 2
fi
if [[ $(uname -s) != Darwin ]]; then
  echo 'The desktop app must be built on macOS.' >&2
  exit 2
fi

scripts=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
case $1 in
  trial)
    "$scripts/prepare-host.sh" "$2"
    app_name='Paseo Composer Trial'
    ;;
  daily)
    "$scripts/prepare-host.sh" --daily "$2"
    app_name=Paseo
    ;;
  *)
    echo "Unknown build profile: $1" >&2
    exit 2
    ;;
esac
cd -- "$2"

export LEFTHOOK=0
export CSC_IDENTITY_AUTO_DISCOVERY=false
unset CSC_LINK CSC_KEY_PASSWORD PASEO_DESKTOP_SMOKE
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
npm ci --no-audit --no-fund
npm run build:desktop -- --mac dir --publish never

find packages/desktop/release -type d -name "$app_name.app" -prune -print
