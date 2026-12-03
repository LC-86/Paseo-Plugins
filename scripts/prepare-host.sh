#!/usr/bin/env bash
set -euo pipefail

profile=trial
if [[ ${1-} == --daily ]]; then
  profile=daily
  shift
fi

if [[ $# != 1 || $1 != /* || -e $1 || -L $1 ]]; then
  echo 'Usage: scripts/prepare-host.sh [--daily] <new absolute checkout path>' >&2
  exit 2
fi

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
checkout=$1
upstream=https://github.com/getpaseo/paseo.git
revision=8c2c5d510379de557721022f5af3c38e27960498

git -c advice.detachedHead=false clone --depth 1 --branch v0.19.0 "$upstream" "$checkout"
if [[ $(git -C "$checkout" rev-parse HEAD) != "$revision" ]]; then
  echo "Expected Paseo $revision" >&2
  exit 1
fi

for patch in "$repo"/patches/*.patch; do
  if [[ $profile == daily ]]; then
    if [[ ${patch##*/} == 00-macos-trial.patch ]]; then
      continue
    fi
    git -C "$checkout" apply --index --exclude='packages/desktop/*' "$patch"
  else
    git -C "$checkout" apply --index "$patch"
  fi
done
if [[ $profile == daily ]]; then
  git -C "$checkout" apply --index "$repo/profiles/macos-daily.patch"
fi

plugin="$repo/plugins/composer-enhancement"
test -f "$plugin/paseo-plugin.json"
mkdir "$checkout/composer-enhancement-plugin"
tar -C "$plugin" --exclude=node_modules --exclude=.git -cf - . |
  tar -C "$checkout/composer-enhancement-plugin" -xf -

# Web e2e specs owned by this repository run with the host's own browser suite.
cp "$repo"/tests/web/*.spec.ts "$checkout/packages/app/e2e/browser/"

# Test-only provider plugin that records the prompt parts it receives (#23); not shipped.
mkdir "$checkout/prompt-recorder-provider-plugin"
tar -C "$repo/tests/web-fixtures/prompt-recorder-provider" --exclude=node_modules -cf - . |
  tar -C "$checkout/prompt-recorder-provider-plugin" -xf -
