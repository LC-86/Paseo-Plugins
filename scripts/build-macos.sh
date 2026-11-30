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
repo=$(cd -- "$scripts/.." && pwd -P)
project_commit=$(git -C "$repo" rev-parse HEAD)
source_state=clean
if [[ -n $(git -C "$repo" status --porcelain) ]]; then
  source_state=dirty
fi
profile=$1
case $profile in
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

upstream_commit=$(git rev-parse HEAD)
if [[ $(git -C "$repo" rev-parse HEAD) != "$project_commit" || -n $(git -C "$repo" status --porcelain) ]]; then
  source_state=dirty
fi
found=false
while IFS= read -r -d '' app; do
  found=true
  printf '%s\n' "$app"
  node "$scripts/macos-evidence.mjs" build "$profile" "$app" "$project_commit" "$upstream_commit" "$source_state"
done < <(find "$PWD/packages/desktop/release" -type d -name "$app_name.app" -prune -print0)
if [[ $found == false ]]; then
  echo "Expected $app_name.app in packages/desktop/release" >&2
  exit 1
fi
