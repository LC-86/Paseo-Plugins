#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || $1 != /* ]]; then
  echo 'Usage: scripts/build-macos-trial.sh <new absolute checkout path>' >&2
  exit 2
fi
if [[ $(uname -s) != Darwin ]]; then
  echo 'The trial app must be built on macOS.' >&2
  exit 2
fi

scripts=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
"$scripts/prepare-host.sh" "$1"
cd -- "$1"

export LEFTHOOK=0
export CSC_IDENTITY_AUTO_DISCOVERY=false
unset CSC_LINK CSC_KEY_PASSWORD
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
npm ci --no-audit --no-fund
npm run build:desktop -- --mac dir --publish never

find packages/desktop/release -type d -name 'Paseo Composer Trial.app' -prune -print
